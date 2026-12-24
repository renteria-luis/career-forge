import { FONTS, PAPERS } from '@/lib/resume/typography'
import type { DocumentSection, ResumeDocument, StandardSectionId } from '@/lib/resume/document'
import { ARRANGEMENT_LABELS } from '@/lib/resume/arrangements'
import type { Profile } from '@/lib/resume/profile'

/**
 * Turns a profile plus a document into the flat shape the template renders.
 *
 * All the decisions live here rather than in the .typ file: which sections
 * appear, in what order, what each heading says, how a date range reads. Typst
 * is a typesetting language, not a good place for business logic, and logic
 * here can be unit tested without compiling a PDF.
 *
 * The template receives this and draws it. It makes no choices.
 */

/** How a section arranges its entries. The template switches on this. */
export type SectionLayout = 'prose' | 'entries' | 'lines' | 'inline' | 'joined'

export interface RenderEntry {
  /**
   * Where this entry lives in the profile, e.g. "work.2".
   *
   * The render model drops entries that would print nothing, so a position in
   * the drawn document is not a position in the data. Rearranging on the page
   * has to move the right one, which means carrying the original index rather
   * than counting what came out.
   */
  ref?: string
  title?: string
  subtitle?: string
  /**
   * Right-aligned on the subtitle's line, under `meta`. How a job was worked
   * goes here — it belongs beside the employer, not appended to it, so that a
   * reader's eye finds the dates and the arrangement in the same column.
   */
  subtitleMeta?: string
  /** Right-aligned, usually a date range. */
  meta?: string
  /**
   * Right-aligned like `meta`, for an entry whose dates mean different things
   * and have to say which is which. Separated the way links are.
   */
  dates?: string[]
  summary?: string
  highlights?: string[]
  /** Comma-joined by the template; used by inline sections. */
  keywords?: string[]
  /**
   * Comma-joined like `keywords`, but set on the title's line after a pipe
   * rather than on a line of its own. A project's stack, when the document
   * asks for it there.
   */
  titleKeywords?: string[]
  /** Printed on one line, separated the way the contact details are. */
  links?: Link[]
}

/** What a link reads as and where it goes — the address without its scheme. */
export interface Link {
  label: string
  href: string
}

export interface RenderSection {
  /** The document section this was drawn from, e.g. "work". */
  ref: string
  title: string
  layout: SectionLayout
  /** Only set when layout is 'prose'. */
  body?: string
  entries: RenderEntry[]
}

/**
 * One contact detail. `label` is what prints; `href` is what it links to when
 * there is somewhere to go. They differ on purpose — a resume shows
 * "jamessmith.dev" and links to "https://jamessmith.dev", because the scheme
 * is noise on paper and required in the link.
 */
export interface Contact {
  label: string
  href?: string
}

export interface RenderModel {
  name: string
  headline?: string
  /** Already filtered by the document's show* options, in display order. */
  contacts: Contact[]
  sections: RenderSection[]
  page: {
    /** What Typst calls the paper, not our id. */
    paper: string
    /** The Typst family name, not our id. */
    font: string
    size: number
    margin: number
    density: number
  }
}

/**
 * Turns stored addresses into links, skipping the absent. Used wherever entries
 * are built, so a project link prints the same way a contact link does.
 */
function linksTo(...urls: (string | undefined)[]): Link[] | undefined {
  const links = urls
    .filter((url): url is string => Boolean(url))
    .map((href) => ({ label: readableUrl(href), href }))
  return links.length > 0 ? links : undefined
}

/** The dates an entry really has, skipping the absent, or nothing at all. */
function datesOf(...dates: (string | undefined)[]): string[] | undefined {
  const known = dates.filter((date): date is string => Boolean(date))
  return known.length > 0 ? known : undefined
}

/** "https://www.github.com/x" prints as "github.com/x". */
function readableUrl(url: string): string {
  return url
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/$/, '')
}

/**
 * Drops the blank entries a textarea leaves behind.
 *
 * The form keeps every line the user typed, including the empty one that Enter
 * has just made. The page must not print an empty bullet for it.
 */
function lines(values?: string[]): string[] | undefined {
  const kept = (values ?? []).filter((value) => value.trim() !== '')
  return kept.length > 0 ? kept : undefined
}

