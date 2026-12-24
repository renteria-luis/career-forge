import { describe, expect, it } from 'vitest'
import { sampleDocument } from '@/lib/resume/fixtures'
import type { Profile } from '@/lib/resume/profile'
import { compileResume } from '@/lib/typst/compile'
import { extractLines, type TextLine } from './extract'
import { parseResume } from './parse'

type Certificate = NonNullable<Profile['certificates']>[number]

const BADGE = 'https://www.credly.com/badges/a1b2c3d4-e5f6-7890-abcd-ef1234567890/public_url'

/** Long enough to wrap, or the parser cannot tell which size is body text. */
const SUMMARY = 'Builds the pipelines a retailer buys its stock from. '.repeat(10)

/** Profile → PDF → profile, for the certificates alone. */
async function roundTrip(...certificates: Certificate[]) {
  const { pdf } = compileResume(
    { basics: { name: 'Ana Ruiz', summary: SUMMARY }, certificates },
    {
      ...sampleDocument,
      sections: [
        { kind: 'standard', id: 'summary', visible: true },
        { kind: 'standard', id: 'certificates', visible: true },
      ],
    },
  )
  return parseResume(await extractLines(pdf)).profile.certificates
}

describe('importing the certificates this app printed', () => {
  it('gives back every field, the address behind the word included', async () => {
    // "Verify" is the one link whose address is not in the text. Read as text
    // alone, the badge was gone and the word was left on the issuer's name.
    const certificate = {
      name: 'AWS Certified Cloud Practitioner',
      issuer: 'Amazon Web Services',
      date: '2026-12',
      expiryDate: '2029-12',
      url: BADGE,
    }
    expect(await roundTrip(certificate)).toEqual([certificate])
  })

  it('keeps a hyphen that belongs to the name', async () => {
    // Most of what AWS certifies is named like this, and the page sets the
    // issuer apart with the same hyphen.
    const certificate = {
      name: 'AWS Certified Solutions Architect - Associate',
      issuer: 'Amazon Web Services',
      date: '2026-12',
      url: BADGE,
    }
    expect(await roundTrip(certificate)).toEqual([certificate])
  })

  it('keeps together a certificate too long for its line', async () => {
    const long = {
      name: 'Google Cloud Certified Professional Machine Learning Engineer and Data Engineer',
      issuer: 'Google Cloud Training',
      date: '2026-12',
      expiryDate: '2028-12',
      url: BADGE,
    }
    const next = { name: 'CKA', issuer: 'CNCF', date: '2025-01' }
    expect(await roundTrip(long, next)).toEqual([long, next])
  })

  it.each<[string, Certificate]>([
    ['no link', { name: 'CKA', issuer: 'CNCF', date: '2025-01', expiryDate: '2027-01' }],
    ['no issuer', { name: 'CKA', date: '2025-01', url: BADGE }],
    ['no dates', { name: 'CKA', issuer: 'CNCF', url: BADGE }],
    ['an expiry and no issue date', { name: 'CKA', issuer: 'CNCF', expiryDate: '2027-01' }],
    ['nothing but a name', { name: 'CKA' }],
  ])('gives back a certificate with %s', async (_, certificate) => {
    expect(await roundTrip(certificate)).toEqual([certificate])
  })
})

/** A heading, the lines under it, and enough body text to know its size. */
function certificatesFrom(...body: Partial<TextLine>[]) {
  const line = (values: Partial<TextLine>, index: number): TextLine => ({
    text: '',
    x: 40,
    y: 740 - index * 16,
    size: 10,
    bold: false,
    page: 1,
    ...values,
  })
  const lines = [
    { text: 'Ana Ruiz', size: 16, bold: true },
    { text: 'SUMMARY', size: 11, bold: true },
    { text: 'Written as an ordinary sentence.' },
    { text: 'CERTIFICATIONS', size: 11, bold: true },
    ...body,
  ].map(line)
  return parseResume({ pages: 1, lines, imageOnly: false, width: 612 }).profile.certificates
}

describe('certificates printed when the dates were set at the right', () => {
  // Resumes made that way are still out there to be imported.
  const title = 'AWS Certified Cloud Practitioner'
  const name = { bold: true, boldOpening: title, link: BADGE }
  const certificate = {
    name: title,
    issuer: 'Amazon Web Services',
    date: '2026-12',
    expiryDate: '2029-12',
    url: BADGE,
  }

  it('reads them beside the name', () => {
    const text = `${title} - Amazon Web Services | Verify\tIssued: Dec 2026 | Expires: Dec 2029`
    expect(certificatesFrom({ ...name, text })).toEqual([certificate])
  })

  it('reads them on a line of their own', () => {
    expect(
      certificatesFrom(
        { ...name, text: `${title} - Amazon Web Services | Verify` },
        { text: 'Issued: Dec 2026 | Expires: Dec 2029', x: 420 },
      ),
    ).toEqual([certificate])
  })

  it('does not take a name with bold dates at the margin for one that goes on', () => {
    // It ends at the right margin, the way a title does when it runs out of
    // room, and the next certificate was read as the rest of it.
    const text = 'CKA\tIssued: Dec 2026'
    expect(
      certificatesFrom(
        { text, boldOpening: text, bold: true, right: 572 },
        { text: 'CISSP', boldOpening: 'CISSP', bold: true, right: 70 },
      )?.map(({ name }) => name),
    ).toEqual(['CKA', 'CISSP'])
  })
})

describe('certificates written by somebody else', () => {
  it('keeps short names apart when nothing but a new line does', () => {
    // The longest line on this page is one of them. Taken for the width of the
    // page, it was a line that had run out of room.
    const names = ['Preparing for the Cloud Practitioner Exam', 'Google Data Analytics', 'Scrum']
    expect(
      certificatesFrom(
        ...names.map((text) => ({
          text,
          boldOpening: text,
          bold: true,
          right: 40 + text.length * 5,
        })),
      )?.map(({ name }) => name),
    ).toEqual(names)
  })

  it('reads the issuer and the address off a second line', () => {
    expect(
      certificatesFrom(
        { text: 'AWS Certified Cloud Practitioner\tDec 2026', bold: true },
        { text: 'Amazon Web Services' },
        { text: 'credly.com/badges/a1b2' },
      ),
    ).toEqual([
      {
        name: 'AWS Certified Cloud Practitioner',
        issuer: 'Amazon Web Services',
        date: '2026-12',
        url: 'https://credly.com/badges/a1b2',
      },
    ])
  })

  it('takes the address from a name that is itself the link', () => {
    expect(
      certificatesFrom({
        text: 'Google Data Analytics - Coursera\tJan 2025',
        bold: true,
        link: 'https://coursera.org/verify/ABC123',
      }),
    ).toEqual([
      {
        name: 'Google Data Analytics',
        issuer: 'Coursera',
        date: '2025-01',
        url: 'https://coursera.org/verify/ABC123',
      },
    ])
  })

  it('does not take the end of a course for an expiry', () => {
    // An unlabelled range is as likely to be the months it was studied. Filed
    // as an expiry, the page would announce a certificate that had lapsed.
    const [certificate] = certificatesFrom({
      text: 'Google Data Analytics - Coursera\tJan 2025 - Jun 2025',
      bold: true,
    })!
    expect(certificate).toMatchObject({ name: 'Google Data Analytics', date: '2025-01' })
    expect(certificate.expiryDate).toBeUndefined()
  })
})
