import type * as PdfjsModule from 'pdfjs-dist'
import { loadPdfjs, pdfjsAssetUrls } from './pdfjs'

export type PdfjsDocument = Awaited<ReturnType<typeof PdfjsModule.getDocument>['promise']>
export type PdfjsPage = Awaited<ReturnType<PdfjsDocument['getPage']>>

/**
 * Turns a PDF into positioned lines of text.
 *
 * Plain text extraction is lossy here: a PDF carries glyphs at coordinates, not
 * paragraphs, so "Ana Ruiz Peña" and the headline underneath it arrive as two
 * runs with no separator between them. Rebuilding lines from coordinates is the
 * only way to know what was on its own line — and line structure is most of
 * what the parser has to work with.
 *
 * This is also what an applicant tracking system does, which is why the ATS
 * check reports on exactly this output rather than a second implementation.
 */

/** A stretch of a line with no wide gap in it. */
export interface LinePart {
  text: string
  x: number
  right: number
}

export interface TextLine {
  text: string
  /** Left edge, in points from the left of the page. */
  x: number
  /**
   * Where the last word ends, from the left of the page. A line that stops at
   * the margin ran out of room, and the next one finishes it.
   */
  right?: number
  /** Baseline, in points from the bottom of the page. */
  y: number
  /** Cap height of the tallest run on the line — a good proxy for font size. */
  size: number
  /**
   * True when the line opens in a bold face. Leading emphasis is what marks a
   * section heading or a job title; the rest of the line often is not bold —
   * the date beside a title usually is not.
   */
  bold: boolean
  /**
   * The words the line opens with in bold, up to the first that are not.
   *
   * Where the weight changes is where a name ends, and sometimes it is the only
   * thing that says so: a certificate's name can hold the same hyphen that sets
   * its issuer apart.
   */
  boldOpening?: string
  /**
   * The web address the line links to, when it links to one. A link that reads
   * as a word, like "Verify" or "Portfolio", keeps its address out of the text.
   */
  link?: string
  /**
   * What stands on each side of the wide gaps, when the line has any. Where each
   * stretch starts is what tells a second column from a date set at the right.
   */
  parts?: LinePart[]
  page: number
}

export interface ExtractedDocument {
  pages: number
  lines: TextLine[]
  /** Set when the file carries no text layer at all. */
  imageOnly: boolean
  /**
   * Which paper the file was set on, when it is recognisable. Someone importing
   * a resume already chose a size, and asking them again is asking twice.
   */
  paper?: 'a4' | 'letter'
  /** Width and height of the first page, in points. */
  width?: number
  height?: number
}

interface Run {
  str: string
  x: number
  y: number
  size: number
  /** How far the run reaches, as the file's own fonts measure it. */
  width: number
  bold: boolean
  link?: string
}

/**
 * Where a run ends.
 *
 * Gaps have to be measured from where the previous run ended, not where it
 * began, or every long title looks like it is followed by a column break. This
 * used to be guessed at half the type size a letter, which was off by as much
 * as 158pt on a long bold line: it saw columns that were not there, and missed
 * dates set at the right of a long title. The guess is only for a run that
 * arrives with no width at all.
 */
function endOf(run: Run): number {
  return run.x + (run.width > 0 ? run.width : run.str.length * run.size * 0.5)
}

/**
 * pdf.js 6 calls Math.sumPrecise, which is a recent proposal and missing on
 * some runtimes. It catches the failure and carries on with degraded numbers,
 * so supply it rather than let position maths quietly lose precision.
 */
function ensureSumPrecise(): void {
  const math = Math as unknown as { sumPrecise?: (values: Iterable<number>) => number }
  math.sumPrecise ??= (values) => {
    let total = 0
    for (const value of values) total += value
    return total
  }
}

/** Runs whose baselines sit within this many points are on the same line. */
const LINE_TOLERANCE = 2.5

/** A horizontal gap wider than this reads as a deliberate separation. */
const COLUMN_GAP = 18

