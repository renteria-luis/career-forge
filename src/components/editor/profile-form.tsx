'use client'

import { Fragment, memo, type ReactNode } from 'react'
import {
  Controller,
  useFieldArray,
  useFormState,
  useWatch,
  type FieldPath,
  type UseFormReturn,
} from 'react-hook-form'
import type { ModelChoice } from '@/lib/ai/fields'
import { formBlockTitle, formBlocks, type FormBlockId } from '@/lib/editor/form-blocks'
import type { DocumentSection } from '@/lib/resume/document'
import type { Profile } from '@/lib/resume/profile'
import { DraftWithAi } from './draft-with-ai'
import { EntryCard, FormSection } from './entry-card'
import { Button, Field, Select, TextArea } from './fields'
import { toHandle, toUrl } from '@/lib/editor/profile-links'
import { ARRANGEMENTS, ARRANGEMENT_LABELS } from '@/lib/resume/arrangements'
import { KeywordInput } from './keyword-input'
import { OptionalField } from './optional-field'

/**
 * The form the user actually edits. Bound to the profile schema, which is also
 * what the compiler and the importer use — one definition of what a resume is.
 *
 * Only the sections the document contains are shown. Adding Languages under
 * Layout is what makes a Languages form appear here, so the form never asks for
 * something the document has no room for, and adding a section is never a dead
 * end with nowhere to type.
 */

type Form = UseFormReturn<Profile>

/**
 * Bullets are edited as one per line in a textarea rather than as nested field
 * arrays. Typing, reordering and deleting bullets is what people spend their
 * time doing here, and a plain textarea does all three faster than any set of
 * controls we could build around individual inputs.
 */
function LineList({
  form,
  name,
  label,
  placeholder,
}: {
  form: Form
  name:
    `work.${number}.highlights` | `projects.${number}.highlights` | `education.${number}.courses`
  label: string
  /** Two lines, because showing two is how "one per line" gets said. */
  placeholder?: string
}) {
  return (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <TextArea
          label={label}
          placeholder={placeholder}
          rows={4}
          name={field.name}
          ref={field.ref}
          value={(field.value ?? []).join('\n')}
          onChange={(event) =>
            // Blank lines are kept: dropping them here removed the newline the
            // moment Enter created it, so a new bullet could never be started.
            // They are dropped when the document is built instead.
            field.onChange(
              event.target.value.split('\n').map((line) => line.replace(/^[-•*]\s*/, '')),
            )
          }
        />
      )}
    />
  )
}

/**
 * Watches one field, so typing in it does not re-render the rest of the form.
 *
 * `form.watch(name)` called during render subscribes the whole component to
 * every field in the form: one keystroke anywhere re-rendered every entry,
 * every chip and every bullet list in the document. `useWatch` subscribes to
 * the named fields alone — but it is a hook, so each watched value has to live
 * in a component of its own. That is all these two are.
 */
function EntryTitle({
  form,
  name,
  fallback,
}: {
  form: Form
  name: FieldPath<Profile>
  fallback: string
}) {
  const value = useWatch({ control: form.control, name })
  return <>{typeof value === 'string' && value.trim() !== '' ? value : fallback}</>
}

/** An OptionalField already open when the fields behind it hold something. */
function WhenSet({
  form,
  names,
  label,
  children,
}: {
  form: Form
  names: FieldPath<Profile>[]
  label: string
  children: ReactNode
}) {
  const values = useWatch({ control: form.control, name: names }) as unknown[]
  const filled = values.some((value) => (Array.isArray(value) ? value.length > 0 : Boolean(value)))
  return (
    <OptionalField label={label} hasValue={filled}>
      {children}
    </OptionalField>
  )
}

/** Keywords as removable chips. See KeywordInput for why not one text field. */
function KeywordField({
  form,
  name,
  label,
  placeholder,
}: {
  form: Form
  name: `projects.${number}.keywords` | `skills.${number}.keywords`
  label: string
  placeholder?: string
}) {
  return (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <KeywordInput
          label={label}
          placeholder={placeholder}
          name={field.name}
          inputRef={field.ref}
          values={field.value ?? []}
          onChange={field.onChange}
        />
      )}
    />
  )
}

/**
 * A project's links past the first — a live demo beside the repository.
 *
 * One controller over the whole list rather than an input registered at each
 * position: removing a link from the middle has to move the ones after it up,
 * and an uncontrolled input keeps whatever text it was last holding.
 *
 * Each input still carries the path of its own link as its name, so a click on
 * that link in the preview finds it.
 */
