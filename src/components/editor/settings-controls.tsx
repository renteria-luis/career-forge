'use client'

import { useState } from 'react'
import type { DocumentSection, ResumeDocument, StandardSectionId } from '@/lib/resume/document'
import { DEFAULT_TITLES } from '@/lib/typst/model'
import { FormSection } from './entry-card'
import { Button, Segmented } from './fields'

/**
 * Choices about how the document reads, set once and rarely revisited.
 *
 * Kept apart from Layout, which is worked with on every application — which
 * sections, in what order, at what size. These are closer to house style: once
 * a heading says "Relevant Projects", it stays that way.
 */
export function SettingsControls({
  document,
  onChange,
}: {
  document: ResumeDocument
  onChange: (next: ResumeDocument) => void
}) {
  const visible = document.sections.filter((section) => section.visible)

  const rename = (id: string, title: string | undefined) =>
    onChange({
      ...document,
      sections: document.sections.map((section) =>
        section.id === id ? { ...section, title } : section,
      ),
    })

  return (
    <div className="flex flex-col">
      <FormSection title="Project stack">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-muted text-small">
            Beside the name saves a line on every project: Ledger | <em>Python, SQL</em>
          </p>
          <Segmented
            label="Where a project's stack prints"
            value={document.options.projectStack}
            options={[
              { value: 'below', label: 'Under the name' },
              { value: 'beside', label: 'Beside the name' },
            ]}
            onChange={(projectStack) =>
              onChange({ ...document, options: { ...document.options, projectStack } })
            }
          />
        </div>
      </FormSection>

      <FormSection title="Section headings" unit="section" count={visible.length}>
        <p className="text-muted text-small">
          What each heading says on the page. Clear one to go back to the default.
        </p>
        <ul className="flex flex-col">
          {visible.map((section) => (
            <HeadingRow
              key={section.id}
              section={section}
              onRename={(title) => rename(section.id, title)}
            />
          ))}
        </ul>
      </FormSection>
    </div>
  )
}

/** What a section prints as when nobody has renamed it. */
function defaultTitle(section: DocumentSection): string {
  return DEFAULT_TITLES[section.id as StandardSectionId] ?? section.id
}

function HeadingRow({
  section,
  onRename,
}: {
  section: DocumentSection
  /** Undefined puts the default back. */
  onRename: (title: string | undefined) => void
}) {
  const fallback = defaultTitle(section)
  const shown = section.title ?? fallback
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(shown)

  const start = () => {
    setDraft(shown)
    setEditing(true)
  }

  // An empty heading, or one typed back to the default, is no override at all.
  // Storing the default as an override would stop it following a change to it.
  const commit = () => {
    const title = draft.trim()
    onRename(title === '' || title === fallback ? undefined : title)
    setEditing(false)
  }

  return (
    <li className="border-hairline flex min-h-11 items-center gap-2 border-b py-1.5 last:border-b-0">
      {editing ? (
        <input
          aria-label={`Heading for ${fallback}`}
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit()
            if (event.key === 'Escape') setEditing(false)
          }}
          className="border-hairline bg-field text-body text-strong rounded-edge focus:border-accent min-w-0 flex-1 border px-3 py-1.5 focus:outline-none"
        />
      ) : (
        <span className="text-strong text-small min-w-0 flex-1 font-semibold tracking-wide uppercase">
          {shown}
        </span>
      )}
      {!editing && (
        <Button variant="quiet" aria-label={`Rename ${shown}`} onClick={start} className="px-2">
          ✎
        </Button>
      )}
    </li>
  )
}
