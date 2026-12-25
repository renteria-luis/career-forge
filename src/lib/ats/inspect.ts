import { uprightMatrix, type PdfjsDocument, type PdfjsPage } from '@/lib/parse/extract'
import { loadPdfjs } from '@/lib/parse/pdfjs'

/**
 * What a resume's text does not say about itself.
 *
 * Extraction hands back words and where they sit, and a file can go wrong
 * somewhere else entirely: words painted white, a page drawn from the bottom
 * up, a phone number typed into a comment, letters pushed so far apart that
 * they stop being a word. None of that shows in the text, and all of it changes
 * what another system reads.
 *
 * This only gathers. What counts as a problem is decided in the checks, which
 * can be tested without a PDF.
 */

/** A stretch of text painted in one go, on one line. */
export interface Piece {
  page: number
  text: string
  /** Where it starts and ends, and its baseline, in points from the bottom left. */
  x: number
  right: number
  y: number
  size: number
  /**
   * The space added between its letters, as a share of the type size. Zero for
   * ordinary text.
   */
  tracking: number
  /** How many of its letters are painted a second time on the same spot. */
  repeats: number
  /**
   * Nobody looking at the page sees it: white on white, transparent, minute, or
   * past the edge.
   */
  unseen: boolean
  /** Set at an angle to the rest of the page. */
  turned: boolean
  /** Marked as page furniture by the program that made it, like a Word header. */
  furniture: boolean
}

export interface Picture {
  page: number
  /** How much of the page it covers, from 0 to 1. */
  share: number
}

export interface Inspection {
  /** Size of the file, in bytes. */
  bytes: number
  /** False when the file forbids copying its text. */
  copyable: boolean
  /** Every stretch of text, in the order the file draws it. */
  pieces: Piece[]
  pictures: Picture[]
  /** Text held in comments and form fields, which is not on the page itself. */
  notes: string[]
  /** Where each link goes, as written in the file. */
  links: string[]
}

type Pdfjs = Awaited<ReturnType<typeof loadPdfjs>>
type OperatorList = Awaited<ReturnType<PdfjsPage['getOperatorList']>>
type Matrix = number[]

/** Left, bottom, right and top. */
type Box = [number, number, number, number]

