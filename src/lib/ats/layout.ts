import { parseDateRange } from '@/lib/parse/dates'
import {
  COLUMN_BREAK,
  type ExtractedDocument,
  type LinePart,
  type TextLine,
} from '@/lib/parse/extract'
import { count, quote, weigh, type Check } from './check'
import type { Piece } from './inspect'

/**
 * Where the text sits, and whether every reader takes it in the same order.
 *
 * Two kinds of reader exist and they fail on opposite things. One goes by
 * position and takes anything set apart for a column of its own. The other goes
 * by the order the file was drawn in and never looks at the page. A layout is
 * safe when both arrive at the same text.
 *
 * The limits below come from printing one resume with one defect at a time and
 * giving it to twelve readers, from pdftotext to PDFBox.
 */

/** Two baselines closer than this are one line. */
const SAME_LINE_PT = 2.5

/** How much of a page the smaller column holds before it is a column. */
const COLUMN_SHARE = 0.12

/** Text this close to the top or bottom edge sits where headers and footers go. */
const EDGE_MARGIN_PT = 34

/** US Letter, for a file that did not say. */
const DEFAULT_HEIGHT_PT = 792

/** True when a run of text is essentially just a date or a date range. */
function isMostlyDate(text: string): boolean {
  const range = parseDateRange(text)
  if (!range) return false
  // Allow for a trailing qualifier like "(Expected Dec 2026)".
  return range.matched.length >= text.length * 0.5
}

function pagesOf<T extends { page: number }>(items: T[]): T[][] {
  const pages = new Map<number, T[]>()
  for (const item of items) {
    const page = pages.get(item.page)
    if (page) page.push(item)
    else pages.set(item.page, [item])
  }
  return [...pages.values()]
}

/** The stretches of a line with nothing wide between them. */
function partsOf(line: TextLine): LinePart[] {
  const right = line.right ?? line.x + line.text.length * line.size * 0.5
  return line.parts ?? [{ text: line.text, x: line.x, right }]
}

/**
 * How much of a page runs down beside the rest of it, as a share of its text.
 *
 * Tries every left edge as the start of a second column. What makes one is text
 * that begins there, stays clear of the text to its left, and does not wait for
 * it: the lines of two columns fall at heights of their own, a little above or
 * below each other. A date at the right of its title never does that, and
 * neither does a centred heading.
 */
function besideShare(lines: TextLine[]): number {
  const total = lines.reduce((sum, line) => sum + weigh(line.text), 0)
  const rows = lines.map((line) => ({ y: line.y, size: line.size, parts: partsOf(line) }))
  const starts = new Set(rows.flatMap(({ parts }) => parts.map(({ x }) => Math.round(x))))
  let widest = 0

  for (const start of starts) {
    const gutter = start - 4
    let run: { y: number; size: number; left: number; right: number }[] = []

    const close = () => {
      const own = run.filter((row) => row.left === 0)
      const beside = own.filter((row) =>
        run.some((other) => other.left > 0 && Math.abs(other.y - row.y) < row.size * 0.8),
      )
      if (beside.length >= 3) {
        const left = run.reduce((sum, row) => sum + row.left, 0)
        const right = run.reduce((sum, row) => sum + row.right, 0)
        widest = Math.max(widest, Math.min(left, right) / total)
      }
      run = []
    }

    for (const { y, size, parts } of rows) {
      if (parts.some((part) => part.x < gutter && part.right > gutter)) {
        close()
        continue
      }
      const side = (on: (part: LinePart) => boolean) =>
        parts.filter(on).reduce((sum, part) => sum + weigh(part.text), 0)
      const left = side((part) => part.right <= gutter)
      const right = side((part) => part.x >= gutter)
      if (left + right > 0) run.push({ y, size, left, right })
    }
    close()
  }
  return widest
}

/**
 * Two columns is the single most common way a resume becomes unreadable: a
 * parser walks the page in reading order and interleaves them, so a job title
 * ends up glued to an unrelated skill.
 *
 * Two signals, because neither catches it alone. Where the columns happen to
 * share a baseline the extractor merges them into one line with a wide gap in
 * the middle. Where they do not, which is most of the time, since columns flow
 * independently, the lines come out separately and run down beside each other.
 */
