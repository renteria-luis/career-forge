import { describe, expect, it } from 'vitest'
import type { TextLine } from '@/lib/parse/extract'
import {
  detectCutWords,
  detectGarbled,
  detectLooseAccents,
  detectSpacedLetters,
  detectStuckWords,
  detectSymbols,
} from './wording'

const page = (...texts: string[]): TextLine[] =>
  texts.map((text, index) => ({ text, x: 50, y: 700 - index * 12, size: 10, bold: false, page: 1 }))

describe('accents beside their letter', () => {
  it.each([
    ['LaTeX without a font encoding', 'Luis Renter´ıa', 'Renter´ıa'],
    ['a tilde', 'Universidad de Espa˜na', 'Espa˜na'],
    ['a mark stored after its letter', 'Ingenieri\u0301a', 'Ingenieri\u0301a'],
  ])('warns about %s', (_, text, word) => {
    expect(detectLooseAccents(page(text))?.detail).toContain(word)
  })

  it.each([
    ['an accent in its place', 'Luis Rentería, Universidad de España'],
    // Typed for an apostrophe. Wrong, and not an accent that came loose.
    ['an acute typed for an apostrophe', 'Bachelor´s degree, and it doesn´t matter'],
    ['a tilde for "about"', 'Served ~40 stores, ˜30 of them alone'],
  ])('leaves alone %s', (_, text) => {
    expect(detectLooseAccents(page(text))).toBeUndefined()
  })
})

describe('letters set apart', () => {
  const heading = (tracking: number) => ({
    page: 1,
    text: 'EXPERIENCE',
    x: 50,
    right: 150,
    y: 700,
    size: 12,
    tracking,
    repeats: 0,
    unseen: false,
    turned: false,
    furniture: false,
  })

  it('draws the line where the first reader fails, and not before', () => {
    // Measured: at 0.10 all twelve still see the word, at 0.11 four do not.
    expect(detectSpacedLetters([], [heading(0.1)])).toBeUndefined()
    expect(detectSpacedLetters([], [heading(0.11)])).toBeDefined()
  })

  it('shows the longest word it found', () => {
    expect(detectSpacedLetters(page('A N A S', 'E X P E R I E N C E'), [])?.detail).toContain(
      'E X P E R I E N C E',
    )
  })

  it.each(['Worked with R, C and C++', 'Plan A or B', 'I a m'])('leaves alone "%s"', (text) => {
    expect(detectSpacedLetters(page(text), [])).toBeUndefined()
  })
})

describe('words stuck together', () => {
  it('warns when a line lost its spaces', () => {
    expect(detectStuckWords(page('SoftwareEngineeratAcmeIncorporated'))).toBeDefined()
  })

  it('leaves an address alone, however long', () => {
    const address = 'https://www.credly.com/badges/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0/public_url'
    expect(detectStuckWords(page(address))).toBeUndefined()
  })
})

describe('words cut at the end of a line', () => {
  it('warns when a page does it all the time', () => {
    const cut = page(
      'of the implemen-',
      'tation and the docu-',
      'mentation of the develop-',
      'ment',
    )
    expect(detectCutWords(cut)?.detail).toContain('implemen-tation')
  })

  it('does not take two compound words for hyphenation', () => {
    expect(
      detectCutWords(page('as a full-', 'stack engineer with real-', 'time data')),
    ).toBeUndefined()
  })
})

describe('characters that mean nothing', () => {
  it('names what an icon stands next to', () => {
    expect(detectSymbols(page('\uf0e0 ana@example.com'))?.detail).toContain('ana@example.com')
  })

  it('finds the ones nobody can see', () => {
    expect(detectSymbols(page('Pyth\u200bon and SQL'))).toBeDefined()
  })

  it('does not warn about the bullets of Word', () => {
    // Private characters, and on half the resumes ever written.
    expect(detectSymbols(page('\uf0b7 Led a team', '\uf0a7\tFiled defects'))).toBeUndefined()
  })

  it('calls a text garbled when it is made of them', () => {
    // How a font with no character map comes out: every space is a control.
    const garbled = page('$QD\u00035XL]', '6RIWZDUH\u0003(QJLQHHU\u0003_\u0003)HE')
    expect(detectGarbled(garbled)).toMatchObject({ status: 'fail' })
    expect(
      detectGarbled(page('\uf0e0 ana@example.com and a line of ordinary text')),
    ).toBeUndefined()
  })
})
