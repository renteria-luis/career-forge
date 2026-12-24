import { describe, expect, it } from 'vitest'
import { COLUMN_BREAK, extractLines } from '@/lib/parse/extract'
import { loadPdfjs, pdfjsAssetUrls } from '@/lib/parse/pdfjs'
import type { ResumeDocument, StandardSectionId } from '@/lib/resume/document'
import { sampleDocument } from '@/lib/resume/fixtures'
import type { Profile } from '@/lib/resume/profile'
import {
  FONT_IDS,
  FONT_SIZE_DEFAULT,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  type FontId,
} from '@/lib/resume/typography'
import { compileResume } from './compile'
import { DEFAULT_TITLES } from './model'

/**
 * Whether the page says the same thing to everything that reads it.
 *
 * Readers disagree about order. Some follow the file and some follow the page,
 * and the second kind takes whatever stands apart from its neighbours for a
 * column of its own. Dates at the right margin came out after the bullets of
 * their own job, or run into the end of another line, and only where the bullets
 * were short, which made it look as though one entry was built differently.
 *
 * Nothing here compares one reader with another. It holds the page to what
 * leaves them nothing to disagree about.
 */

const EVERY_SECTION = Object.keys(DEFAULT_TITLES) as StandardSectionId[]

function compile(
  profile: Profile,
  sections: StandardSectionId[] = EVERY_SECTION,
  overrides: Partial<Pick<ResumeDocument, 'typography' | 'options'>> = {},
) {
  return compileResume(profile, {
    ...sampleDocument,
    ...overrides,
    sections: sections.map((id) => ({ kind: 'standard', id, visible: true })),
  }).pdf
}

async function linesOf(pdf: Uint8Array): Promise<string[]> {
  return (await extractLines(pdf)).lines.map((line) => line.text)
}

/** Short bullets, no bullets, and every section there is. */
const profile: Profile = {
  basics: {
    name: 'Ana Ruiz',
    label: 'Data Engineer',
    email: 'ana@example.com',
    phone: '+51 999 888 777',
    location: { city: 'Lima', countryCode: 'Peru' },
    url: 'https://ana.dev',
    summary: 'Builds the pipelines a retailer buys its stock from.',
  },
  work: [
    {
      position: 'Support Analyst',
      name: 'Nomad Analytics',
      location: 'Lima, Peru',
      arrangement: 'remote',
      startDate: '2023-08',
      endDate: '2024-02',
      highlights: ['Tested hardware.', 'Filed defects.'],
    },
    {
      position: 'Field Engineer',
      name: 'Retail Grid',
      location: 'Toronto, ON',
      arrangement: 'hybrid',
      startDate: '2021-01',
      endDate: '2023-07',
    },
  ],
  education: [
    {
      studyType: 'Graduate Certificate',
      area: 'Artificial Intelligence',
      institution: 'Fanshawe College',
      location: 'London, ON, Canada',
      startDate: '2025-09',
      endDate: '2026-12',
      courses: ['Team project tracked in Jira.'],
    },
  ],
  projects: [
    {
      name: 'Ledger',
      keywords: ['Python', 'SQL'],
      url: 'https://github.com/ana/ledger',
      startDate: '2026-01',
      highlights: ['Reconciles accounts.'],
    },
  ],
  skills: [{ name: 'Languages', keywords: ['Python', 'SQL'] }],
  certificates: [
    { name: 'CKA', issuer: 'CNCF', date: '2025-01', url: 'https://credly.com/badges/a1b2' },
  ],
  awards: [{ title: 'Best Paper', awarder: 'IEEE', date: '2024-05', summary: 'For a talk.' }],
  publications: [{ name: 'On Ledgers', publisher: 'ACM', releaseDate: '2023-03' }],
  languages: [{ language: 'Spanish', fluency: 'Native' }],
  volunteer: [
    { position: 'Mentor', organization: 'Code Club', startDate: '2020', highlights: ['Taught.'] },
  ],
  interests: [{ name: 'Chess' }],
  references: [{ name: 'Luz Vega', reference: 'Knows how to finish things.' }],
}