export function detectColumns(lines: TextLine[]): Check {
  const substantial = lines.filter((line) => line.text.replace(COLUMN_BREAK, '').length > 25)
  if (substantial.length < 6) {
    return {
      id: 'columns',
      status: 'pass',
      title: 'Single column',
      detail: 'There is not enough text here to run into a column problem.',
    }
  }

  const merged = substantial.filter((line) => {
    const parts = line.text.split(COLUMN_BREAK).map((part) => part.trim())
    if (parts.length < 2) return false
    /**
     * A date to the right of a job title produces the same wide gap a second
     * column does, and length cannot tell them apart: "Feb 2023 - Present" is
     * as long as a short sentence. What separates them is what the right-hand
     * side is: a date is a date, a column is prose.
     */
    return parts.filter((part) => part.length >= 18 && !isMostlyDate(part)).length >= 2
  })
  const mergedShare = merged.length / substantial.length
  const beside = Math.max(0, ...pagesOf(lines).map(besideShare))

  if (beside >= COLUMN_SHARE || mergedShare > 0.25) {
    return {
      id: 'columns',
      status: 'fail',
      title: 'Reads as two columns',
      detail:
        beside >= COLUMN_SHARE
          ? `${Math.round(beside * 100)}% of the text on a page runs down beside the rest of it.`
          : `${merged.length} of ${substantial.length} body lines carry text on both sides of a wide gap.`,
      advice:
        'Applicant tracking systems read a page left to right, so two columns interleave into one scrambled stream. Set the resume in a single column. The reading order below shows what a system actually receives.',
    }
  }
  if (beside > 0) {
    return {
      id: 'columns',
      status: 'warn',
      title: 'A block of text sits beside the rest',
      detail: 'A few lines run down next to others instead of under them.',
      advice:
        'Some systems mix the two line by line. Move that block above or below, so the page has one column from top to bottom.',
    }
  }
  return {
    id: 'columns',
    status: 'pass',
    title: 'Single column',
    detail: 'Text runs in one column, which is what survives extraction.',
  }
}

/** A list marker on its own, like "1." or "(2)". It is not text set apart. */
const LIST_NUMBER = /^\(?\d{1,2}[.)]$/

/**
 * Text pushed to the far side of its line.
 *
 * The most usual thing in a resume, and it is why this went unreported at first:
 * the extractor here puts such a line back together. Three of twelve readers do
 * not. They take the far side for a second column, and the dates of a job come
 * out after its bullets or after the next job.
 */
export function detectApart(lines: TextLine[]): Check | undefined {
  const apart = lines
    .map((line) =>
      line.text
        .split(COLUMN_BREAK)
        .map((part) => part.trim())
        .filter((part) => weigh(part) > 0 && !LIST_NUMBER.test(part)),
    )
    .filter((parts) => parts.length > 1)
  if (apart.length === 0) return undefined

  const dated = apart.filter((parts) => parts.some(isMostlyDate))
  const mostlyDates = dated.length * 2 >= apart.length
  const [first, ...rest] = mostlyDates ? dated[0] : apart[0]
  const example = `${quote(first)} and ${quote(rest[rest.length - 1])}`
  const where = `A wide gap splits ${count(apart.length, 'line')}, as between ${example}.`

  return mostlyDates
    ? {
        id: 'apart',
        status: 'warn',
        title: 'Dates are set apart from their line',
        detail: where,
        advice:
          'Some systems take the far side of a line for a second column and file those dates away from their job. Write them right after the title: "Engineer | Feb 2023 - Present".',
      }
    : {
        id: 'apart',
        status: 'warn',
        title: 'Some lines are split by a wide gap',
        detail: where,
        advice:
          'Tables, tabs and text pushed to the right can come out as separate columns, away from what they belong to. Put it all in one run of text, with a comma or a "|" in between.',
      }
}

/** Stretches of text that the file draws before something above them, or after something below. */
export function outOfTurn(pieces: Piece[]): Piece[] {
  return pagesOf(pieces.filter((piece) => !piece.turned && weigh(piece.text) > 0)).flatMap(
    (page) => {
      // One entry per line drawn, however many pieces it came in.
      const drawn: { y: number; size: number; weight: number; pieces: Piece[] }[] = []
      for (const piece of page) {
        const last = drawn[drawn.length - 1]
        if (last && Math.abs(last.y - piece.y) <= SAME_LINE_PT) {
          last.pieces.push(piece)
          last.weight += weigh(piece.text)
        } else {
          drawn.push({ y: piece.y, size: piece.size, weight: weigh(piece.text), pieces: [piece] })
        }
      }

      // The heaviest run of lines that only ever goes down the page is the text
      // read in order. Whatever is left was drawn out of turn.
      const best = drawn.map((line) => line.weight)
      const before = drawn.map(() => -1)
      for (let index = 0; index < drawn.length; index++) {
        for (let earlier = 0; earlier < index; earlier++) {
          const slack = Math.max(drawn[index].size, drawn[earlier].size) * 0.9
          const goesDown = drawn[index].y <= drawn[earlier].y + slack
          if (goesDown && best[earlier] + drawn[index].weight > best[index]) {
            best[index] = best[earlier] + drawn[index].weight
            before[index] = earlier
          }
        }
      }
      const inTurn = new Set<number>()
      for (let at = best.indexOf(Math.max(...best)); at >= 0; at = before[at]) inTurn.add(at)
      return drawn.filter((_, index) => !inTurn.has(index)).flatMap((line) => line.pieces)
    },
  )
}