function MoreLinks({ form, index }: { form: Form; index: number }) {
  const name = `projects.${index}.moreUrls` as const
  // Read off the form state, where the error for each link sits at its index;
  // the controller's own `fieldState` types an array's error as a single one.
  const { errors } = useFormState({ control: form.control, name })
  const linkErrors = errors.projects?.[index]?.moreUrls
  return (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => {
        const list = field.value ?? []
        return (
          <>
            {list.map((value, position) => (
              <div key={position} className="flex items-end gap-2">
                <Field
                  className="flex-1"
                  label={`Link ${position + 2}`}
                  placeholder="your-project.app"
                  name={`projects.${index}.moreUrls.${position}`}
                  value={value ?? ''}
                  error={linkErrors?.[position]?.message}
                  onBlur={field.onBlur}
                  onChange={(event) =>
                    field.onChange(
                      list.map((link, at) => (at === position ? event.target.value : link)),
                    )
                  }
                />
                <Button
                  variant="quiet"
                  aria-label={`Remove link ${position + 2}`}
                  className="px-2"
                  onClick={() => field.onChange(list.filter((_, at) => at !== position))}
                >
                  ✕
                </Button>
              </div>
            ))}
            <Button className="self-start" onClick={() => field.onChange([...list, ''])}>
              Add another link
            </Button>
          </>
        )
      }}
    />
  )
}

/**
 * GitHub and LinkedIn live in the same list as any other profile, so both
 * inputs are driven by one controller — two controllers on the same array would
 * each overwrite the other's edit.
 */
function ProfileLinks({ form }: { form: Form }) {
  return (
    <Controller
      control={form.control}
      name="basics.profiles"
      render={({ field }) => {
        const list = field.value ?? []
        const update = (network: string, url: string) => {
          const index = list.findIndex(
            (profile) => profile.network?.toLowerCase() === network.toLowerCase(),
          )
          const next = [...list]
          if (index >= 0) {
            if (url.trim()) next[index] = { ...next[index], url }
            else next.splice(index, 1)
          } else if (url.trim()) {
            next.push({ network, url })
          }
          field.onChange(next)
        }
        const valueFor = (network: string) =>
          list.find((profile) => profile.network?.toLowerCase() === network.toLowerCase())?.url ??
          ''

        return (
          <div className="grid gap-3 @md:grid-cols-2">
            {/* The handle is what people know themselves by; the address is
                what the document needs. Either can be typed. */}
            <Field
              label="GitHub"
              placeholder="your-username"
              name="basics.profiles.github"
              value={toHandle('github', valueFor('GitHub'))}
              onChange={(event) => update('GitHub', toUrl('github', event.target.value))}
            />
            <Field
              label="LinkedIn"
              placeholder="your-username"
              name="basics.profiles.linkedin"
              value={toHandle('linkedin', valueFor('LinkedIn'))}
              onChange={(event) => update('LinkedIn', toUrl('linkedin', event.target.value))}
            />
          </div>
        )
      }}
    />
  )
}

/**
 * Memoized because the editor above re-renders on every keystroke: it watches
 * the whole profile to build the compile payload. Without this, that re-render
 * walked the entire form on each character typed, which is what the profiler
 * showed nearly all of its time going into. `form` and `sections` are both
 * stable between document edits, so the form only rebuilds when it should.
 */
