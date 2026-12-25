import { describe, expect, it } from 'vitest'
import { handmadePdf, picture, write, type HandmadePdf } from '../../../test/pdf'
import { analyse } from './analyse'

/**
 * One resume that is fine, and the same one with a single thing wrong.
 *
 * Each has to raise its own warning and nothing else. A check that also fires on
 * its neighbour's defect sends people to fix what is not broken.
 */
const NAME = write('Ana Ruiz', 250, 730, { size: 18, font: 'Bold' })
const REST = [
  write('ana@example.com | 548-555-0100 | London, ON', 190, 710),
  write('EXPERIENCE', 60, 680, { size: 12, font: 'Bold' }),
  write('Software Engineer | Feb 2020 - Mar 2023', 60, 662, { font: 'Bold' }),
  write('Acme Inc., Toronto, ON', 60, 648),
  write('- Certified the office software and its difficult validation workflow.', 70, 634),
  write('- Filed defects and followed every one of them until it was closed.', 70, 620),
  write('EDUCATION', 60, 590, { size: 12, font: 'Bold' }),
  write('Bachelor of Engineering | 2013 - 2017', 60, 572, { font: 'Bold' }),
  write('Fanshawe College, London, ON', 60, 558),
  write('SKILLS', 60, 528, { size: 12, font: 'Bold' }),
  write('Python, SQL, Docker, GitHub Actions, Playwright and Postgres', 60, 510),
]
const SOUND = [NAME, ...REST].join('\n')

function read(pdf: Partial<HandmadePdf> & { also?: string }) {
  const { also = '', pages = [`${SOUND}\n${also}`], ...rest } = pdf
  return analyse(new File([handmadePdf({ pages, ...rest })], 'resume.pdf'))
}

async function problems(pdf: Parameters<typeof read>[0]): Promise<string[]> {
  const { report } = await read(pdf)
  return report.checks
    .filter((check) => check.status !== 'pass')
    .map((check) => `${check.status} ${check.id}`)
}

describe('a resume with nothing wrong', () => {
  it('raises nothing', async () => {
    expect(await problems({})).toEqual([])
  })
})

describe('a resume with one thing wrong', () => {
  const WHITE = '1 1 1 rg'
  const cases: [defect: string, pdf: Parameters<typeof read>[0], expected: string][] = [
    [
      'a date at the right margin',
      { also: write('Support Analyst', 60, 480) + write('Jan 2018 - Jan 2020', 460, 480) },
      'warn apart',
    ],
    [
      'a table held together by tabs',
      { also: write('Languages', 60, 480) + write('Spanish, English', 200, 480) },
      'warn apart',
    ],
    ['the name drawn after everything else', { pages: [[...REST, NAME].join('\n')] }, 'warn order'],
    [
      'a line standing on its side',
      { also: 'q 0 1 -1 0 30 300 cm BT /Body 10 Tf (Portfolio of work) Tj ET Q' },
      'warn turned',
    ],
    [
      'letters pushed apart',
      { also: write('CERTIFICATES', 60, 480, { first: '1.2 Tc' }) },
      'warn spaced',
    ],
    [
      'letters with spaces typed in between',
      { also: write('A W A R D S and more', 60, 480) },
      'warn spaced',
    ],
    [
      'two letters in one character',
      { also: write('of\x01ce', 60, 480, { font: 'Joined' }) },
      'warn joined',
    ],
    [
      'an icon from an icon font',
      { also: write('\x01', 60, 480, { font: 'Icons' }) + write('ana@example.com', 74, 480) },
      'warn symbols',
    ],
    [
      'white text on the paper',
      { also: write('kubernetes', 60, 480, { first: WHITE }) },
      'warn hidden',
    ],
    ['invisible text', { also: write('kubernetes', 60, 480, { first: '3 Tr' }) }, 'warn hidden'],
    [
      'transparent text',
      { also: write('kubernetes', 60, 480, { first: '/Clear gs' }) },
      'warn hidden',
    ],
    ['text too small to see', { also: write('kubernetes', 60, 480, { size: 1 }) }, 'warn hidden'],
    [
      'bold made by drawing twice',
      { also: write('Certificates', 60, 480) + write('Certificates', 60.3, 480) },
      'warn doubled',
    ],
    [
      'bold made by drawing each letter twice',
      // Back to where the letter began, less a hair, in thousandths of the size.
      {
        also: 'BT /Body 10 Tf 60 480 Td [(A) 640 (A) (W) 917 (W) (A) 640 (A) (R) 695 (R) (D) 695 (D)] TJ ET',
      },
      'warn doubled',
    ],
    ['text left outside the page', { also: write('kubernetes', -200, 480) }, 'warn hidden'],
    ['a photo', { also: picture(500, 650, 75, 100) }, 'warn pictures'],
    [
      'the phone number in a page header',
      {
        also: `/Artifact <</Type /Pagination /Subtype /Header>> BDC ${write('548-555-0199', 60, 760)} EMC`,
      },
      'warn edges',
    ],
    [
      'text added as a comment',
      {
        annotations: [
          '<< /Type /Annot /Subtype /FreeText /Rect [60 470 300 490] /DA (/Helv 10 Tf 0 g) /Contents (AWS Cloud Practitioner) >>',
        ],
      },
      'fail notes',
    ],
    [
      'text typed into a form',
      {
        annotations: [
          '<< /Type /Annot /Subtype /Widget /FT /Tx /T (more) /Rect [60 470 300 490] /V (Fluent in Quechua) >>',
        ],
      },
      'fail notes',
    ],
    [
      'a profile behind a word',
      {
        also: write('LinkedIn', 60, 480),
        annotations: [
          '<< /Type /Annot /Subtype /Link /Rect [60 478 100 490] /A << /S /URI /URI (https://www.linkedin.com/in/anaruiz) >> >>',
        ],
      },
      'warn links',
    ],
    ['copying forbidden', { protect: { mayCopy: false } }, 'fail protected'],
    ['a file heavier than Greenhouse reads', { ballast: 2_700_000 }, 'warn weight'],
    [
      'a scan with guessed words behind it',
      { pages: [`${picture(0, 0, 612, 792)}\n${SOUND.replaceAll('BT ', 'BT 3 Tr ')}`] },
      'warn scan',
    ],
    [
      'a scan kept in strips',
      {
        pages: [
          `${picture(0, 0, 612, 264)}${picture(0, 264, 612, 264)}${picture(0, 528, 612, 264)}\n${SOUND.replaceAll('BT ', 'BT 3 Tr ')}`,
        ],
      },
      'warn scan',
    ],
    ['a page that is only a picture', { pages: [SOUND, picture(0, 0, 612, 792)] }, 'fail pictures'],
  ]

  it.each(cases)('%s', async (_, pdf, expected) => {
    expect(await problems(pdf)).toEqual([expected])
  })

  it('two columns, and says so once', async () => {
    // The date of the job stands apart as well, and it is the same problem with
    // the same way out.
    const side = Array.from({ length: 8 }, (_, index) =>
      write('Skill of some kind and level', 400, 656 - index * 14),
    )
    const found = await problems({ also: side.join('\n') })
    expect(found).toContain('fail columns')
    expect(found).not.toContain('warn apart')
    expect(found).not.toContain('warn order')
  })
})

