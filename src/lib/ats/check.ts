/** One finding about a resume, in words its owner can act on. */

export type CheckStatus = 'pass' | 'warn' | 'fail'

export interface Check {
  id: string
  status: CheckStatus
  title: string
  /** What was found, in the reader's terms. */
  detail: string
  /** What to do about it. Absent when there is nothing to do. */
  advice?: string
}

/** The checks that found something. */
export function present(...checks: (Check | undefined)[]): Check[] {
  return checks.filter((check): check is Check => check !== undefined)
}

/**
 * Every problem found, or the one line that says there was none.
 *
 * Checks that look at the same thing share that line. Twenty rows of "fine"
 * would bury the one that is not.
 */
export function settle(
  problems: (Check | undefined)[],
  fine: Pick<Check, 'id' | 'title' | 'detail'>,
): Check[] {
  const found = present(...problems)
  return found.length > 0 ? found : [{ ...fine, status: 'pass' }]
}

const LONGEST_QUOTE = 60

/** A piece of the resume, short enough to be recognised at a glance. */
export function quote(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return `"${flat.length > LONGEST_QUOTE ? `${flat.slice(0, LONGEST_QUOTE).trimEnd()}...` : flat}"`
}

export function count(amount: number, one: string, many = `${one}s`): string {
  return `${amount} ${amount === 1 ? one : many}`
}

/** How many letters and digits a text has. Marks and spaces carry nothing. */
export function weigh(text: string): number {
  return text.match(/[\p{L}\p{N}]/gu)?.length ?? 0
}
