import { describe, expect, it } from 'vitest'
import { loadPdfjs, pdfjsAssetUrls } from '@/lib/parse/pdfjs'
import type { StandardSectionId } from '@/lib/resume/document'
import { sampleDocument } from '@/lib/resume/fixtures'
import type { Profile } from '@/lib/resume/profile'
import { FONT_IDS } from '@/lib/resume/typography'
import { compileResume } from '@/lib/typst/compile'
import { buildFieldIndex, findField } from './field-index'
import { joinPhrases, type TextPiece } from './phrases'

const profile: Profile = {
  basics: {
    name: 'Ana Ruiz',
    summary: 'Analyst with end-to-end and pre-release testing of CI/CD in a cross-functional team.',
  },
  work: [
    {
      position: 'Co-op Band Student',
      name: 'Retail Grid',
      location: 'Lima, Peru',
      arrangement: 'on-site',
      startDate: '2023-08',
      endDate: '2024-02',
      highlights: ['Ran pre-release checks and filed defects.'],
    },
  ],
  projects: [
    { name: 'Ledger', keywords: ['Python', 'SQL', 'GitHub Actions'], startDate: '2026-01' },
  ],
  skills: [{ name: 'Tools', keywords: ['Jira', 'CI/CD'] }],
}

/** The pieces of the first page, read the way the preview reads them. */
async function piecesOf(font: (typeof FONT_IDS)[number]): Promise<TextPiece[]> {
  const sections: StandardSectionId[] = ['summary', 'work', 'projects', 'skills']
  const { pdf } = compileResume(profile, {
    ...sampleDocument,
    options: { ...sampleDocument.options, headline: '' },
    typography: { ...sampleDocument.typography, font },
    sections: sections.map((id) => ({ kind: 'standard', id, visible: true })),
  })
  const pdfjs = await loadPdfjs()
  const task = pdfjs.getDocument({ data: pdf, ...pdfjsAssetUrls() })
  try {
    const page = await (await task.promise).getPage(1)
    const { items } = await page.getTextContent()
    return items.flatMap((item) => {
      if (!('str' in item) || item.str.trim() === '') return []
      const [left, bottom] = [item.transform[4] as number, -item.transform[5] as number]
      return [
        {
          str: item.str,
          font: item.fontName,
          left,
          top: bottom - item.height,
          right: left + item.width,
          bottom,
        },
      ]
    })
  } finally {
    await task.destroy()
  }
}

describe('joinPhrases', () => {
  it.each(FONT_IDS)('gives back what each line says, one field at a time, in %s', async (font) => {
    const phrases = joinPhrases(await piecesOf(font)).map((phrase) => phrase.str)
    expect(phrases).toEqual([
      'Ana Ruiz',
      'PROFESSIONAL SUMMARY',
      'Analyst with end-to-end and pre-release testing of CI/CD in a cross-functional team.',
      'EXPERIENCE',
      'Co-op Band Student',
      '|',
      'Aug 2023 - Feb 2024',
      'Retail Grid, Lima, Peru',
      '|',
      'On-site',
      '•',
      'Ran pre-release checks and filed defects.',
      'PROJECTS',
      'Ledger',
      '|',
      'Jan 2026 - Present',
      'Python, SQL, GitHub Actions',
      'SKILLS',
      'Tools:',
      'Jira, CI/CD',
    ])
  })

  it('opens the summary from any word of it', async () => {
    // Drawn on its own, the "and" of the summary opened the job title, which is
    // the shortest field with those letters in it.
    const phrases = joinPhrases(await piecesOf('carlito'))
    const summary = phrases.find((phrase) => phrase.str.startsWith('Analyst'))!
    expect(findField(buildFieldIndex(profile), summary.str, 0.4)).toBe('basics.summary')
  })
})
