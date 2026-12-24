import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FONTS, FONT_IDS } from '@/lib/resume/typography'
import { sampleDocument, sampleProfile } from '@/lib/resume/fixtures'
import { extractLines } from '@/lib/parse/extract'
import { TypstCompileError, compileResume } from './compile'

/** Set DUMP_PDF to a directory to keep the output for a visual look. */
const dumpDir = process.env.DUMP_PDF

describe('compileResume', () => {
  it('produces a PDF from the sample profile', () => {
    const result = compileResume(sampleProfile, sampleDocument)
    if (dumpDir) writeFileSync(`${dumpDir}/resume.pdf`, result.pdf)

    // A PDF that does not start with the magic bytes is not a PDF, whatever
    // the compiler reported.
    expect(Buffer.from(result.pdf.slice(0, 5)).toString()).toBe('%PDF-')
    expect(result.pdf.length).toBeGreaterThan(1000)
    expect(result.pageCount).toBeGreaterThanOrEqual(1)
  })

  it('reports overflow instead of silently exceeding the page limit', () => {
    const many = {
      ...sampleProfile,
      work: Array.from({ length: 40 }, (_, i) => ({
        name: `Company ${i}`,
        position: 'Engineer',
        startDate: '2020-01',
        endDate: '2021-01',
        highlights: ['Did a considerable amount of work that takes a full line to describe.'],
      })),
    }
    const result = compileResume(many, sampleDocument)
    expect(result.pageCount).toBeGreaterThan(1)
    expect(result.overflow).toBe(true)
  })

  it('renders an empty profile without throwing', () => {
    // A new user opens the editor before typing anything. That must produce a
    // blank page, not a crash.
    const result = compileResume({}, { ...sampleDocument, sections: [] })
    expect(result.pageCount).toBe(1)
  })

  it('treats quotes and backslashes as text, not as Typst source', () => {
    // The reason data goes through sys.inputs rather than string interpolation.
    // If this ever throws, something started building template source by hand.
    const hostile = {
      basics: {
        name: 'A"quote #and \\backslash $math$',
        summary: '#panic("template injection")',
      },
    }
    const result = compileResume(hostile, {
      ...sampleDocument,
      sections: [{ kind: 'standard' as const, id: 'summary', visible: true }],
    })
    expect(result.pageCount).toBe(1)
  })

  // The schema now rejects both of these at the boundary, which is where they
  // should stop. These stay because this guard is the one that matters if a
  // caller ever reaches the compiler without going through the schema, and the
  // cast is what makes that bypass explicit rather than accidental.
  const withTemplate = (template: string) =>
    ({ ...sampleDocument, template }) as unknown as typeof sampleDocument

  it('rejects a template name that could escape the template directory', () => {
    expect(() => compileResume(sampleProfile, withTemplate('../../../etc/passwd'))).toThrow(
      /Invalid template name/,
    )
  })

  it('raises a typed error when the template itself is broken', () => {
    expect(() => compileResume(sampleProfile, withTemplate('nope'))).toThrow()
  })

  // The registry promises a file for every font id. This is the test that keeps
  // that promise honest — a missing or misnamed file silently falls back to
  // another face, which is invisible until a user complains their PDF looks wrong.
  it.each(FONT_IDS)('renders in %s with the real family embedded', (font) => {
    const result = compileResume(sampleProfile, {
      ...sampleDocument,
      typography: { ...sampleDocument.typography, font },
    })
    const raw = Buffer.from(result.pdf).toString('latin1')
    const embedded = [...new Set(raw.match(/\/BaseFont\s*\/[A-Za-z0-9+\-_,.]+/g) ?? [])].join(' ')
    const expected = FONTS[font].family.replace(/ /g, '')

    expect(embedded).toContain(expected)
    // Substitution is the failure mode that matters: Typst falls back silently,
    // so a PDF carrying any other family means the requested one was not found.
    for (const other of FONT_IDS.filter((id) => id !== font)) {
      expect(embedded).not.toContain(FONTS[other].family.replace(/ /g, ''))
    }
  })

  it('exposes TypstCompileError for callers to catch', () => {
    expect(new TypstCompileError([]).name).toBe('TypstCompileError')
  })
})