export const ProfileForm = memo(function ProfileForm({
  form,
  sections,
  choice,
}: {
  form: Form
  sections: DocumentSection[]
  /** Which model the drafting buttons ask. Set once, under Brief. */
  choice: ModelChoice
}) {
  const { register, control } = form
  // Hooks cannot be called conditionally, so every list is prepared and only
  // the blocks the document asks for are rendered.
  const work = useFieldArray({ control, name: 'work' })
  const education = useFieldArray({ control, name: 'education' })
  const projects = useFieldArray({ control, name: 'projects' })
  const skills = useFieldArray({ control, name: 'skills' })
  const languages = useFieldArray({ control, name: 'languages' })
  const certificates = useFieldArray({ control, name: 'certificates' })
  // useFormState rather than form.formState. Reading errors off the form object
  // subscribes whichever component called useForm — the editor above — and this
  // one is memoized, so the re-render that carries a new error stopped here and
  // a bad date was never reported on its field.
  const { errors } = useFormState({ control })

  const shown = new Set(sections.filter((section) => section.visible).map((section) => section.id))
  const has = (id: string) => shown.has(id)

  /**
   * One block's fields. Which blocks appear, and in what order, is the
   * document's answer rather than this file's — so rearranging sections on
   * the page rearranges the form and the index rail to match.
   */
  function block(id: FormBlockId) {
    switch (id) {
      case 'work':
        return (
          <FormSection
            blockId={`section:${id}`}
            title={formBlockTitle(id)}
            count={work.fields.length}
          >
            <ul className="flex flex-col gap-3">
              {work.fields.map((item, index) => (
                <EntryCard
                  key={item.id}
                  index={index}
                  total={work.fields.length}
                  blockId={`work.${index}`}
                  title={
                    <EntryTitle
                      form={form}
                      name={`work.${index}.position`}
                      fallback={`Entry ${index + 1}`}
                    />
                  }
                  onRemove={() => work.remove(index)}
                  onMove={(direction) => work.move(index, index + direction)}
                >
                  <div className="grid gap-3 @md:grid-cols-2">
                    <Field label="Role" {...register(`work.${index}.position`)} />
                    <Field label="Employer" {...register(`work.${index}.name`)} />
                    <Field
                      label="Started"
                      placeholder="2023-02"
                      error={errors.work?.[index]?.startDate?.message}
                      {...register(`work.${index}.startDate`)}
                    />
                    <Field
                      label="Ended"
                      placeholder="Still here"
                      error={errors.work?.[index]?.endDate?.message}
                      {...register(`work.${index}.endDate`)}
                    />
                  </div>
                  {/* One field, however the place is written. Asking for a city
                      and a country separately makes everyone whose address is
                      neither shape answer a question that does not fit. */}
                  <Field
                    label="Location"
                    placeholder="Toronto, ON, Canada"
                    {...register(`work.${index}.location`)}
                  />
                  <WhenSet
                    form={form}
                    names={[`work.${index}.arrangement`]}
                    label="Add how you worked"
                  >
                    <Select label="How you worked" {...register(`work.${index}.arrangement`)}>
                      <option value="">Not saying</option>
                      {ARRANGEMENTS.map((id) => (
                        <option key={id} value={id}>
                          {ARRANGEMENT_LABELS[id]}
                        </option>
                      ))}
                    </Select>
                  </WhenSet>
                  <LineList
                    form={form}
                    name={`work.${index}.highlights`}
                    label="What you did"
                    placeholder={'Cut retrieval latency from 240ms to 45ms.\nLed a team of four.'}
                  />
                  <DraftWithAi
                    form={form}
                    task={{ kind: 'highlights', section: 'work', index }}
                    label="Draft the bullets"
                    choice={choice}
                  />
                </EntryCard>
              ))}
            </ul>
            <Button onClick={() => work.append({ position: '', name: '' })}>Add a role</Button>
          </FormSection>
        )

      case 'projects':
        return (
          <FormSection
            blockId={`section:${id}`}
            title={formBlockTitle(id)}
            count={projects.fields.length}
          >
            <ul className="flex flex-col gap-3">
              {projects.fields.map((item, index) => (
                <EntryCard
                  key={item.id}
                  index={index}
                  total={projects.fields.length}
                  blockId={`projects.${index}`}
                  title={
                    <EntryTitle
                      form={form}
                      name={`projects.${index}.name`}
                      fallback={`Entry ${index + 1}`}
                    />
                  }
                  onRemove={() => projects.remove(index)}
                  onMove={(direction) => projects.move(index, index + direction)}
                >
                  <Field label="Name" {...register(`projects.${index}.name`)} />
                  {/* Behind a button because most projects have no meaningful
                    start and end, but an import that carried dates shows them
                    already open — the parser reads them and the page prints
                    them, so there has to be somewhere to correct them. */}
                  <WhenSet
                    form={form}
                    names={[`projects.${index}.startDate`, `projects.${index}.endDate`]}
                    label="Add dates"
                  >
                    <div className="grid gap-3 @md:grid-cols-2">
                      <Field
                        label="Started"
                        placeholder="2023-02"
                        error={errors.projects?.[index]?.startDate?.message}
                        {...register(`projects.${index}.startDate`)}
                      />
                      <Field
                        label="Ended"
                        placeholder="Still going"
                        error={errors.projects?.[index]?.endDate?.message}
                        {...register(`projects.${index}.endDate`)}
                      />
                    </div>
                  </WhenSet>
                  {/* Imports fill this from a sentence under the project's name,
                    and the page prints it. Without an input it could be seen
                    and never changed. */}
                  <WhenSet
                    form={form}
                    names={[`projects.${index}.description`]}
                    label="Add description"
                  >
                    <TextArea
                      label="Description"
                      rows={2}
                      {...register(`projects.${index}.description`)}
                    />
                  </WhenSet>
                  <WhenSet form={form} names={[`projects.${index}.keywords`]} label="Add stack">
                    <KeywordField
                      form={form}
                      name={`projects.${index}.keywords`}
                      label="Built with"
                      placeholder="Python, Pandas, SQL"
                    />
                  </WhenSet>
                  <WhenSet
                    form={form}
                    names={[`projects.${index}.url`, `projects.${index}.moreUrls`]}
                    label="Add link"
                  >
                    <Field
                      label="Link"
                      placeholder="github.com/you/project"
                      error={errors.projects?.[index]?.url?.message}
                      {...register(`projects.${index}.url`)}
                    />
                    <MoreLinks form={form} index={index} />
                  </WhenSet>
                  <LineList
                    form={form}
                    name={`projects.${index}.highlights`}
                    label="What you did and what came of it"
                    placeholder={
                      'Shipped the ranking model behind the search box.\nCut build times by half.'
                    }
                  />
                  <DraftWithAi
                    form={form}
                    task={{ kind: 'highlights', section: 'projects', index }}
                    label="Draft the bullets"
                    choice={choice}
                  />
                </EntryCard>
              ))}
            </ul>
            <Button onClick={() => projects.append({ name: '' })}>Add a project</Button>
          </FormSection>
        )

      case 'education':
        return (
          <FormSection
            blockId={`section:${id}`}
            title={formBlockTitle(id)}
            count={education.fields.length}
          >
            <ul className="flex flex-col gap-3">
              {education.fields.map((item, index) => (
                <EntryCard
                  key={item.id}
                  index={index}
                  total={education.fields.length}
                  blockId={`education.${index}`}
                  title={
                    <EntryTitle
                      form={form}
                      name={`education.${index}.institution`}
                      fallback={`Entry ${index + 1}`}
                    />
                  }
                  onRemove={() => education.remove(index)}
                  onMove={(direction) => education.move(index, index + direction)}
                >
                  <Field label="Institution" {...register(`education.${index}.institution`)} />
                  <div className="grid gap-3 @md:grid-cols-2">
                    <Field
                      label="Location"
                      placeholder="London, ON, Canada"
                      {...register(`education.${index}.location`)}
                    />
                    <Field
                      label="Field"
                      placeholder="Computer Science"
                      {...register(`education.${index}.area`)}
                    />
                    <Field
                      label="Started"
                      placeholder="2016"
                      error={errors.education?.[index]?.startDate?.message}
                      {...register(`education.${index}.startDate`)}
                    />
                    <Field
                      label="Ended"
                      placeholder="2020"
                      error={errors.education?.[index]?.endDate?.message}
                      {...register(`education.${index}.endDate`)}
                    />
                  </div>
                  <WhenSet
                    form={form}
                    names={[`education.${index}.studyType`]}
                    label="Add qualification"
                  >
                    <Field
                      label="Qualification"
                      placeholder="BSc"
                      {...register(`education.${index}.studyType`)}
                    />
                  </WhenSet>
                  <WhenSet form={form} names={[`education.${index}.courses`]} label="Add details">
                    <LineList
                      form={form}
                      name={`education.${index}.courses`}
                      label="Details"
                      placeholder={'First-class honours\nDistributed Systems, Compilers'}
                    />
                  </WhenSet>
                </EntryCard>
              ))}
            </ul>
            <Button onClick={() => education.append({ institution: '' })}>Add a school</Button>
          </FormSection>
        )

      case 'skills':
        return (
          <FormSection
            blockId={`section:${id}`}
            title={formBlockTitle(id)}
            count={skills.fields.length}
          >
            <ul className="flex flex-col gap-3">
              {skills.fields.map((item, index) => (
                <EntryCard
                  key={item.id}
                  index={index}
                  total={skills.fields.length}
                  blockId={`skills.${index}`}
                  title={
                    <EntryTitle
                      form={form}
                      name={`skills.${index}.name`}
                      fallback={`Entry ${index + 1}`}
                    />
                  }
                  onRemove={() => skills.remove(index)}
                  onMove={(direction) => skills.move(index, index + direction)}
                >
                  <Field
                    label="Group"
                    placeholder="Machine learning"
                    {...register(`skills.${index}.name`)}
                  />
                  <KeywordField
                    form={form}
                    name={`skills.${index}.keywords`}
                    label="Skills"
                    placeholder="PyTorch, scikit-learn"
                  />
                </EntryCard>
              ))}
            </ul>
            <Button onClick={() => skills.append({ name: '', keywords: [] })}>Add a group</Button>
          </FormSection>
        )

      case 'languages':
        return (
          <FormSection
            blockId={`section:${id}`}
            title={formBlockTitle(id)}
            count={languages.fields.length}
          >
            <ul className="flex flex-col gap-3">
              {languages.fields.map((item, index) => (
                <EntryCard
                  key={item.id}
                  index={index}
                  total={languages.fields.length}
                  blockId={`languages.${index}`}
                  title={
                    <EntryTitle
                      form={form}
                      name={`languages.${index}.language`}
                      fallback={`Entry ${index + 1}`}
                    />
                  }
                  onRemove={() => languages.remove(index)}
                  onMove={(direction) => languages.move(index, index + direction)}
                >
                  <div className="grid gap-3 @md:grid-cols-2">
                    <Field
                      label="Language"
                      placeholder="Spanish"
                      {...register(`languages.${index}.language`)}
                    />
                    <Field
                      label="Level"
                      placeholder="Native"
                      {...register(`languages.${index}.fluency`)}
                    />
                  </div>
                </EntryCard>
              ))}
            </ul>
            <Button onClick={() => languages.append({ language: '' })}>Add a language</Button>
          </FormSection>
        )

      case 'certificates':
        return (
          <FormSection
            blockId={`section:${id}`}
            title={formBlockTitle(id)}
            count={certificates.fields.length}
          >
            <ul className="flex flex-col gap-3">
              {certificates.fields.map((item, index) => (
                <EntryCard
                  key={item.id}
                  index={index}
                  total={certificates.fields.length}
                  blockId={`certificates.${index}`}
                  title={
                    <EntryTitle
                      form={form}
                      name={`certificates.${index}.name`}
                      fallback={`Entry ${index + 1}`}
                    />
                  }
                  onRemove={() => certificates.remove(index)}
                  onMove={(direction) => certificates.move(index, index + direction)}
                >
                  <Field label="Name" {...register(`certificates.${index}.name`)} />
                  <Field label="Issued by" {...register(`certificates.${index}.issuer`)} />
                  <div className="grid gap-3 @md:grid-cols-2">
                    <Field
                      label="Issued"
                      placeholder="2025-04"
                      error={errors.certificates?.[index]?.date?.message}
                      {...register(`certificates.${index}.date`)}
                    />
                    <Field
                      label="Expires"
                      placeholder="2028-04"
                      error={errors.certificates?.[index]?.expiryDate?.message}
                      {...register(`certificates.${index}.expiryDate`)}
                    />
                  </div>
                  <Field
                    label="Badge or verification link"
                    placeholder="credly.com/badges/your-badge"
                    error={errors.certificates?.[index]?.url?.message}
                    {...register(`certificates.${index}.url`)}
                  />
                </EntryCard>
              ))}
            </ul>
            <Button onClick={() => certificates.append({ name: '' })}>Add a certification</Button>
          </FormSection>
        )
    }
  }

  return (
    <form className="flex flex-col" onSubmit={(event) => event.preventDefault()}>
      <FormSection title="You">
        <Field label="Full name" {...register('basics.name')} placeholder="James Smith" />
        <Field
          label="Headline"
          placeholder="Data Analyst | SQL | Python"
          {...register('basics.label')}
        />
        <div className="grid gap-3 @md:grid-cols-2">
          <Field
            label="Email"
            type="email"
            placeholder="james@example.com"
            error={errors.basics?.email?.message}
            {...register('basics.email')}
          />
          {/* Digits, a plus and hyphens only. Parentheses are what break
              parsers: "(123) 456-7890" comes back as "(123456-7890". */}
          <Field label="Phone" placeholder="+1 987-654-3210" {...register('basics.phone')} />
          <Field label="City" placeholder="Toronto, ON" {...register('basics.location.city')} />
          <Field
            label="Country"
            placeholder="Canada"
            {...register('basics.location.countryCode')}
          />
        </div>
        <Field
          label="Website"
          placeholder="www.yoursite.com"
          error={errors.basics?.url?.message}
          {...register('basics.url')}
        />
        <ProfileLinks form={form} />
        {has('summary') && (
          <>
            <TextArea
              label="Summary"
              placeholder={'Two or three sentences. What you do, and the evidence for it.'}
              {...register('basics.summary')}
            />
            {/* Placed after the field it writes, and only ever offering. The
                summary is the one section drawn from the whole profile, which
                is what makes it worth drafting and what makes it worth reading
                back before it is used. */}
            <DraftWithAi
              form={form}
              task={{ kind: 'summary' }}
              label="Draft a summary"
              choice={choice}
            />
          </>
        )}
      </FormSection>

      {formBlocks(sections).map((id) => (
        <Fragment key={id}>{block(id)}</Fragment>
      ))}
    </form>
  )
})
