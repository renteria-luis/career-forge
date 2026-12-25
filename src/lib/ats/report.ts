import { COLUMN_BREAK, type ExtractedDocument } from '@/lib/parse/extract'
import type { ParseReport } from '@/lib/parse/parse'
import type { Profile } from '@/lib/resume/profile'
import { count, present, settle, type Check, type CheckStatus } from './check'
import {
  contactCheck,
  dateCheck,
  detectFiller,
  detectHiddenAddress,
  detectShortTitles,
  sectionCheck,
} from './contents'
import {
  detectDoubled,
  detectHidden,
  detectNotes,
  detectPictures,
  detectProtection,
  detectScan,
  detectWeight,
} from './file'
import type { Inspection } from './inspect'
import { detectApart, detectColumns, detectEdgeText, detectOrder, detectTurned } from './layout'
import {
  detectCutWords,
  detectGarbled,
  detectJoinedLetters,
  detectLooseAccents,
  detectSpacedLetters,
  detectStuckWords,
  detectSymbols,
} from './wording'

export type { Check, CheckStatus } from './check'

/**
 * What a machine makes of a resume.
 *
 * Deliberately not a score. Every other tool returns a number out of a hundred
 * that nobody can check and nothing can be done about. What is actually useful
 * is the thing itself: which fields came out, in what order the text was read,
 * and which specific choices in the document made that go wrong.
 *
 * Every check here reports something the reader can verify against their own
 * file and act on. If a check cannot name a change, it does not belong. Neither
 * does one that no reader was seen to trip on, or no vendor warns about: a list
 * of superstitions is a score with more words.
 */

export interface AtsReport {
  /** What went wrong first, worst at the top, then everything that did not. */
  checks: Check[]
  /** Lines in the order a parser reads them, for showing the reader directly. */
  readingOrder: string[]
  pages: number
}

const SEVERITY: Record<CheckStatus, number> = { fail: 0, warn: 1, pass: 2 }

/**
 * `inspection` is what the file holds besides its text. Without it, the checks
 * that need it are left out rather than reported as fine.
 */
export function buildAtsReport(
  document: ExtractedDocument,
  profile: Profile,
  parse: ParseReport,
  inspection?: Inspection,
): AtsReport {
  return {
    pages: document.pages,
    readingOrder: document.lines.map((line) => line.text.split(COLUMN_BREAK).join('    ')),
    checks: runChecks(document, profile, parse, inspection).sort(
      (a, b) => SEVERITY[a.status] - SEVERITY[b.status],
    ),
  }
}

function runChecks(
  document: ExtractedDocument,
  profile: Profile,
  parse: ParseReport,
  inspection?: Inspection,
): Check[] {
  const { lines } = document
  const barriers = inspection ? [detectProtection(inspection), detectWeight(inspection)] : []

  // With no text, or none that means anything, the rest would be checking noise.
  const unreadable = document.imageOnly ? noText : detectGarbled(lines)
  if (unreadable) {
    return [unreadable, ...present(...barriers)]
  }

  const columns = detectColumns(lines)
  const pieces = inspection?.pieces ?? []

  const checks = [
    ...settle([...barriers, inspection && detectScan(inspection)], {
      id: 'text-layer',
      title: 'The text can be read',
      detail: `${count(lines.length, 'line')} across ${count(document.pages, 'page')}.`,
    }),
    columns,
    ...settle(
      [
        detectSpacedLetters(lines, pieces),
        detectStuckWords(lines),
        // Between two columns, the line below is not where the word goes on.
        columns.status === 'fail' ? undefined : detectCutWords(lines),
        detectJoinedLetters(pieces),
        detectLooseAccents(lines),
        detectSymbols(lines),
      ],
      {
        id: 'words',
        title: 'Words come out whole',
        detail: 'The characters in the file are the ones on the page.',
      },
    ),
    contactCheck(profile),
    ...present(detectHiddenAddress(inspection?.links ?? [], lines)),
    sectionCheck(parse),
    dateCheck(profile),
    ...settle([detectShortTitles(profile), detectFiller(profile, lines)], {
      id: 'filler',
      title: 'Nothing left over or cut short',
      detail: 'No template text and no abbreviated job titles.',
    }),
    detectEdgeText(document, pieces),
  ]

  // Columns explain both of these, and the way out is the same single column.
  if (columns.status !== 'fail') {
    checks.push(
      ...settle([detectApart(lines)], {
        id: 'apart',
        title: 'Every line is in one piece',
        detail: 'No date or place is pushed away from the text it goes with.',
      }),
    )
  }
  if (inspection) {
    const order = columns.status === 'fail' ? undefined : detectOrder(pieces, document.height)
    const turned = detectTurned(pieces)
    if (order || turned || columns.status !== 'fail') {
      checks.push(
        ...settle([order, turned], {
          id: 'order',
          title: 'Drawn in reading order',
          detail: 'The file holds its text in the same order the page shows it.',
        }),
      )
    }
    checks.push(
      ...settle([detectHidden(inspection), detectDoubled(inspection), detectNotes(inspection)], {
        id: 'hidden',
        title: 'What you see is what is read',
        detail: 'No invisible text, nothing drawn twice, nothing left in a comment.',
      }),
      ...settle([detectPictures(inspection, document)], {
        id: 'pictures',
        title: 'No pictures',
        detail: 'Nothing on the page is locked inside an image.',
      }),
    )
  }
  return checks
}

const noText: Check = {
  id: 'text-layer',
  status: 'fail',
  title: 'This file has no text in it',
  detail: 'Nothing could be read from the page at all.',
  advice:
    'It is a scan, an image export, or a design whose letters were turned into shapes, so every system will see an empty document. Export it again from the original file rather than printing and scanning it.',
}

/** Worst status in the report, for the one-line verdict at the top. */
export function overallStatus(report: AtsReport): CheckStatus {
  if (report.checks.some((check) => check.status === 'fail')) return 'fail'
  if (report.checks.some((check) => check.status === 'warn')) return 'warn'
  return 'pass'
}
