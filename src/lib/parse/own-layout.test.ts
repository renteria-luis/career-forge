import { describe, expect, it } from 'vitest'
import type { TextLine } from './extract'
import { parseResume } from './parse'

/**
 * Lines as they come out of a resume this app compiled, measured from a real
 * one: bold titles at body size with the dates in a right-hand column, and the
 * detail under them a little smaller and not bold.
 *
 * Importing what the app itself produced has to give back what went in. Each
 * case here is something that came back wrong.
 */
const BODY = 9.5

function parse(...body: [text: string, bold?: boolean, size?: number][]) {
  const at = (index: number) => 740 - index * 12
  const lines: TextLine[] = [
    { text: 'Ana Ruiz', x: 22, y: 770, size: 18.5, bold: true, page: 1 },
    // A summary long enough for the parser to work out the body size, kept
    // ahead of the section under test so none of it is read into that one.
    { text: 'PROFESSIONAL SUMMARY', x: 22, y: at(0), size: 10.5, bold: true, page: 1 },
    ...Array.from({ length: 6 }, (_, index) => ({
      text: `An ordinary sentence of summary, line ${index}`,
      x: 22,
      y: at(index + 1),
      size: BODY,
      bold: false,
      page: 1,
    })),
    ...body.map(([text, bold = false, size = BODY], index) => ({
      text,
      x: 22,
      y: at(index + 7),
      size,
      bold,
      page: 1,
    })),
  ]
  return parseResume({ pages: 1, lines, imageOnly: false }).profile
}

describe('a stack set on its own line under a project', () => {
  it('is read as the stack, however long it runs', () => {
    // Up to sixty characters it was taken as a stack; past that, as a
    // description. The form has no description field, so the stack printed
    // on the page with nowhere to edit it, and printed as plain text.
    const { projects } = parse(
      ['PROJECTS', true, 10.5],
      ['electrical-catalog-dbt\tDec 2026 - Present', true],
      ['SQL, dbt, DuckDB, Python, requests, pytest, GitHub Actions, Claude Code', false, 8.9],
      ['github.com/ana/electrical-catalog-dbt', false, 8.7],
      ['• Building 9 layered dbt models on DuckDB.'],
    )
    expect(projects?.[0]).toMatchObject({
      name: 'electrical-catalog-dbt',
      keywords: [
        'SQL',
        'dbt',
        'DuckDB',
        'Python',
        'requests',
        'pytest',
        'GitHub Actions',
        'Claude Code',
      ],
      url: 'https://github.com/ana/electrical-catalog-dbt',
    })
    expect(projects?.[0].description).toBeUndefined()
  })

  it('leaves a sentence under a project as its description', () => {
    const { projects } = parse(
      ['PROJECTS', true, 10.5],
      ['ledger\tDec 2026', true],
      ['A double-entry ledger, written to learn how accounting systems reconcile.'],
    )
    expect(projects?.[0].keywords).toBeUndefined()
    expect(projects?.[0].description).toBe(
      'A double-entry ledger, written to learn how accounting systems reconcile.',
    )
  })
})

describe('a date set beside the institution', () => {
  it('stays with the degree instead of opening an entry of its own', () => {
    // "Expected December 2026" right-aligned on the institution line read as a
    // second, dateless degree whose field of study was the college's name.
    const { education } = parse(
      ['EDUCATION', true, 10.5],
      ['Graduate Certificate, Artificial Intelligence\tSep 2025 - Dec 2026', true],
      ['Fanshawe College, London, ON\tExpected December 2026'],
      ['GPA 4.16/4.2, Dean’s Honour Roll every term.'],
    )
    expect(education).toHaveLength(1)
    expect(education?.[0]).toMatchObject({
      area: 'Graduate Certificate, Artificial Intelligence',
      institution: 'Fanshawe College',
      location: 'London, ON',
      startDate: '2025-09',
      endDate: '2026-12',
      courses: ['GPA 4.16/4.2, Dean’s Honour Roll every term.'],
    })
  })
})

describe('one heading over two sections', () => {
  it('files each labelled line under the section it names', () => {
    const profile = parse(
      ['CERTIFICATIONS AND LANGUAGES', true, 10.5],
      ['Certifications: AWS Certified Cloud Practitioner (CLF-C02)', true],
      ['Languages: Spanish (native), English (advanced), French (basic)', true],
    )
    expect(profile.certificates).toEqual([
      expect.objectContaining({ name: 'AWS Certified Cloud Practitioner (CLF-C02)' }),
    ])
    expect(profile.languages).toEqual([
      { language: 'Spanish', fluency: 'native' },
      { language: 'English', fluency: 'advanced' },
      { language: 'French', fluency: 'basic' },
    ])
  })

  it('leaves a skills line labelled Languages among the skills', () => {
    // Programming languages. Only a heading that names two sections is split.
    const { skills, languages } = parse(
      ['SKILLS', true, 10.5],
      ['Languages: Python, Go, SQL', true],
    )
    expect(skills).toEqual([{ name: 'Languages', keywords: ['Python', 'Go', 'SQL'] }])
    expect(languages).toBeUndefined()
  })
})
