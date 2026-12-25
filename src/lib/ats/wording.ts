import { COLUMN_BREAK, type TextLine } from '@/lib/parse/extract'
import { count, quote, weigh, type Check } from './check'
import type { Piece } from './inspect'

/**
 * Whether the words that come out of the file are the words on the page.
 *
 * A search for "Kubernetes" compares characters. Everything here is a way for a
 * word to look right on paper and be made of other characters underneath.
 */

/**
 * Characters that stand for nothing: private ones that only an icon font gives
 * a shape, controls, and marks nobody can see.
 */
const NONSENSE = /[\p{Co}\p{Cc}\ufffd\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/gu

/**
 * The bullets Word takes from Symbol and Wingdings. They are private characters
 * too, and they are on half the resumes ever written, so every system expects
 * them. Warning about them would be warning about bullets.
 */
const WORD_BULLET = /^[\uf0b7\uf0a7\uf0d8\uf0fc\uf076\uf0a8]\s*/

/** Past this share of its characters, a text is not one with icons in it. */
const GARBLED_SHARE = 0.05

function nonsenseIn(text: string): string[] {
  return text.replaceAll(COLUMN_BREAK, '').replace(WORD_BULLET, '').match(NONSENSE) ?? []
}

/** Fonts that never say which letter each shape is, so the text is only shapes. */
export function detectGarbled(lines: TextLine[]): Check | undefined {
  const all = lines.reduce((sum, line) => sum + line.text.replace(/\s/g, '').length, 0)
  const nonsense = lines.reduce((sum, line) => sum + nonsenseIn(line.text).length, 0)
  if (nonsense <= all * GARBLED_SHARE) return undefined
  const worst = [...lines].sort((a, b) => nonsenseIn(b.text).length - nonsenseIn(a.text).length)[0]
  return {
    id: 'garbled',
    status: 'fail',
    title: 'The letters come out as other letters',
    detail: `It looks right on the page, and copied out of the file it reads like ${quote(worst.text.replace(NONSENSE, '\ufffd'))}.`,
    advice:
      'The fonts inside do not say which letter each shape is, so a system stores nonsense. Export the PDF again from the original document. If it still happens, change the font.',
  }
}

export function detectSymbols(lines: TextLine[]): Check | undefined {
  const touched = lines.filter((line) => nonsenseIn(line.text).length > 0)
  if (touched.length === 0) return undefined
  const beside = touched
    .map((line) => line.text.replace(NONSENSE, ' ').trim())
    .find((text) => weigh(text) > 0)
  return {
    id: 'symbols',
    status: 'warn',
    title: 'Some symbols mean nothing outside this file',
    detail: `${count(touched.length, 'line')} ${touched.length === 1 ? 'has' : 'have'} a character no other program can name${beside ? `, as next to ${quote(beside)}` : ''}.`,
    advice:
      'Icons are the usual cause: a system stores an empty box beside your phone or email, or inside a word. Take them out, or write "Phone:" and "Email:" instead.',
  }
}

/**
 * The most letter spacing that is safe, as a share of the type size.
 *
 * Measured with headings from 0.05 to 0.5: at 0.10 all twelve readers still see
 * the word, at 0.11 four of them see loose letters, and at 0.15 ten do.
 */
const SAFE_TRACKING = 0.105

/** Four or more letters with a space after each, like "S K I L L S". */
const SPELLED_OUT = /(?<![\p{L}\p{N}])(?:\p{L} ){3,}\p{L}(?![\p{L}\p{N}])/u

export function detectSpacedLetters(lines: TextLine[], pieces: Piece[]): Check | undefined {
  const tracked = pieces.find((piece) => piece.tracking > SAFE_TRACKING && weigh(piece.text) >= 4)
  const [typed] = [...pieces, ...lines]
    .flatMap(({ text }) => SPELLED_OUT.exec(text)?.[0] ?? [])
    .sort((a, b) => b.length - a.length)
  if (!tracked && !typed) return undefined
  return {
    id: 'spaced',
    status: 'warn',
    title: 'Letters are spaced apart',
    detail: tracked
      ? `${quote(tracked.text)} can come out as ${quote([...tracked.text.replace(/\s/g, '')].join(' '))}.`
      : `${quote(typed)} comes out as single letters.`,
    advice:
      'A system looking for that word does not find it, and a heading like that opens no section. Write it as one word, with normal letter spacing.',
  }
}

/** Longer than any word a resume needs. A web address is not all letters. */
const STUCK_TOGETHER = /\p{L}{30,}/u

export function detectStuckWords(lines: TextLine[]): Check | undefined {
  const stuck = lines.map((line) => STUCK_TOGETHER.exec(line.text)?.[0]).find(Boolean)
  if (!stuck) return undefined
  return {
    id: 'stuck',
    status: 'warn',
    title: 'Words are stuck together',
    detail: `${quote(stuck)} comes out as one word.`,
    advice:
      'The spaces are there to the eye and not in the file. Set word and letter spacing back to normal, or try another font.',
  }
}

/** Fewer than this a page is words like "full-stack" that happened to meet the margin. */
const FEWEST_CUTS = 3

export function detectCutWords(lines: TextLine[]): Check | undefined {
  const cut = lines.flatMap((line, index) => {
    const next = lines[index + 1]
    const start = /\p{L}{2,}-$/u.exec(line.text)?.[0]
    const end = next?.page === line.page ? /^\p{Ll}+/u.exec(next.text)?.[0] : undefined
    return start && end ? [start + end] : []
  })
  const pages = new Set(lines.map((line) => line.page)).size
  if (cut.length === 0 || cut.length < FEWEST_CUTS * pages) return undefined
  return {
    id: 'cut',
    status: 'warn',
    title: 'Words are cut at the end of a line',
    detail: `${cut.length} of them, like ${quote(cut[0])}.`,
    advice:
      'Some systems keep the hyphen and others join the halves, so a search for the word can miss it. Turn off automatic hyphenation, and keep words like "full-stack" on one line.',
  }
}

/** Two letters drawn as one character of its own, like the "fi" of some fonts. */
const JOINED = /[\p{L}\p{M}]*[\ufb00-\ufb06][\p{L}\p{M}\ufb00-\ufb06]*/u

export function detectJoinedLetters(pieces: Piece[]): Check | undefined {
  const words = pieces.flatMap((piece) => JOINED.exec(piece.text)?.[0] ?? [])
  if (words.length === 0) return undefined
  const joined = /[\ufb00-\ufb06]/.exec(words[0])![0]
  return {
    id: 'joined',
    status: 'warn',
    title: 'Some letters are joined into one character',
    detail: `In ${quote(words[0].normalize('NFKC'))}, "${joined.normalize('NFKC')}" is a single character and not ${[...joined.normalize('NFKC')].length} letters.`,
    advice:
      'A search for that word can miss it. Turn off ligatures in the font settings, or use another font.',
  }
}

/**
 * An accent that stands beside its letter instead of on it: "Renter´ıa".
 *
 * Each mark goes with the letters it can sit on. An acute typed for an
 * apostrophe, as in "Bachelor´s", is a different thing.
 */
const LOOSE_ACCENT =
  /\p{L}*(?:´[aeiouyıAEIOUY]|[¨ˆ][aeiouıAEIOU]|[˜][anoANO]|¸[cCsS]|˚[aAuU]|[a-zA-Z][\u0300-\u036f])\p{L}*/u

export function detectLooseAccents(lines: TextLine[]): Check | undefined {
  const word = lines.map((line) => LOOSE_ACCENT.exec(line.text)?.[0]).find(Boolean)
  if (!word) return undefined
  return {
    id: 'accents',
    status: 'warn',
    title: 'Accents come apart from their letters',
    detail: `The page shows the word as it should be, and the file says ${quote(word)}.`,
    advice:
      'Your own name can become impossible to find this way. Export with another font. In LaTeX, load the T1 font encoding.',
  }
}