/** The part of the graphics state that decides where text lands and if it shows. */
interface State {
  matrix: Matrix
  /** Whether the current ink can be told from white paper. */
  white: boolean
  opacity: number
  lineWidth: number
  mode: number
  size: number
  /** Turns a glyph's own units into text units. */
  unit: number
  letterSpacing: number
  wordSpacing: number
  stretch: number
  rise: number
  leading: number
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** Draws nothing. It is what a scanner uses to lay guessed words over a picture. */
const INVISIBLE_MODE = 3

/** The modes that show nothing but the ink. The others draw an outline as well. */
const FILLED_MODES = new Set([0, 4])

/** From this width up a line is wide enough to set a line of text on. */
const THICK_LINE_PT = 6

/** Below this many points nobody reads it, and on paper it is a hairline. */
const MINUTE_PT = 2

/** From here up, a colour channel cannot be told from white on a page. */
const WHITE_CHANNEL = 0xf0

/** Five degrees, in radians. Less is a page that went a little crooked. */
const MOST_TILT = Math.PI / 36

/** A gap wider than this share of the type size separates two words. */
const WORD_GAP = 0.16

/** Closer than this share of the type size, a letter is on top of its twin. */
const SAME_SPOT = 0.1

export async function inspect(doc: PdfjsDocument, bytes: number): Promise<Inspection> {
  const pdfjs = await loadPdfjs()
  const permissions = await doc.getPermissions()
  const inspection: Inspection = {
    bytes,
    // Null means nothing is restricted. A list means only what is in it.
    copyable: permissions === null || permissions.includes(pdfjs.PermissionFlag.COPY),
    pieces: [],
    pictures: [],
    notes: [],
    links: [],
  }
  for (let number = 1; number <= doc.numPages; number++) {
    const page = await doc.getPage(number)
    replay(page, number, await page.getOperatorList(), pdfjs, inspection)
    await readAnnotations(page, pdfjs, inspection)
  }
  return inspection
}

/**
 * Follows the drawing instructions of one page, the way a viewer would, and
 * writes down what each one leaves behind.
 */
function replay(
  page: PdfjsPage,
  number: number,
  { fnArray, argsArray }: OperatorList,
  { OPS, Util }: Pdfjs,
  found: Inspection,
): void {
  const { width: pageWidth, height: pageHeight } = page.getViewport({ scale: 1 })
  const wholePage: Box = [0, 0, pageWidth, pageHeight]
  const saved: State[] = []
  /** Everything painted so far that white text would show up against. */
  const backdrops: Box[] = []
  /** One entry per open marked block: whether it is page furniture. */
  const marked: boolean[] = []
  let annotations = 0
  let line = IDENTITY
  let at = IDENTITY
  let state: State = {
    matrix: uprightMatrix(page),
    white: false,
    opacity: 1,
    lineWidth: 1,
    mode: 0,
    size: 0,
    unit: 0.001,
    letterSpacing: 0,
    wordSpacing: 0,
    stretch: 1,
    rise: 0,
    leading: 0,
  }

  const setFont = (id: string, size: number) => {
    state.size = Math.abs(size)
    state.unit = glyphUnit(page, id)
  }
  const nextLine = (x: number, y: number) => {
    line = at = Util.transform(line, [1, 0, 0, 1, x, y])
  }
  const writer = new Writer(found.pieces, number)

  for (let index = 0; index < fnArray.length; index++) {
    const args = argsArray[index]
    const operator = fnArray[index]

    // What a comment or a form field draws is not part of the page. Its text is
    // read from the annotation itself.
    if (operator === OPS.beginAnnotation) annotations++
    if (operator === OPS.endAnnotation) annotations--
    if (annotations > 0) continue

    switch (operator) {
      case OPS.save:
        saved.push({ ...state })
        break
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
        state = saved.pop() ?? state
        break
      case OPS.transform:
        state.matrix = Util.transform(state.matrix, args)
        break
      case OPS.paintFormXObjectBegin:
        saved.push({ ...state })
        if (args[0]) state.matrix = Util.transform(state.matrix, args[0])
        break

      case OPS.setFillRGBColor:
        state.white = isWhite(args[0])
        break
      case OPS.setFillColorN:
        state.white = false
        break
      case OPS.setGState:
        for (const [key, value] of args[0]) {
          if (key === 'ca') state.opacity = value
          if (key === 'LW') state.lineWidth = value
          if (key === 'Font') setFont(value[0], value[1])
        }
        break
      case OPS.setLineWidth:
        state.lineWidth = args[0]
        break
      case OPS.constructPath: {
        if (!args[2]) break
        const [x0, y0, x1, y1] = args[2] as ArrayLike<number> & Iterable<number>
        // A band of colour is as often a very thick line as a filled box.
        const reach = args[0] === OPS.stroke ? state.lineWidth / 2 : 0
        const band = reach * Math.hypot(state.matrix[0], state.matrix[1]) >= THICK_LINE_PT / 2
        if (band || (fills(args[0], OPS) && !state.white && state.opacity > 0.1)) {
          backdrops.push(boxOf(state.matrix, [x0 - reach, y0 - reach, x1 + reach, y1 + reach]))
        }
        break
      }
      case OPS.shadingFill:
      case OPS.paintImageXObjectRepeat:
      case OPS.paintImageMaskXObjectRepeat:
      case OPS.paintImageMaskXObjectGroup:
      case OPS.paintInlineImageXObjectGroup:
        // Gradients and rows of icons. Where each lands is not worth working
        // out, and no text is worth calling hidden on a guess.
        backdrops.push(wholePage)
        break

      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject: {
        const box = boxOf(state.matrix, [0, 0, 1, 1])
        backdrops.push(box)
        const share = overlap(box, wholePage) / (pageWidth * pageHeight)
        found.pictures.push({ page: number, share })
        break
      }

      case OPS.beginMarkedContent:
      case OPS.beginMarkedContentProps:
        marked.push(tagOf(args[0]) === 'Artifact')
        break
      case OPS.endMarkedContent:
        marked.pop()
        break

      case OPS.beginText:
        line = at = IDENTITY
        break
      case OPS.setFont:
        setFont(args[0], args[1])
        break
      case OPS.setTextRenderingMode:
        state.mode = args[0]
        break
      case OPS.setCharSpacing:
        state.letterSpacing = args[0]
        break
      case OPS.setWordSpacing:
        state.wordSpacing = args[0]
        break
      case OPS.setHScale:
        state.stretch = args[0] / 100
        break
      case OPS.setTextRise:
        state.rise = args[0]
        break
      case OPS.setLeading:
        state.leading = -args[0]
        break
      case OPS.setTextMatrix:
        line = at = Array.from(args[0] as ArrayLike<number>)
        break
      case OPS.moveText:
        nextLine(args[0], args[1])
        break
      case OPS.setLeadingMoveText:
        state.leading = args[1]
        nextLine(args[0], args[1])
        break
      case OPS.nextLine:
        nextLine(0, state.leading)
        break

      case OPS.showText: {
        const start = Util.transform(state.matrix, Util.transform(at, [1, 0, 0, 1, 0, state.rise]))
        const width = writer.write(args[0], start, state, {
          unseen: (x, y) =>
            state.mode === INVISIBLE_MODE ||
            state.opacity < 0.05 ||
            !contains(wholePage, x, y) ||
            (state.white &&
              FILLED_MODES.has(state.mode) &&
              !backdrops.some((box) => contains(box, x, y))),
          furniture: marked.includes(true),
        })
        at = Util.transform(at, [1, 0, 0, 1, width, 0])
        break
      }
    }
  }
  writer.finish()
}

interface Glyph {
  text: string
  /** The empty space before it, as a share of the type size. */
  gap: number
}

/** Puts the glyphs of a page back together into stretches of text. */
class Writer {
  private open:
    { piece: Piece; glyphs: Glyph[]; x: number; y: number; endX: number; endY: number } | undefined

