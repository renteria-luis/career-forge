import { describe, expect, it } from 'vitest'
import type { TextLine } from '@/lib/parse/extract'
import { detectFiller, detectHiddenAddress, detectShortTitles } from './contents'

const page = (...texts: string[]): TextLine[] =>
  texts.map((text, index) => ({ text, x: 50, y: 700 - index * 12, size: 10, bold: false, page: 1 }))

describe('text left over from a template', () => {
  it.each([
    'Lorem ipsum dolor sit amet',
    '[Company Name], Toronto',
    'Job Title',
    'your.name@email.com',
    '(123) 456-7890',
    'Sept. 20XX - Present',
  ])('notices "%s"', (text) => {
    expect(detectFiller({}, page(text))).toBeDefined()
  })

  it.each(['Your Name Here', 'First Last', 'John Doe'])('notices the name "%s"', (name) => {
    expect(detectFiller({ basics: { name } }, [])).toBeDefined()
  })

  it.each([
    'ana@example.com | +1 987-654-3210',
    'Improved the job title taxonomy of a search engine',
    'Company of the year [2023]',
    'Named employee of the month',
    'ana.email@example.com',
  ])('leaves alone "%s"', (text) => {
    expect(detectFiller({ basics: { name: 'Ana Ruiz' } }, page(text))).toBeUndefined()
  })

  it('lets somebody be called John Smith', () => {
    expect(detectFiller({ basics: { name: 'John Smith' } }, [])).toBeUndefined()
  })
})

describe('job titles cut short', () => {
  const titled = (position: string) => detectShortTitles({ work: [{ position }] })

  it.each(['Sr. Account Exec', 'Sr Software Engineer', 'Asst. Manager', 'Software Eng.'])(
    'notices "%s"',
    (position) => expect(titled(position)).toBeDefined(),
  )

  it.each(['Senior Software Engineer', 'VP of Engineering', 'QA Lead', 'Executive Assistant'])(
    'leaves alone "%s"',
    (position) => expect(titled(position)).toBeUndefined(),
  )
})

describe('addresses that are only inside a link', () => {
  const hidden = (link: string, ...texts: string[]) => detectHiddenAddress([link], page(...texts))

  it.each([
    ['an email', 'mailto:ana@example.com', 'Email me'],
    ['a phone number', 'tel:+15485550100', 'Call me'],
    ['a LinkedIn page', 'https://www.linkedin.com/in/anaruiz/', 'LinkedIn'],
    ['a GitHub page', 'https://github.com/anaruiz', 'GitHub: anaruiz'],
  ])('notices %s', (_, link, text) => {
    expect(hidden(link, text)).toBeDefined()
  })

  it.each([
    ['an email that is written out', 'mailto:Ana@example.com?subject=Hi', 'ana@example.com'],
    ['a phone number written another way', 'tel:+15485550100', '(548) 555-0100'],
    ['a page written without its www', 'https://www.linkedin.com/in/ana/', 'linkedin.com/in/ana'],
    // What it opens is one more thing to look at, not a way to reach anybody.
    ['a badge', 'https://www.credly.com/badges/123', 'Verify'],
    ['a repository', 'https://github.com/anaruiz/tiny-rerank', 'tiny-rerank'],
  ])('leaves alone %s', (_, link, text) => {
    expect(hidden(link, text)).toBeUndefined()
  })
})