describe('reading order', () => {
  it.each(['below', 'beside'] as const)(
    'sets every line as one run of text, with a stack %s the name',
    async (projectStack) => {
      const options = { ...sampleDocument.options, projectStack }
      const lines = await linesOf(compile(profile, EVERY_SECTION, { options }))
      expect(lines).toContain('INTERESTS')
      expect(lines.filter((line) => line.includes(COLUMN_BREAK))).toEqual([])
    },
  )

  it('says when, where and how beside each title, ahead of its bullets', async () => {
    const lines = await linesOf(compile(profile, ['work', 'education', 'projects']))
    expect(lines.slice(lines.indexOf('EXPERIENCE'))).toEqual([
      'EXPERIENCE',
      'Support Analyst | Aug 2023 - Feb 2024',
      'Nomad Analytics, Lima, Peru | Remote',
      '• Tested hardware.',
      '• Filed defects.',
      'Field Engineer | Jan 2021 - Jul 2023',
      'Retail Grid, Toronto, ON | Hybrid',
      'EDUCATION',
      'Graduate Certificate, Artificial Intelligence | Sep 2025 - Dec 2026',
      'Fanshawe College, London, ON, Canada',
      '• Team project tracked in Jira.',
      'PROJECTS',
      'Ledger | Jan 2026 - Present',
      'Python, SQL',
      'github.com/ana/ledger',
      '• Reconciles accounts.',
    ])
  })

  it.each([FONT_SIZE_MIN, FONT_SIZE_DEFAULT, FONT_SIZE_MAX])(
    'keeps the name of a %spt resume in reach of the line under it',
    async (size) => {
      // At twice the height pdfminer takes the two for separate blocks, and it
      // read the contact details of some resumes ahead of whose they were.
      const typography = { ...sampleDocument.typography, size }
      for (const label of ['Data Engineer', undefined]) {
        const basics = { ...profile.basics, label }
        const { lines } = await extractLines(compile({ basics }, ['summary'], { typography }))
        expect(lines[0].text).toBe('Ana Ruiz')
        expect(lines[0].size / lines[1].size).toBeLessThan(2)
      }
    },
  )
})

describe('the end of a line', () => {
  /** Titles a little longer each time, so the line runs out at every point. */
  const lengths = Array.from({ length: 80 }, (_, index) => 55 + index)
  const titleOf = (length: number) => `Analyst ${'i '.repeat(length).trim()}`
  const times = (lines: string[], words: string) =>
    lines.filter((line) => line.includes(words)).length

  it('never falls inside a date, an arrangement or an issuer', async () => {
    const lines = await linesOf(
      compile(
        {
          basics: { name: 'Ana Ruiz' },
          work: lengths.map((length) => ({
            position: titleOf(length),
            name: titleOf(length),
            arrangement: 'on-site',
            startDate: '2023-08',
            endDate: '2024-02',
          })),
          certificates: lengths.map((length) => ({
            name: titleOf(length),
            issuer: 'Amazon Web Services',
            date: '2026-12',
            expiryDate: '2029-12',
          })),
        },
        ['work', 'certificates'],
      ),
    )
    for (const whole of [
      'Aug 2023 - Feb 2024',
      'On-site',
      'Amazon Web Services',
      'Issued: Dec 2026',
      'Expires: Dec 2029',
    ]) {
      expect(times(lines, whole), whole).toBe(lengths.length)
    }
  })

  it('never falls inside a tool or a word with a hyphen in it', async () => {
    // "GitHub" on one line and "Actions" on the next is not a tool anybody
    // searches for, and a reader that mends hyphenation makes "prerelease" out
    // of "pre-" and "release".
    const lines = await linesOf(
      compile(
        {
          basics: { name: 'Ana Ruiz' },
          projects: lengths.map((length) => ({
            name: 'Ledger',
            keywords: [titleOf(length), 'GitHub Actions'],
            highlights: [`${titleOf(length)} pre-release`, `${titleOf(length)} CI/CD`],
          })),
        },
        ['projects'],
      ),
    )
    for (const whole of ['GitHub Actions', 'pre-release', 'CI/CD']) {
      expect(times(lines, whole), whole).toBe(lengths.length)
    }
  })
})

describe('the letters on the page', () => {
  const summary = 'Certified office staff: fifty fluent attitudes to difficult software validation.'

  /** What each glyph on the first page stands for. */
  async function glyphsOf(pdf: Uint8Array): Promise<string[]> {
    const pdfjs = await loadPdfjs()
    const task = pdfjs.getDocument({ data: pdf, ...pdfjsAssetUrls() })
    try {
      const page = await (await task.promise).getPage(1)
      const { fnArray, argsArray } = await page.getOperatorList()
      const shown = argsArray.filter((_, index) => fnArray[index] === pdfjs.OPS.showText)
      return shown.flatMap(([items]: [({ unicode?: string } | number | null)[]]) =>
        items.flatMap((item) => (typeof item === 'object' && item?.unicode ? [item.unicode] : [])),
      )
    } finally {
      await task.destroy()
    }
  }

  it.each<FontId>(FONT_IDS)('are drawn one at a time in %s', async (font) => {
    // One glyph for "ti" is two letters only to a reader that looks it up. Some
    // keep the first and drop the rest, and "validation" came out "validaton".
    const typography = { ...sampleDocument.typography, font }
    const glyphs = await glyphsOf(
      compile({ basics: { name: 'Ana Ruiz', summary } }, ['summary'], { typography }),
    )
    expect(glyphs.join('')).toContain('validation')
    expect(glyphs.filter((glyph) => glyph.length > 1)).toEqual([])
  })

  it('are all ones a person can see', async () => {
    // A joiner holds two words together on the page and is written into the text
    // as a character of its own, where a search for either word trips over it.
    const text = (await linesOf(compile(profile))).join('\n')
    expect(text).not.toMatch(/[\u00ad\u200b-\u200f\u2060-\u206f\ufeff]/)
  })
})
