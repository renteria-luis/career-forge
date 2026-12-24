/**
 * Puts back together the words of a line that the PDF holds apart.
 *
 * The template keeps "pre-release" or "GitHub Actions" from breaking at the end
 * of a line by setting each as a piece of its own, and every line with one in it
 * is drawn as several. A click finds its field by the text it lands on, and the
 * "and" between two of those pieces is in half the fields there are.
 */

/** A run of text and where it was drawn, in canvas pixels. */
export interface TextBox {
  str: string
  left: number
  top: number
  right: number
  bottom: number
}

/** A run as the PDF has it. The font is an id, and only good for comparing. */
export interface TextPiece extends TextBox {
  font: string
}

/** What a gap is, as a share of the type size: none at all, or up to a word space. */
const TOUCHING = 0.1
const WORD_SPACE = 0.4

/**
 * Joins the pieces that read on from one another, in the order they were drawn.
 *
 * What was set apart on purpose stays apart, because that is where one field
 * ends and the next begins: a pipe stands between two of them, a label changes
 * weight, and a bullet sits further from its text than a word from the next.
 */
export function joinPhrases(pieces: TextPiece[]): TextBox[] {
  const phrases: TextPiece[] = []
  for (const piece of pieces) {
    const last = phrases.at(-1)
    if (!last || !readsOn(last, piece)) {
      phrases.push({ ...piece })
      continue
    }
    const touching = piece.left - last.right < TOUCHING * heightOf(piece)
    last.str += touching ? piece.str : ` ${piece.str}`
    last.right = piece.right
    last.top = Math.min(last.top, piece.top)
  }
  return phrases
}

function readsOn(last: TextPiece, next: TextPiece): boolean {
  const gap = (next.left - last.right) / heightOf(next)
  return (
    last.font === next.font &&
    Math.abs(last.bottom - next.bottom) < TOUCHING * heightOf(next) &&
    gap > -TOUCHING &&
    gap < WORD_SPACE &&
    last.str !== '|' &&
    next.str !== '|'
  )
}

function heightOf(box: TextBox): number {
  return box.bottom - box.top
}