  constructor(
    private readonly pieces: Piece[],
    private readonly page: number,
  ) {}

  /** Adds one instruction's worth of glyphs and says how far they reach. */
  write(
    glyphs: ({ unicode: string; width: number; isSpace: boolean } | number | null)[],
    start: Matrix,
    state: State,
    look: { unseen: (x: number, y: number) => boolean; furniture: boolean },
  ): number {
    const size = state.size * Math.hypot(start[2], start[3])
    const turned = Math.abs(Math.atan2(start[1], start[0])) > MOST_TILT

    let distance = 0
    for (const glyph of glyphs) {
      if (typeof glyph === 'number') {
        distance -= (glyph / 1000) * state.size * state.stretch
        continue
      }
      if (!glyph) continue
      const width = glyph.width * state.unit * state.size * state.stretch
      const x = start[4] + start[0] * distance
      const y = start[5] + start[1] * distance
      const endX = x + start[0] * width
      const endY = y + start[1] * width
      const unseen = size < MINUTE_PT || look.unseen((x + endX) / 2, y + size / 4)
      this.add(
        glyph.unicode,
        { page: this.page, x, y, right: endX, size, unseen, turned, furniture: look.furniture },
        endX,
        endY,
      )
      const spacing = state.letterSpacing + (glyph.isSpace ? state.wordSpacing : 0)
      distance += width + spacing * state.stretch
    }
    return distance
  }

  private add(
    text: string,
    look: Omit<Piece, 'text' | 'tracking' | 'repeats'>,
    endX: number,
    endY: number,
  ): void {
    const { open } = this
    if (open) {
      const { piece } = open
      // Imitation bold paints each letter again before going on to the next.
      const moved = Math.hypot(look.x - open.x, look.y - open.y)
      if (
        LETTER.test(text) &&
        text === open.glyphs[open.glyphs.length - 1].text &&
        moved < look.size * SAME_SPOT
      ) {
        piece.repeats++
        return
      }
      const reach = Math.hypot(endX - look.x, endY - look.y) || 1
      const along = [(endX - look.x) / reach, (endY - look.y) / reach]
      const dx = look.x - open.endX
      const dy = look.y - open.endY
      const gap = (dx * along[0] + dy * along[1]) / look.size
      const drift = Math.abs(dx * along[1] - dy * along[0]) / look.size
      if (
        drift < 0.1 &&
        gap > -0.4 &&
        gap < 1 &&
        Math.abs(piece.size - look.size) < 0.5 &&
        piece.unseen === look.unseen &&
        piece.turned === look.turned &&
        piece.furniture === look.furniture
      ) {
        open.glyphs.push({ text, gap })
        Object.assign(open, { x: look.x, y: look.y, endX, endY })
        piece.right = Math.max(piece.right, endX)
        return
      }
    }
    this.finish()
    const piece = { ...look, text: '', tracking: 0, repeats: 0 }
    this.pieces.push(piece)
    this.open = { piece, glyphs: [{ text, gap: 0 }], x: look.x, y: look.y, endX, endY }
  }

