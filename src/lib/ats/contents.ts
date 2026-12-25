import { COLUMN_BREAK, type TextLine } from '@/lib/parse/extract'
import type { ParseReport } from '@/lib/parse/parse'
import type { Profile } from '@/lib/resume/profile'
import { quote, type Check } from './check'

/** Whether the fields a system files a resume by are there and make sense. */

export function contactCheck(profile: Profile): Check {
  const basics = profile.basics
  const missing = [
    !basics?.name && 'your name',
    !basics?.email && 'an email address',
    !basics?.phone && 'a phone number',
  ].filter((value): value is string => typeof value === 'string')

  if (missing.length === 0) {
    return {
      id: 'contact',
      status: 'pass',
      title: 'Contact details found',
      detail: `Name, email and phone all came out: ${basics?.name}.`,
    }
  }
  return {
    id: 'contact',
    status: missing.length >= 2 ? 'fail' : 'warn',
    title: 'Missing contact details',
    detail: `Could not find ${missing.join(' or ')}.`,
    advice:
      'A record with no way to contact you is a record nobody acts on. Put these in the body of the first page as plain text, not in a header, an image or a text box.',
  }
}

/** The page of a person, not of one of their repositories. */
const PROFILE_PAGE =
  /^https?:\/\/(?:www\.)?((?:[a-z]{2}\.)?linkedin\.com\/in\/[^/?#]+|github\.com\/[^/?#]+)\/?(?:[?#].*)?$/i

/**
 * Ways to reach someone that are behind a word and not on the page.
 *
 * "LinkedIn" set as a link reads as the word LinkedIn. Not one of twelve readers
 * hands back where it goes.
 */
export function detectHiddenAddress(links: string[], lines: TextLine[]): Check | undefined {
  const page = lines
    .map((line) => line.text)
    .join('')
    .replace(/\s/g, '')
    .toLowerCase()
  const digits = page.replace(/\D/g, '')

  const unsaid = links.flatMap((link) => {
    const email = /^mailto:([^?]+)/i.exec(link)?.[1]
    if (email) return page.includes(email.toLowerCase()) ? [] : [email]

    // Written with or without its country code, a number ends the same.
    const phone = /^tel:(.*\d.*)/i.exec(link)?.[1]
    if (phone) return digits.includes(phone.replace(/\D/g, '').slice(-7)) ? [] : [phone]

    const address = PROFILE_PAGE.exec(link)?.[1]
    return address && !page.includes(address.toLowerCase()) ? [address] : []
  })
  if (unsaid.length === 0) return undefined
  return {
    id: 'links',
    status: 'warn',
    title: 'An address is only inside a link',
    detail: `The page opens ${quote(unsaid[0])} and never says it.`,
    advice:
      'Systems keep the word you can click and drop where it goes. Write the address out as text. It can still be a link.',
  }
}

export function sectionCheck(parse: ParseReport): Check {
  const unmapped = parse.sections.filter((section) => section.mappedTo === null)
  const mapped = parse.sections.filter((section) => section.mappedTo !== null)

  if (parse.sections.length === 0) {
    return {
      id: 'sections',
      status: 'fail',
      title: 'No sections recognised',
      detail: 'Nothing on the page reads as a section heading.',
      advice:
        'Use plain headings a machine already knows: Summary, Experience, Education, Skills, Projects.',
    }
  }
  if (unmapped.length === 0) {
    return {
      id: 'sections',
      status: 'pass',
      title: 'Every heading recognised',
      detail: `${mapped.length} sections found: ${mapped.map((section) => section.mappedTo).join(', ')}.`,
    }
  }
  return {
    id: 'sections',
    status: 'warn',
    title: 'Some headings were not recognised',
    detail: `Filed nothing under: ${unmapped.map(({ heading }) => `"${heading.split(COLUMN_BREAK).join(' ')}"`).join(', ')}.`,
    advice:
      'A heading a system does not know becomes text with no section attached. Rename it to something standard, or accept that its content lands loose.',
  }
}

export function dateCheck(profile: Profile): Check {
  const roles = profile.work ?? []
  if (roles.length === 0) {
    return {
      id: 'dates',
      status: 'warn',
      title: 'No work history found',
      detail: 'No entries were read under an experience heading.',
      advice: 'Check the reading order below to see where your roles ended up.',
    }
  }
  const undated = roles.filter((role) => !role.startDate)
  if (undated.length === 0) {
    return {
      id: 'dates',
      status: 'pass',
      title: 'Dates read cleanly',
      detail: `All ${roles.length} ${roles.length === 1 ? 'role has' : 'roles have'} a start date.`,
    }
  }
  return {
    id: 'dates',
    status: 'warn',
    title: 'Some dates could not be read',
    detail: `${undated.length} of ${roles.length} roles came out with no start date.`,
    advice:
      'Systems sort and filter by date, so a role without one may be treated as having no duration. Write them as "Mar 2023 - Jan 2025".',
  }
}

/** Ways of cutting a job title short. "VP" and "QA" are how people say those. */
const CUT_SHORT =
  /\b(?:Sr|Jr|Mgr|Exec|Asst|Assoc|Engr|Coord|Supv|Acct)\b\.?|\b(?:Eng|Dev|Dir|Spec|Tech|Admin)\./i

/** Greenhouse gives this very example: "Sr. Account Exec" is not read as a title. */
export function detectShortTitles(profile: Profile): Check | undefined {
  const title = (profile.work ?? [])
    .map((role) => role.position ?? '')
    .find((position) => CUT_SHORT.test(position))
  if (!title) return undefined
  return {
    id: 'titles',
    status: 'warn',
    title: 'A job title is cut short',
    detail: `${quote(title)} is not how a system knows that job.`,
    advice: 'Write it in full, as in "Senior Account Executive" and not "Sr. Account Exec".',
  }
}

const FILLER_NAME =
  /^(?:your name.*|(?:first|given)\s?(?:name)?,? (?:last|sur|family)\s?(?:name)?|full name|name surname|j(?:ohn|ane) doe|nombre (?:y )?apellidos?)$/i

const FILLER_TEXT = [
  /\blorem ipsum\b/i,
  /\[[^\]]*\b(?:name|title|company|employer|date|month|year|city|state|phone|email|school|degree)\b[^\]]*\]/i,
  /^(?:job|position|project) title(?: \d+)?$/i,
  /^(?:company|employer|school|university|institution)(?: name| \d+)(?: \d+)?$/i,
  /\b(?:19|20)XX\b/i,
  /(?<![\w.+-])(?:your[._-]?(?:name|e?mail)|first[._-]?(?:name)?[._-]?last(?:[._-]?name)?|email|name)@[\w.-]+/i,
  /(?<!\d)(?:\(?123\)?[ .-]?456[ .-]?7890|\(?000\)?[ .-]?\d{2,3}[ .-]?0000|\(?555\)?[ .-]?555[ .-]?5555)(?!\d)/,
]

/** What a template came with and nobody replaced. */
export function detectFiller(profile: Profile, lines: TextLine[]): Check | undefined {
  const name = profile.basics?.name
  const left =
    name && FILLER_NAME.test(name)
      ? name
      : lines
          .flatMap((line) => line.parts?.map((part) => part.text) ?? [line.text])
          .map((text) => FILLER_TEXT.map((pattern) => pattern.exec(text.trim())?.[0]).find(Boolean))
          .find(Boolean)
  if (!left) return undefined
  return {
    id: 'filler',
    status: 'warn',
    title: 'Text from the template is still there',
    detail: `${quote(left)} reads as an example, not as you.`,
    advice:
      'Some systems skip a value like that and leave the field empty. Replace it or delete it.',
  }
}
