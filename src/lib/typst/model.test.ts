import { describe, expect, it } from 'vitest'
import { sampleDocument, sampleProfile } from '@/lib/resume/fixtures'
import { buildRenderModel, formatDate, formatRange } from './model'

describe('formatDate', () => {
  it('names the month when there is one', () => {
    expect(formatDate('2023-02')).toBe('Feb 2023')
  })

  it('leaves a year-only date as a year', () => {
    // Imported resumes often only remember the year, and inventing a month
    // would be inventing a fact.
    expect(formatDate('2021')).toBe('2021')
  })
})

describe('formatRange', () => {
  it('reads an open-ended role as Present', () => {
    expect(formatRange('2023-02', undefined)).toBe('Feb 2023 - Present')
  })

  it('joins a closed range', () => {
    expect(formatRange('2021', '2023-01')).toBe('2021 - Jan 2023')
  })

  it('returns nothing when there are no dates at all', () => {
    expect(formatRange(undefined, undefined)).toBeUndefined()
  })
})

describe('buildRenderModel', () => {
  it('renders sections in document order, not profile order', () => {
    const model = buildRenderModel(sampleProfile, {
      ...sampleDocument,
      sections: [
        { kind: 'standard', id: 'education', visible: true },
        { kind: 'standard', id: 'work', visible: true },
      ],
    })
    expect(model.sections.map((s) => s.title)).toEqual(['Education', 'Experience'])
  })

  it('drops a section the user hid', () => {
    const model = buildRenderModel(sampleProfile, {
      ...sampleDocument,
      sections: [{ kind: 'standard', id: 'work', visible: false }],
    })
    expect(model.sections).toHaveLength(0)
  })

  it('drops a section with no content rather than printing an empty heading', () => {
    const model = buildRenderModel(
      { basics: { name: 'Ana' } },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'work', visible: true }] },
    )
    expect(model.sections).toHaveLength(0)
  })

  it('honours a custom section title over the default', () => {
    const model = buildRenderModel(sampleProfile, {
      ...sampleDocument,
      sections: [{ kind: 'standard', id: 'work', visible: true, title: 'Where I have worked' }],
    })
    expect(model.sections[0]?.title).toBe('Where I have worked')
  })

  it('omits contact details the document turned off', () => {
    const model = buildRenderModel(sampleProfile, {
      ...sampleDocument,
      options: { ...sampleDocument.options, showPhone: false, showEmail: false },
    })
    expect(model.contacts.join(' ')).not.toContain('999')
    expect(model.contacts.join(' ')).not.toContain('@')
  })

  it('prefers the document headline over the profile label', () => {
    // The profile carries the person's usual headline; a document may aim at a
    // specific job, and that choice has to win.
    const model = buildRenderModel(sampleProfile, {
      ...sampleDocument,
      options: { ...sampleDocument.options, headline: 'Backend Engineer' },
    })
    expect(model.headline).toBe('Backend Engineer')
  })

  it('resolves the font id to the family name Typst looks up', () => {
    const model = buildRenderModel(sampleProfile, sampleDocument)
    expect(model.page.font).toBe('Carlito')
  })

  it('keeps an entry whose employer is missing', () => {
    // Imports lose fields. Dropping the entry would lose real work history.
    const model = buildRenderModel(sampleProfile, {
      ...sampleDocument,
      sections: [{ kind: 'standard', id: 'work', visible: true }],
    })
    const entries = model.sections[0]?.entries ?? []
    expect(entries).toHaveLength(3)
    expect(entries[2]?.subtitle).toBeUndefined()
    expect(entries[2]?.title).toBe('Research Assistant')
  })
})