/** Joins the parts of a place onto what it belongs to, skipping the absent. */
function join(...parts: (string | undefined)[]): string | undefined {
  const kept = parts.filter((part) => part && part.trim() !== '')
  return kept.length > 0 ? kept.join(', ') : undefined
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2023-02" reads as "Feb 2023"; a year-only date stays a year. */
export function formatDate(value?: string): string | undefined {
  if (!value) return undefined
  const [year, month] = value.split('-')
  if (!month) return year
  const name = MONTHS[Number(month) - 1]
  return name ? `${name} ${year}` : year
}

/**
 * An absent end date means the role is current, per the JSON Resume
 * convention. Rendering it as "Present" is a display choice, so it happens
 * here rather than being baked into stored data.
 */
export function formatRange(start?: string, end?: string): string | undefined {
  const from = formatDate(start)
  const to = end ? formatDate(end) : from ? 'Present' : undefined
  if (from && to) return `${from} - ${to}`
  return from ?? to
}

/**
 * A certificate's dates name themselves: "Issued: Dec 2026".
 *
 * Every other date in that column is a stretch of time spent somewhere. Set as
 * a range, an issue date and an expiry would read as a three-year course.
 */
export function formatIssued(value?: string): string | undefined {
  const date = formatDate(value)
  return date && `Issued: ${date}`
}

export function formatExpiry(value?: string): string | undefined {
  const date = formatDate(value)
  return date && `Expires: ${date}`
}

/**
 * What a certificate's link reads as, in place of its address.
 *
 * Every other link prints where it goes, so it can be retyped from paper. A
 * badge lives at a random identifier nobody can retype, and printed whole it
 * takes the room the issuer and the dates need.
 */
export const VERIFY_LABEL = 'Verify'

/** What each section prints as until the document renames it. */
export const DEFAULT_TITLES: Record<StandardSectionId, string> = {
  summary: 'Professional Summary',
  work: 'Experience',
  education: 'Education',
  skills: 'Skills',
  projects: 'Projects',
  certificates: 'Certifications',
  awards: 'Awards',
  publications: 'Publications',
  languages: 'Languages',
  volunteer: 'Volunteering',
  interests: 'Interests',
  references: 'References',
}

const LAYOUTS: Record<StandardSectionId, SectionLayout> = {
  summary: 'prose',
  work: 'entries',
  education: 'entries',
  skills: 'inline',
  projects: 'entries',
  // A name, an issuer and two dates. Stacked the way a job is, each one spends
  // three lines saying what fits on one.
  certificates: 'lines',
  awards: 'entries',
  publications: 'entries',
  // A language and its level is three words. Given a line each they waste most
  // of a page; run together they cost one line for the whole section.
  languages: 'joined',
  volunteer: 'entries',
  interests: 'joined',
  references: 'entries',
}

function buildStandard(
  id: StandardSectionId,
  profile: Profile,
  options: ResumeDocument['options'],
): RenderEntry[] {
  switch (id) {
    case 'work':
      return (profile.work ?? []).map((w, i) => ({
        ref: `work.${i}`,
        title: w.position,
        // The employer and where the job was read as one fact — "Nomad
        // Analytics, Toronto, ON" — the way an address does.
        subtitle: join(w.name, w.location),
        subtitleMeta: w.arrangement ? ARRANGEMENT_LABELS[w.arrangement] : undefined,
        meta: formatRange(w.startDate, w.endDate),
        summary: w.summary,
        highlights: lines(w.highlights),
        links: linksTo(w.url),
      }))
    case 'volunteer':
      return (profile.volunteer ?? []).map((v, i) => ({
        ref: `volunteer.${i}`,
        title: v.position,
        subtitle: v.organization,
        meta: formatRange(v.startDate, v.endDate),
        summary: v.summary,
        highlights: lines(v.highlights),
        links: linksTo(v.url),
      }))
    case 'education':
      return (profile.education ?? []).map((e, i) => ({
        ref: `education.${i}`,
        title: [e.studyType, e.area].filter(Boolean).join(', ') || undefined,
        subtitle: join(e.institution, e.location),
        meta: formatRange(e.startDate, e.endDate),
        summary: e.score || undefined,
        // GPA, honours and coursework are optional and belong under the entry
        // the way a job's achievements do.
        highlights: lines(e.courses),
        links: linksTo(e.url),
      }))
    case 'projects':
      return (profile.projects ?? []).map((p, i) => ({
        ref: `projects.${i}`,
        title: p.name,
        subtitle: p.roles?.join(', ') || p.entity,
        meta: formatRange(p.startDate, p.endDate),
        summary: p.description,
        highlights: lines(p.highlights),
        ...(options.projectStack === 'beside'
          ? { titleKeywords: p.keywords }
          : { keywords: p.keywords }),
        links: linksTo(p.url, ...(p.moreUrls ?? [])),
      }))
    case 'skills':
      return (profile.skills ?? []).map((s, i) => ({
        ref: `skills.${i}`,
        title: s.name,
        keywords: s.keywords,
      }))
    case 'languages':
      return (profile.languages ?? []).map((l) => ({
        title: l.language,
        keywords: l.fluency ? [l.fluency] : undefined,
      }))
    case 'interests':
      return (profile.interests ?? []).map((i) => ({
        title: i.name,
        keywords: i.keywords,
      }))
    case 'certificates':
      return (profile.certificates ?? []).map((c, i) => ({
        ref: `certificates.${i}`,
        title: c.name,
        subtitle: c.issuer,
        dates: datesOf(formatIssued(c.date), formatExpiry(c.expiryDate)),
        links: c.url ? [{ label: VERIFY_LABEL, href: c.url }] : undefined,
      }))
    case 'awards':
      return (profile.awards ?? []).map((a, i) => ({
        ref: `awards.${i}`,
        title: a.title,
        subtitle: a.awarder,
        meta: formatDate(a.date),
        summary: a.summary,
      }))
    case 'publications':
      return (profile.publications ?? []).map((p, i) => ({
        ref: `publications.${i}`,
        title: p.name,
        subtitle: p.publisher,
        meta: formatDate(p.releaseDate),
        summary: p.summary,
        links: linksTo(p.url),
      }))
    case 'references':
      return (profile.references ?? []).map((r) => ({
        title: r.name,
        summary: r.reference,
      }))
    case 'summary':
      return []
  }
}

/**
 * True when an entry would print nothing.
 *
 * The editor opens with a blank role and a blank qualification so there is
 * somewhere to start typing. Those must not reach the page — an entry with no
 * fields still counts as an entry, which is enough to print a section heading
 * with nothing underneath it.
 */
function hasContent(entry: RenderEntry): boolean {
  return Boolean(
    entry.title ||
    entry.subtitle ||
    entry.meta ||
    entry.dates?.length ||
    entry.summary ||
    entry.highlights?.length ||
    entry.keywords?.length ||
    entry.titleKeywords?.length,
  )
}

function buildSection(
  section: DocumentSection,
  profile: Profile,
  options: ResumeDocument['options'],
): RenderSection | null {
  if (!section.visible) return null

  if (section.kind === 'custom') {
    const custom = profile.extensions?.customSections?.find((c) => c.id === section.id)
    if (!custom) return null
    // Absent entryIds means every entry; an empty array means none.
    const all = custom.entries ?? []
    const selected = section.entryIds ? all.filter((e) => section.entryIds?.includes(e.id)) : all
    const entries = selected
      .map((e) => ({
        ref: e.id,
        title: e.title,
        subtitle: e.subtitle,
        meta: formatRange(e.startDate, e.endDate),
        summary: e.summary,
        highlights: lines(e.highlights),
        links: linksTo(e.url),
      }))
      .filter(hasContent)
    if (entries.length === 0) return null
    return { ref: section.id, title: section.title ?? custom.title, layout: 'entries', entries }
  }

  const id = section.id as StandardSectionId
  const layout = LAYOUTS[id]
  if (!layout) return null
  const title = section.title ?? DEFAULT_TITLES[id]

  if (id === 'summary') {
    const body = profile.basics?.summary
    return body ? { ref: id, title, layout: 'prose', body, entries: [] } : null
  }

  const all = buildStandard(id, profile, options)
  // Standard entries have no stable ids yet, so index position is the handle
  // tailoring uses. Revisit when entries gain ids of their own.
  const entries = (
    section.entryIds ? all.filter((_, i) => section.entryIds?.includes(String(i))) : all
  ).filter(hasContent)
  if (entries.length === 0) return null
  return { ref: id, title, layout, entries }
}

function buildContacts(profile: Profile, doc: ResumeDocument): Contact[] {
  const { options } = doc
  const b = profile.basics
  const contacts: Contact[] = []

  if (options.showEmail && b?.email) {
    contacts.push({ label: b.email, href: `mailto:${b.email}` })
  }
  if (options.showPhone && b?.phone) {
    // tel: makes the number tappable when the PDF is read on a phone.
    contacts.push({ label: b.phone, href: `tel:${b.phone.replace(/[^\d+]/g, '')}` })
  }
  if (options.showLocation) {
    const place = [b?.location?.city, b?.location?.countryCode].filter(Boolean).join(', ')
    if (place) contacts.push({ label: place })
  }
  if (options.showWebsite && b?.url) {
    contacts.push({ label: readableUrl(b.url), href: b.url })
  }
  // A bare username is meaningless on paper; show the address someone can type.
  for (const profile of b?.profiles ?? []) {
    if (!profile.url) continue
    const network = profile.network?.toLowerCase() ?? ''
    const shown =
      network === 'github'
        ? options.showGithub
        : network === 'linkedin'
          ? options.showLinkedin
          : options.showWebsite
    if (shown) contacts.push({ label: readableUrl(profile.url), href: profile.url })
  }

  return contacts.filter((c) => c.label.trim() !== '')
}

export function buildRenderModel(profile: Profile, doc: ResumeDocument): RenderModel {
  return {
    name: profile.basics?.name ?? '',
    headline: doc.options.headline ?? profile.basics?.label,
    contacts: buildContacts(profile, doc),
    sections: doc.sections
      .map((s) => buildSection(s, profile, doc.options))
      .filter((s): s is RenderSection => s !== null),
    page: {
      paper: PAPERS[doc.typography.paper].typst,
      font: FONTS[doc.typography.font].family,
      size: doc.typography.size,
      margin: doc.typography.margin,
      density: doc.typography.density,
    },
  }
}