export function detectOrder(pieces: Piece[], height = DEFAULT_HEIGHT_PT): Check | undefined {
  // Headers and footers are drawn whenever suits the program, and they have a
  // check of their own.
  const lost = outOfTurn(pieces).filter(
    (piece) =>
      weigh(piece.text) >= 3 &&
      !piece.furniture &&
      piece.y > EDGE_MARGIN_PT &&
      piece.y < height - EDGE_MARGIN_PT,
  )
  if (lost.length === 0) return undefined
  return {
    id: 'order',
    status: 'warn',
    title: 'The file is not drawn in reading order',
    detail: `${quote(lost[0].text)} is stored in the file in a different place from where it shows on the page.`,
    advice:
      'Many systems read a file in the order it was drawn, not the way it looks. Text boxes and design tools cause this. Keep everything in one flow of text, outside any box.',
  }
}

export function detectTurned(pieces: Piece[]): Check | undefined {
  const turned = pieces.filter((piece) => piece.turned && weigh(piece.text) >= 3)
  if (turned.length === 0) return undefined
  return {
    id: 'turned',
    status: 'warn',
    title: 'Some text is set at an angle',
    detail: `${quote(turned[0].text)} does not run straight across the page.`,
    advice: 'Readers drop text like this or scatter its letters. Set it straight, in its own line.',
  }
}

/** A header and a footer together are never more of a resume than this. */
const MOST_FURNITURE = 0.3

/** A page number, with or without the total. */
export const FOLIO = /\b(?:page|página|pág\.?)?\s*\d{1,3}\s*(?:(?:\/|of|de)\s*\d{1,3})?\s*$/i

/**
 * The lines that sit alone at the top or the bottom of a page.
 *
 * Being close to the edge is not enough. A full page with narrow margins runs
 * its text all the way down, and that is body text, not a footer.
 */
function marginLines(document: ExtractedDocument): TextLine[] {
  const height = document.height ?? DEFAULT_HEIGHT_PT
  return pagesOf(document.lines).flatMap((page) => {
    const rows = [...page].sort((a, b) => b.y - a.y)
    const alone = (inside: TextLine[], next?: TextLine) => {
      const last = inside[inside.length - 1]
      if (!last || !next) return Boolean(last)
      return Math.abs(last.y - next.y) > Math.max(last.size, next.size) * 2
    }

    const top = rows.filter((line) => line.y > height - EDGE_MARGIN_PT)
    const bottom = rows.filter((line) => line.y < EDGE_MARGIN_PT).reverse()
    return [
      ...(alone(top, rows[top.length]) ? top : []),
      ...(alone(bottom, rows[rows.length - bottom.length - 1]) ? bottom : []),
    ]
  })
}

/**
 * Text in the header or footer, which many parsers never look at.
 *
 * Only what the rest of the page does not say. Losing a page number, or a name
 * that is also in the body, costs nothing.
 */
export function detectEdgeText(document: ExtractedDocument, pieces: Piece[] = []): Check {
  const margin = marginLines(document)
  const marked = pieces.filter((piece) => piece.furniture)
  const letters = (some: Piece[]) => some.reduce((sum, piece) => sum + weigh(piece.text), 0)
  // A program that marks a whole page as furniture is not telling us anything.
  const furniture = letters(marked) < letters(pieces) * MOST_FURNITURE ? marked : []
  const isFurniture = (line: TextLine) =>
    furniture.some((piece) => piece.page === line.page && Math.abs(piece.y - line.y) < 1)
  const body = document.lines
    .filter((line) => !margin.includes(line) && !isFurniture(line))
    .map((line) => line.text.toLowerCase())
    .join(' ')

  const onlyThere = [...margin.map((line) => line.text), ...furniture.map((piece) => piece.text)]
    .map((text) => text.replace(FOLIO, ''))
    .filter((text) =>
      (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.@-]{2,}/gu) ?? []).some(
        (word) => !body.includes(word),
      ),
    )

  if (onlyThere.length === 0) {
    return {
      id: 'edges',
      status: 'pass',
      title: 'Nothing hidden in the margins',
      detail: 'Nothing that matters sits only in a header or footer.',
    }
  }
  return {
    id: 'edges',
    status: 'warn',
    title: 'Text sits in the header or footer',
    detail: `${quote(onlyThere[0].split(COLUMN_BREAK).join(' '))} is only in the margin of the page.`,
    advice:
      'Many systems skip headers and footers entirely. If your name or phone number is up there, move it into the body of the page.',
  }
}