/** A gap narrower than this share of the type size is no gap at all. */
const WORD_GAP = 0.1

/**
 * Marks a wide gap inside a line.
 *
 * Resume templates right-align dates and locations against a job title on the
 * same visual line, and that gap is the only thing separating them. Collapsing
 * it to a space threw the boundary away, which is how "Hikvision" and its
 * location ended up as one employer name. A tab never occurs in extracted PDF
 * text, so it is safe to use as the marker.
 */
export const COLUMN_BREAK = '\t'

function groupIntoLines(runs: Run[], page: number): TextLine[] {
  const rows: Run[][] = []
  for (const run of [...runs].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.at(-1)
    if (row && Math.abs(row[0].y - run.y) <= LINE_TOLERANCE) row.push(run)
    else rows.push([run])
  }

  return rows.map((row) => {
    const ordered = [...row].sort((a, b) => a.x - b.x)
    const light = ordered.findIndex((run) => !run.bold)
    const opening = light < 0 ? ordered : ordered.slice(0, light)
    return {
      text: joinRuns(ordered),
      x: ordered[0].x,
      right: endOf(ordered[ordered.length - 1]),
      y: ordered[0].y,
      size: Math.max(...ordered.map((r) => r.size)),
      bold: ordered[0].bold,
      boldOpening: opening.length > 0 ? joinRuns(opening) : undefined,
      link: ordered.find((run) => run.link)?.link,
      parts: splitAtGaps(ordered),
      page,
    }
  })
}

/** The stretches of a line that wide gaps keep apart, or nothing if none do. */
function splitAtGaps(ordered: Run[]): LinePart[] | undefined {
  const groups: Run[][] = [[ordered[0]]]
  for (const run of ordered.slice(1)) {
    const group = groups[groups.length - 1]
    if (run.x - endOf(group[group.length - 1]) > COLUMN_GAP) groups.push([run])
    else group.push(run)
  }
  if (groups.length < 2) return undefined
  return groups.map((group) => ({
    text: joinRuns(group),
    x: group[0].x,
    right: endOf(group[group.length - 1]),
  }))
}

/** Reads runs off one line, left to right, marking the wide gaps between them. */
function joinRuns(ordered: Run[]): string {
  let text = ''
  let previous: Run | undefined
  for (const run of ordered) {
    if (previous && text !== '') {
      const gap = run.x - endOf(previous)
      // A change of weight or colour starts a run of its own in the middle of a
      // word. "Docker" and the comma after it touch, and are not two words.
      const touches = previous.width > 0 && Math.abs(gap) < WORD_GAP * run.size
      if (gap > COLUMN_GAP) text += COLUMN_BREAK
      else if (!touches && !/\s$/.test(text)) text += ' '
    }
    text += run.str
    previous = run
  }
  // Collapse runs of whitespace but keep column breaks intact.
  return text
    .replace(/[^\S\t]+/g, ' ')
    .replace(/ ?\t+ ?/g, COLUMN_BREAK)
    .trim()
}

/** A link on the page: where it goes, and the area that opens it. */
interface PageLink {
  url: string
  /** Left, bottom, right and top, in the same points the runs are placed in. */
  rect: number[]
}

/**
 * The web addresses a page links to.
 *
 * Text extraction hands back the words of a link and never where they go, which
 * lost nothing while every link here printed its own address.
 */
async function readLinks(page: PdfjsPage, upright: number[]): Promise<PageLink[]> {
  try {
    const annotations = (await page.getAnnotations()) as Partial<PageLink>[]
    return annotations.flatMap(({ url, rect }) => {
      if (!rect || !/^https?:/i.test(url ?? '')) return []
      const [x0, y0] = place(upright, rect[0], rect[1])
      const [x1, y1] = place(upright, rect[2], rect[3])
      const corners = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]
      return [{ url: url!, rect: corners }]
    })
  } catch {
    // Like weight, a hint and never a requirement. A resume is worth reading
    // without its links.
    return []
  }
}