  /**
   * Reads the letters off the last stretch.
   *
   * Only now, because where one word ends depends on how far apart the letters
   * of all of them stand.
   */
  finish(): void {
    if (!this.open) return
    const { piece, glyphs } = this.open
    piece.tracking = trackingOf(glyphs)
    for (const { text, gap } of glyphs) {
      const apart = gap > piece.tracking + WORD_GAP && text !== ' ' && !piece.text.endsWith(' ')
      piece.text += apart ? ` ${text}` : text
    }
    this.open = undefined
  }
}

const LETTER = /^\p{L}+$/u

/**
 * How far apart the letters of a stretch were set on purpose.
 *
 * A low value of the gaps rather than their average: letter spacing moves every
 * letter alike, while a wide gap here and there is only a space between words.
 */
function trackingOf(glyphs: Glyph[]): number {
  const gaps = glyphs
    .filter(
      ({ text }, index) => index > 0 && LETTER.test(text) && LETTER.test(glyphs[index - 1].text),
    )
    .map(({ gap }) => gap)
    .sort((a, b) => a - b)
  return gaps.length < 3 ? 0 : Math.max(0, gaps[Math.floor(gaps.length * 0.2)])
}

/** The text and addresses that hang from a page without being drawn on it. */
async function readAnnotations(
  page: PdfjsPage,
  { AnnotationType }: Pdfjs,
  found: Inspection,
): Promise<void> {
  let annotations: {
    annotationType?: number
    url?: string
    textContent?: string[]
    contentsObj?: { str?: string }
    fieldType?: string
    fieldValue?: string | string[] | null
  }[]
  try {
    annotations = await page.getAnnotations()
  } catch {
    // A file with a broken annotation still has a page to check.
    return
  }
  for (const annotation of annotations) {
    if (annotation.url) found.links.push(annotation.url)
    if (annotation.annotationType === AnnotationType.FREETEXT) {
      found.notes.push(annotation.textContent?.join(' ') || annotation.contentsObj?.str || '')
    }
    // The value of a button is only its state, like the "Off" of a tick box.
    if (annotation.annotationType === AnnotationType.WIDGET && annotation.fieldType !== 'Btn') {
      found.notes.push([annotation.fieldValue ?? ''].flat().join(' '))
    }
  }
  found.notes = found.notes.filter((note) => /[\p{L}\p{N}]{2}/u.test(note))
}

/** Most fonts measure a glyph in thousandths. Some bring a matrix of their own. */
function glyphUnit(page: PdfjsPage, id: string): number {
  try {
    const font = page.commonObjs.get(id) as { fontMatrix?: number[] } | undefined
    return font?.fontMatrix?.[0] ?? 0.001
  } catch {
    return 0.001
  }
}

function isWhite(colour: unknown): boolean {
  const channels = /^#(..)(..)(..)/.exec(String(colour))
  return Boolean(channels?.slice(1).every((part) => parseInt(part, 16) >= WHITE_CHANNEL))
}

/** True for the instructions that fill a shape rather than only outline or clip it. */
function fills(operator: number, OPS: Pdfjs['OPS']): boolean {
  return operator >= OPS.fill && operator <= OPS.closeEOFillStroke
}

function tagOf(tag: unknown): unknown {
  return tag && typeof tag === 'object' ? (tag as { name?: unknown }).name : tag
}

/** The upright box around a rectangle once it is placed on the page. */
function boxOf(m: Matrix, [x0, y0, x1, y1]: ArrayLike<number> & Iterable<number>): Box {
  const xs = [x0, x1].flatMap((x) => [y0, y1].map((y) => m[0] * x + m[2] * y + m[4]))
  const ys = [x0, x1].flatMap((x) => [y0, y1].map((y) => m[1] * x + m[3] * y + m[5]))
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

function overlap(a: Box, b: Box): number {
  const width = Math.min(a[2], b[2]) - Math.max(a[0], b[0])
  const height = Math.min(a[3], b[3]) - Math.max(a[1], b[1])
  return width > 0 && height > 0 ? width * height : 0
}

function contains([left, bottom, right, top]: Box, x: number, y: number): boolean {
  return x >= left && x <= right && y >= bottom && y <= top
}