describe('where a job was and how it was worked', () => {
  const withWork = (job: Record<string, unknown>) =>
    buildRenderModel(
      { work: [{ position: 'Engineer', ...job }] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'work', visible: true }] },
    ).sections[0].entries[0]

  it('reads the employer and the place as one line', () => {
    expect(withWork({ name: 'Nomad Analytics', location: 'Toronto, ON' }).subtitle).toBe(
      'Nomad Analytics, Toronto, ON',
    )
  })

  it('leaves the employer alone when there is no place', () => {
    expect(withWork({ name: 'Nomad Analytics' }).subtitle).toBe('Nomad Analytics')
  })

  it('prints the place alone when the employer is missing', () => {
    // Half a parsed import is still worth setting.
    expect(withWork({ location: 'Toronto, ON' }).subtitle).toBe('Toronto, ON')
  })

  it('sets the arrangement apart, so it can sit under the dates', () => {
    expect(withWork({ name: 'Acme', arrangement: 'remote' }).subtitleMeta).toBe('Remote')
    expect(withWork({ name: 'Acme', arrangement: 'on-site' }).subtitleMeta).toBe('On-site')
  })

  it('says nothing when the arrangement was not given', () => {
    expect(withWork({ name: 'Acme' }).subtitleMeta).toBeUndefined()
  })
})

describe('education', () => {
  const withEducation = (entry: Record<string, unknown>) =>
    buildRenderModel(
      { education: [entry] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'education', visible: true }] },
    ).sections[0].entries[0]

  it('puts the place beside the institution', () => {
    expect(
      withEducation({ institution: 'Fanshawe College', location: 'London, ON, Canada' }).subtitle,
    ).toBe('Fanshawe College, London, ON, Canada')
  })

  it('keeps the qualification in front of the field when there is one', () => {
    expect(
      withEducation({ institution: 'X', studyType: 'BSc', area: 'Computer Science' }).title,
    ).toBe('BSc, Computer Science')
  })

  it('leaves the field standing alone when no qualification was given', () => {
    // The form asks for it behind a button, so most entries will not have one.
    expect(withEducation({ institution: 'X', area: 'Computer Science' }).title).toBe(
      'Computer Science',
    )
  })
})

describe('projects', () => {
  it('prints a project date range the way a job reads', () => {
    // Nothing covered projects here, and the form had no date inputs at all —
    // so a range that arrived from an import was carried the whole way to the
    // page with no test in between saying what it should look like.
    const model = buildRenderModel(
      {
        projects: [{ name: 'Ledger', startDate: '2023-02', endDate: '2024-06' }],
      },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'projects', visible: true }] },
    )
    expect(model.sections[0].entries[0].meta).toBe('Feb 2023 - Jun 2024')
  })

  it('leaves a dateless project without a date line', () => {
    const model = buildRenderModel(
      { projects: [{ name: 'Ledger', description: 'A double-entry ledger.' }] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'projects', visible: true }] },
    )
    expect(model.sections[0].entries[0].meta).toBeUndefined()
  })

  it('prints every link a project has, first one first', () => {
    // A repository and a live demo are both worth a click, and a project
    // that could hold only one made the person choose.
    const model = buildRenderModel(
      {
        projects: [
          {
            name: 'Ledger',
            url: 'https://github.com/ana/ledger',
            moreUrls: ['https://www.ledger.app/', 'https://ana.dev/ledger'],
          },
        ],
      },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'projects', visible: true }] },
    )
    expect(model.sections[0].entries[0].links).toEqual([
      { href: 'https://github.com/ana/ledger', label: 'github.com/ana/ledger' },
      { href: 'https://www.ledger.app/', label: 'ledger.app' },
      { href: 'https://ana.dev/ledger', label: 'ana.dev/ledger' },
    ])
  })

  it('sets the stack on its own line unless asked otherwise', () => {
    const model = buildRenderModel(
      { projects: [{ name: 'Ledger', keywords: ['Python', 'SQL'] }] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'projects', visible: true }] },
    )
    expect(model.sections[0].entries[0]).toMatchObject({ keywords: ['Python', 'SQL'] })
    expect(model.sections[0].entries[0].titleKeywords).toBeUndefined()
  })

  it('moves the stack beside the name when the document asks for it', () => {
    const model = buildRenderModel(
      { projects: [{ name: 'Ledger', keywords: ['Python', 'SQL'] }] },
      {
        ...sampleDocument,
        options: { ...sampleDocument.options, projectStack: 'beside' },
        sections: [{ kind: 'standard', id: 'projects', visible: true }],
      },
    )
    expect(model.sections[0].entries[0]).toMatchObject({ titleKeywords: ['Python', 'SQL'] })
    expect(model.sections[0].entries[0].keywords).toBeUndefined()
  })

  it('prints a further link even when the first was left empty', () => {
    const model = buildRenderModel(
      { projects: [{ name: 'Ledger', moreUrls: ['https://ledger.app'] }] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'projects', visible: true }] },
    )
    expect(model.sections[0].entries[0].links).toEqual([
      { href: 'https://ledger.app', label: 'ledger.app' },
    ])
  })
})