/**
 * What takes a point in the file to where a viewer shows it: the page upright,
 * measured from its bottom left corner.
 *
 * A file can store a page on its side and ask for it to be turned, and read as
 * stored, that page has no lines in it at all.
 */
export function uprightMatrix(page: PdfjsPage): number[] {
  const { transform, height } = page.getViewport({ scale: 1 })
  const [a, b, c, d, e, f] = transform as number[]
  return [a, -b, c, -d, e, height - f]
}

function place([a, b, c, d, e, f]: number[], x: number, y: number): [number, number] {
  return [a * x + c * y + e, b * x + d * y + f]
}

/** True when a run starts inside a link. Its baseline is the link's lower edge. */
function covers({ rect: [left, bottom, right, top] }: PageLink, x: number, y: number): boolean {
  return x >= left - 1 && x < right && y >= bottom - 1 && y < top
}

/** A4 is 595x842pt and Letter 612x792pt; a few points of slack covers rounding. */
function detectPaper(width: number, height: number): 'a4' | 'letter' | undefined {
  const near = (value: number, target: number) => Math.abs(value - target) < 6
  if (near(width, 612) && near(height, 792)) return 'letter'
  if (near(width, 595) && near(height, 842)) return 'a4'
  return undefined
}

export function extractLines(bytes: Uint8Array): Promise<ExtractedDocument> {
  return withPdf(bytes, readDocument)
}

/** Opens a PDF for as long as it takes to read it, and always closes it. */
export async function withPdf<T>(
  bytes: Uint8Array,
  read: (doc: PdfjsDocument) => Promise<T>,
): Promise<T> {
  ensureSumPrecise()
  const pdfjs = await loadPdfjs()
  // The loading task owns the document and its worker, and releasing them is
  // an explicit call — the preview has always made it, this path never did.
  // Every upload left one behind, which on the server is per request forever.
  const task = pdfjs.getDocument({ data: bytes, ...pdfjsAssetUrls() })
  try {
    return await read(await task.promise)
  } finally {
    await task.destroy()
  }
}

export async function readDocument(doc: PdfjsDocument): Promise<ExtractedDocument> {
  const lines: TextLine[] = []
  let paper: 'a4' | 'letter' | undefined
  let pageWidth: number | undefined
  let pageHeight: number | undefined

  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber)
    const upright = uprightMatrix(page)
    if (pageNumber === 1) {
      const { width, height } = page.getViewport({ scale: 1 })
      paper = detectPaper(width, height)
      pageWidth = width
      pageHeight = height
    }
    const content = await page.getTextContent()
    // Text extraction alone never loads the fonts, so weight lookups all come
    // back empty. Walking the operator list is what populates them.
    await page.getOperatorList()
    const links = await readLinks(page, upright)
    const runs: Run[] = []

    for (const item of content.items) {
      if (!('str' in item) || item.str.trim() === '') continue
      let bold = false
      try {
        // The embedded PostScript name is the only reliable weight signal;
        // pdf.js internal ids like "g_d0_f1" mean nothing across documents.
        // Names arrive subset-prefixed, e.g. "ZFLOEJ+SourceSans3-Bold".
        const font = page.commonObjs.get(item.fontName) as { name?: string } | undefined
        bold = /bold|black|heavy|semib/i.test(font?.name ?? '')
      } catch {
        // Font not resolvable. Weight is a hint, never a requirement.
      }
      const [x, y] = place(upright, item.transform[4], item.transform[5])
      runs.push({
        str: item.str,
        x,
        y,
        size: item.height as number,
        width: item.width as number,
        bold,
        link: links.find((link) => covers(link, x, y))?.url,
      })
    }

    if (runs.length > 0) lines.push(...groupIntoLines(runs, pageNumber))
  }

  return {
    pages: doc.numPages,
    lines: lines.filter((line) => line.text !== ''),
    // A scan with no text layer extracts to nothing. Saying so is far more
    // useful than handing back an empty profile as though parsing succeeded.
    imageOnly: lines.length === 0,
    paper,
    width: pageWidth,
    height: pageHeight,
  }
}
