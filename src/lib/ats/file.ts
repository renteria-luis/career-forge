import type { ExtractedDocument } from '@/lib/parse/extract'
import { count, quote, weigh, type Check } from './check'
import type { Inspection, Picture, Piece } from './inspect'
import { FOLIO } from './layout'

/** What the file itself does to a resume, whatever the resume says. */

/** Greenhouse gives this figure for the largest resume it reads. */
const LARGEST_PARSED_BYTES = 2.5 * 1024 * 1024

export function detectProtection({ copyable }: Inspection): Check | undefined {
  if (copyable) return undefined
  return {
    id: 'protected',
    status: 'fail',
    title: 'The file forbids copying its text',
    detail: 'It opens for anyone, with a restriction on taking the text out.',
    advice:
      'A system that respects it gets nothing at all. Export the PDF again without a password or permissions.',
  }
}

export function detectWeight({ bytes }: Inspection): Check | undefined {
  if (bytes <= LARGEST_PARSED_BYTES) return undefined
  return {
    id: 'weight',
    status: 'warn',
    title: 'The file is too heavy for some systems',
    detail: `It weighs ${(bytes / 1024 / 1024).toFixed(1)} MB.`,
    advice:
      'Greenhouse does not read resumes over 2.5 MB. It is nearly always a picture: take it out, or export at a lower quality.',
  }
}

/** Pictures smaller than this are icons, and an icon hides nothing. */
const SMALLEST_PICTURE = 0.005

/** From this share of the page up, the picture is the page. */
const WHOLE_PAGE = 0.5

function lettersOn(pieces: Piece[], page: number, which: (piece: Piece) => boolean): number {
  return pieces
    .filter((piece) => piece.page === page && which(piece))
    .reduce((sum, piece) => sum + weigh(piece.text), 0)
}

/** How much of a page its pictures cover. A scanner may cut one page in strips. */
function coveredBy(pictures: Picture[], page: number): number {
  return pictures
    .filter((picture) => picture.page === page)
    .reduce((sum, picture) => sum + picture.share, 0)
}

/** Pages that are a photograph of paper, with guessed words laid under it. */
function scannedPages({ pictures, pieces }: Pick<Inspection, 'pictures' | 'pieces'>): number[] {
  const whole = [...new Set(pictures.map(({ page }) => page))].filter(
    (page) => coveredBy(pictures, page) >= WHOLE_PAGE,
  )
  return whole.filter((page) => {
    const all = lettersOn(pieces, page, () => true)
    return all > 0 && lettersOn(pieces, page, (piece) => piece.unseen) > all * 0.8
  })
}

export function detectScan(inspection: Inspection): Check | undefined {
  const [page] = scannedPages(inspection)
  if (page === undefined) return undefined
  return {
    id: 'scan',
    status: 'warn',
    title: 'This is a scan with guessed text behind it',
    detail: `Page ${page} is a picture. The words under it were read off that picture by a program.`,
    advice:
      'Whatever it guessed wrong is what a system stores. Export the PDF from the original document instead of scanning the paper.',
  }
}

export function detectPictures(
  { pictures, pieces }: Inspection,
  document: ExtractedDocument,
): Check | undefined {
  const largest = [...pictures].sort((a, b) => b.share - a.share)[0]
  if (!largest || largest.share < SMALLEST_PICTURE) return undefined

  const blank = pictures.find(
    ({ page }) =>
      coveredBy(pictures, page) >= WHOLE_PAGE && !document.lines.some((line) => line.page === page),
  )?.page
  if (blank !== undefined) {
    return {
      id: 'pictures',
      status: 'fail',
      title: `Page ${blank} is only a picture`,
      detail: 'It has no text in it, so nothing on that page can be read.',
      advice: 'Export that page from the original document, or type what it says.',
    }
  }
  // A scan is one big picture, and it has a warning of its own.
  if (scannedPages({ pictures, pieces }).includes(largest.page)) return undefined
  return {
    id: 'pictures',
    status: 'warn',
    title: 'There is a picture on the page',
    detail: `It covers ${Math.max(1, Math.round(largest.share * 100))}% of page ${largest.page}.`,
    advice:
      'Nothing written inside a picture is read, and Greenhouse lists photos and graphics among the reasons a resume fails to parse. Leave it out.',
  }
}

export function detectHidden(inspection: Inspection): Check | undefined {
  const scanned = scannedPages(inspection)
  const hidden = inspection.pieces
    .filter((piece) => piece.unseen && !scanned.includes(piece.page))
    .map((piece) => piece.text.trim())
    .join(' ')
  if (weigh(hidden.replace(FOLIO, '')) < 3) return undefined
  return {
    id: 'hidden',
    status: 'warn',
    title: 'There is text a person cannot see',
    detail: `${quote(hidden)} is in the file, but transparent, too small, off the page or the colour of the paper.`,
    advice:
      'Systems read it like the rest, and it looks like an attempt to fool them. Delete it, or make it visible if it belongs there.',
  }
}

/** Copies closer than this share of the type size are one word drawn twice. */
const SAME_PLACE = 0.25

export function detectDoubled({ pieces }: Inspection): Check | undefined {
  const byText = new Map<string, Piece[]>()
  const doubled = pieces.filter((piece) => piece.repeats > 0).map((piece) => piece.text.trim())
  for (const piece of pieces) {
    const text = piece.text.trim()
    if (weigh(text) === 0) continue
    const twins = byText.get(text) ?? []
    const reach = piece.size * SAME_PLACE
    if (
      twins.some(
        (twin) =>
          twin.page === piece.page &&
          Math.abs(twin.x - piece.x) < reach &&
          Math.abs(twin.y - piece.y) < reach,
      )
    ) {
      doubled.push(text)
    }
    byText.set(text, [...twins, piece])
  }
  if (weigh(doubled.join('')) < 4) return undefined
  return {
    id: 'doubled',
    status: 'warn',
    title: 'Some text is drawn twice',
    detail: `${quote(doubled.join(' '))} is there two times, one on top of the other.`,
    advice:
      'Shadows and imitation bold do this. It reads as the same words twice, or with every letter doubled. Use a real bold font and no shadow.',
  }
}

export function detectNotes({ notes }: Inspection): Check | undefined {
  if (notes.length === 0) return undefined
  return {
    id: 'notes',
    status: 'fail',
    title: 'Some text is not on the page itself',
    detail: `${quote(notes[0])} is in a comment or a form field${notes.length > 1 ? `, and so ${notes.length === 2 ? 'is' : 'are'} ${count(notes.length - 1, 'more')}` : ''}.`,
    advice:
      'Most systems read only the page underneath. Write it in the original document and export again.',
  }
}