describe('things that look wrong and are not', () => {
  const cases: [what: string, pdf: Parameters<typeof read>[0]][] = [
    [
      'white text on a dark band',
      {
        also: `q 0.1 0.2 0.4 rg 50 470 400 20 re f Q ${write('Certified Scrum Master', 60, 476, { first: '1 1 1 rg' })}`,
      },
    ],
    [
      'white text on a band made of one thick line',
      {
        also: `q 20 w 0.1 0.2 0.4 RG 50 480 m 450 480 l S Q ${write('Certified Scrum Master', 60, 476, { first: '1 1 1 rg' })}`,
      },
    ],
    ['a slightly open heading', { also: write('CERTIFICATES', 60, 480, { first: '0.9 Tc' }) }],
    ['an icon-sized picture', { also: picture(60, 480, 10, 10) }],
    [
      'the page number and the name again in a footer',
      { also: `/Artifact BMC ${write('Ana Ruiz - Page 1/2', 270, 25)} EMC` },
    ],
    [
      'a page stored on its side and shown upright',
      { pages: [`q 0 1 -1 0 792 0 cm ${SOUND} Q`], rotate: 90, width: 792, height: 612 },
    ],
    [
      'an address written out and linked as well',
      {
        also: write('linkedin.com/in/anaruiz', 60, 480),
        annotations: [
          '<< /Type /Annot /Subtype /Link /Rect [60 478 180 490] /A << /S /URI /URI (https://www.linkedin.com/in/anaruiz/) >> >>',
        ],
      },
    ],
    [
      // Fifty points taller than Letter. Measured against that, the name and the
      // contact line of every A4 resume were "in the header".
      'a name near the top of an A4 page',
      { pages: [`q 1 0 0 1 0 50 cm ${SOUND} Q`], width: 595, height: 842 },
    ],
    [
      'an empty tick box',
      {
        annotations: [
          '<< /Type /Annot /Subtype /Widget /FT /Btn /T (agree) /Rect [60 470 70 480] /V /Off /AS /Off >>',
        ],
      },
    ],
    ['a page number pushed off the page', { also: write('Page 1', 700, 20) }],
    ['a word with a letter twice in a row', { also: write('Skillful hill climbing', 60, 480) }],
    ['a file protected against changes only', { protect: { mayCopy: true } }],
  ]

  it.each(cases)('%s', async (_, pdf) => {
    expect(await problems(pdf)).toEqual([])
  })
})

describe('a file that does not open', () => {
  it('says that it asks for a password', async () => {
    await expect(read({ protect: { password: 'secret', mayCopy: true } })).rejects.toThrow(
      /asks for a password/,
    )
  })

  it('says that it is damaged', async () => {
    const file = new File(['%PDF-1.4\nand then nothing a reader can use'], 'resume.pdf')
    await expect(analyse(file)).rejects.toThrow(/damaged/)
  })
})