describe('certificates', () => {
  const withCertificate = (certificate: Record<string, unknown>) =>
    buildRenderModel(
      { certificates: [{ name: 'CKA', ...certificate }] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'certificates', visible: true }] },
    ).sections[0].entries[0]

  it('says which date is which', () => {
    // "Dec 2026 - Dec 2029" is how a job reads, and a certificate is not three
    // years of anything.
    expect(withCertificate({ date: '2026-12', expiryDate: '2029-12' }).dates).toEqual([
      'Issued: Dec 2026',
      'Expires: Dec 2029',
    ])
  })

  it('leaves out the date nobody gave', () => {
    // Plenty of certificates never expire, and saying nothing is the answer.
    expect(withCertificate({ date: '2026-12' }).dates).toEqual(['Issued: Dec 2026'])
    expect(withCertificate({ expiryDate: '2029-12' }).dates).toEqual(['Expires: Dec 2029'])
    expect(withCertificate({}).dates).toBeUndefined()
  })

  it('prints a word for the link instead of its address', () => {
    // A badge lives at a random identifier: sixty characters nobody can read,
    // on a line that has an issuer and two dates to fit.
    const url = 'https://www.credly.com/badges/a1b2c3d4-e5f6-7890-abcd-ef1234567890'
    expect(withCertificate({ url }).links).toEqual([{ label: 'Verify', href: url }])
    expect(withCertificate({}).links).toBeUndefined()
  })
})

describe('empty entries', () => {
  it('drops an entry that would print nothing', () => {
    // The editor opens with a blank role so there is somewhere to type. It must
    // not produce an Experience heading with nothing under it.
    const model = buildRenderModel(
      { basics: { name: 'Ana' }, work: [{}] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'work', visible: true }] },
    )
    expect(model.sections).toHaveLength(0)
  })

  it('keeps an entry that has only a date', () => {
    const model = buildRenderModel(
      { basics: { name: 'Ana' }, work: [{ startDate: '2021' }] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'work', visible: true }] },
    )
    expect(model.sections[0]?.entries).toHaveLength(1)
  })

  it('keeps the entries that have content and drops the ones that do not', () => {
    const model = buildRenderModel(
      { basics: { name: 'Ana' }, work: [{ position: 'Engineer' }, {}, { name: 'Acme' }] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'work', visible: true }] },
    )
    expect(model.sections[0]?.entries).toHaveLength(2)
  })
})

describe('blank lines', () => {
  it('drops the empty line a textarea leaves behind', () => {
    // The form keeps every line the user typed, including the one Enter has
    // just made, or the newline vanishes as fast as it is created. The page
    // must not print an empty bullet for it.
    const model = buildRenderModel(
      {
        basics: { name: 'Ana' },
        work: [{ position: 'Engineer', highlights: ['Did a thing', '', '  ', 'Did another'] }],
      },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'work', visible: true }] },
    )
    expect(model.sections[0]?.entries[0]?.highlights).toEqual(['Did a thing', 'Did another'])
  })

  it('leaves no bullet list at all when every line is blank', () => {
    const model = buildRenderModel(
      { basics: { name: 'Ana' }, work: [{ position: 'Engineer', highlights: ['', ''] }] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'work', visible: true }] },
    )
    expect(model.sections[0]?.entries[0]?.highlights).toBeUndefined()
  })
})
