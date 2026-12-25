import { describe, expect, it } from 'vitest'
import { sampleDocument } from '@/lib/resume/fixtures'
import type { StandardSectionId } from '@/lib/resume/document'
import type { Profile } from '@/lib/resume/profile'
import { compileResume } from '@/lib/typst/compile'
import { extractLines, type TextLine } from './extract'
import { parseResume } from './parse'

/**
 * Importing what the app itself produced has to give back what went in. Each
 * case here is something that came back wrong.
 *
 * The lines written out by hand are measured from a resume compiled when the
 * dates were still set in a right-hand column: bold titles at body size, and the
 * detail under them a little smaller and not bold. Those files are still out
 * there to be imported, so both arrangements have to be read.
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

describe('what the app prints now', () => {
  /** Profile → PDF → profile. */
  async function roundTrip(
    profile: Profile,
    sections: StandardSectionId[],
    projectStack: 'below' | 'beside' = 'below',
  ) {
    const summary = 'Builds the pipelines a retailer buys its stock from. '.repeat(10).trim()
    const { pdf } = compileResume(
      { basics: { name: 'Ana Ruiz', summary }, ...profile },
      {
        ...sampleDocument,
        options: { ...sampleDocument.options, projectStack },
        sections: (['summary', ...sections] as const).map((id) => ({
          kind: 'standard',
          id,
          visible: true,
        })),
      },
    )
    return parseResume(await extractLines(pdf)).profile
  }

  it('gives back a job with its dates and how it was worked', async () => {
    const work: Profile['work'] = [
      {
        position: 'Support Analyst',
        name: 'Nomad Analytics',
        location: 'Lima, Peru',
        arrangement: 'remote',
        startDate: '2023-08',
        endDate: '2024-02',
        highlights: ['Tested pre-release hardware.'],
      },
      {
        position: 'Field Engineer',
        // Sixty-seven characters with its place, seven past what a name could
        // have: the employer was filed as a description of the job.
        name: 'Fanshawe College of Applied Arts and Technology',
        location: 'London, ON, Canada',
        arrangement: 'on-site',
        startDate: '2021-01',
        endDate: '2023-07',
      },
      { position: 'Analyst', name: 'Andina Data S.A.C.', startDate: '2019', endDate: '2020' },
    ]
    expect((await roundTrip({ work }, ['work'])).work).toEqual(work)
  })

  it.each(['below', 'beside'] as const)(
    'gives back a project with its stack %s the name',
    async (projectStack) => {
      const projects: Profile['projects'] = [
        {
          name: 'electrical-catalog-dbt',
          keywords: ['SQL', 'dbt', 'GitHub Actions', 'AWS (VPC, EC2)'],
          url: 'https://github.com/ana/electrical-catalog-dbt',
          startDate: '2026-12',
          highlights: ['Building 9 layered models.'],
        },
        { name: 'Ledger', keywords: ['Python', 'SQL', 'CI/CD'] },
      ]
      expect((await roundTrip({ projects }, ['projects'], projectStack)).projects).toEqual(projects)
    },
  )

  it('gives back a title of any length as one title', async () => {
    // A long one goes on to a second line, and that line opened an entry of its
    // own with the end of the title for a name.
    const publications: Profile['publications'] = Array.from({ length: 24 }, (_, index) => ({
      name: `Measuring ${'one more thing '.repeat(index + 1)}in a warehouse`,
      publisher: 'IEEE',
      releaseDate: '2021-11',
    }))
    expect((await roundTrip({ publications }, ['publications'])).publications).toEqual(publications)
  })

  it('goes on reading a section past a line in capitals', async () => {
    // "GPA 3.9/4.0" is short and all capitals, and so are a good many employers.
    // Read as headings they took what was left of the section with them.
    const education: Profile['education'] = [
      { area: 'Data Science', institution: 'NASA', startDate: '2025-09', courses: ['GPA 3.9/4.0'] },
      { area: 'Statistics', institution: 'UNI', startDate: '2015', endDate: '2020' },
    ]
    const printed = education.map(({ courses, ...degree }) => ({ ...degree, score: courses?.[0] }))
    expect((await roundTrip({ education: printed }, ['education'])).education).toEqual(education)
  })
})