describe('layout blocks', () => {
  it('reports where every section and entry landed', () => {
    // The preview is an image with no structure of its own, so rearranging on
    // it depends on reading the layout back out of the compiler that made it.
    const { blocks } = compileResume(sampleProfile, {
      ...sampleDocument,
      options: { ...sampleDocument.options, maxPages: 3 },
    })
    const ids = blocks.map((block) => block.id)

    expect(ids).toContain('section:work')
    expect(ids).toContain('work.0')
    expect(ids).toContain('work.1')
    expect(ids).toContain('section:education')
  })

  it('orders blocks down the page', () => {
    const { blocks } = compileResume(sampleProfile, {
      ...sampleDocument,
      options: { ...sampleDocument.options, maxPages: 3 },
    })
    const work = blocks.find((b) => b.id === 'work.0')
    const second = blocks.find((b) => b.id === 'work.1')
    expect(work && second && second.y > work.y).toBe(true)
  })

  it('keeps the profile index, not the printed position', () => {
    // Entries that would print nothing are dropped, so counting what came out
    // would move the wrong one.
    const { blocks } = compileResume(
      { basics: { name: 'Ana' }, work: [{}, { position: 'Engineer' }] },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'work', visible: true }] },
    )
    expect(blocks.map((b) => b.id)).toEqual(['section:work', 'work.1'])
  })
})

describe('project links', () => {
  it('prints several links on one line, separated by pipes', async () => {
    const { pdf } = compileResume(
      {
        basics: { name: 'Ana' },
        projects: [
          {
            name: 'Ledger',
            url: 'https://github.com/ana/ledger',
            moreUrls: ['https://ledger.app'],
          },
        ],
      },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'projects', visible: true }] },
    )
    const { lines } = await extractLines(pdf)
    expect(lines.map((line) => line.text.replace(/\s+/g, ' ').trim())).toContain(
      'github.com/ana/ledger | ledger.app',
    )
  })
})

describe('a certificate', () => {
  const compile = async (name: string) => {
    const { pdf } = compileResume(
      {
        basics: { name: 'Ana' },
        certificates: [
          {
            name,
            issuer: 'Amazon Web Services',
            date: '2026-12',
            expiryDate: '2029-12',
            url: 'https://www.credly.com/badges/a1b2',
          },
        ],
      },
      { ...sampleDocument, sections: [{ kind: 'standard', id: 'certificates', visible: true }] },
    )
    const { lines } = await extractLines(pdf)
    const heading = lines.findIndex((line) => line.text === 'CERTIFICATIONS')
    return lines
      .slice(heading + 1)
      .map((line) => ({ ...line, text: line.text.replace(/\s+/g, ' ') }))
  }

  it('takes one line, with its dates after the issuer and a link that opens', async () => {
    const lines = await compile('AWS Certified Cloud Practitioner')
    expect(lines.map((line) => line.text)).toEqual([
      'AWS Certified Cloud Practitioner - Amazon Web Services | Issued: Dec 2026 | Expires: Dec 2029 | Verify',
    ])
    expect(lines[0].link).toBe('https://www.credly.com/badges/a1b2')
  })

  it('sends down whole whatever the name leaves no room for', async () => {
    // Left to wrap like any other text, the line broke after "Issued:" and the
    // date it announced started the next one.
    const lines = await compile(
      'A Certificate Whose Name Goes On For Long Enough '.repeat(2).trim(),
    )
    expect(lines).toHaveLength(2)
    for (const whole of ['Amazon Web Services', 'Issued: Dec 2026', 'Expires: Dec 2029']) {
      expect(lines.filter((line) => line.text.includes(whole))).toHaveLength(1)
    }
  })
})

describe('a project stack set beside the name', () => {
  it('prints on the name line, after the dates when there are any', async () => {
    const keywords = ['Python', 'SQL']
    const { pdf } = compileResume(
      {
        basics: { name: 'Ana' },
        projects: [
          { name: 'Ledger', keywords },
          { name: 'Catalog', keywords, startDate: '2026-01' },
        ],
      },
      {
        ...sampleDocument,
        options: { ...sampleDocument.options, projectStack: 'beside' },
        sections: [{ kind: 'standard', id: 'projects', visible: true }],
      },
    )
    const text = (await extractLines(pdf)).lines.map((line) => line.text)
    expect(text).toContain('Ledger | Python, SQL')
    expect(text).toContain('Catalog | Jan 2026 - Present | Python, SQL')
  })
})
