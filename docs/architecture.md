# Architecture

How data becomes a PDF, and why the pieces are split where they are.

## The pipeline

```
Profile (career facts)  ─┐
                         ├─→ RenderModel ─→ classic.typ ─→ PDF
ResumeDocument (layout) ─┘
     src/lib/resume         src/lib/typst
```

Nothing flows backwards. The PDF is output, never input.

## Profile and document are separate

`Profile` holds a person's whole career. `ResumeDocument` holds one arrangement
of it: which sections, in what order, in what typeface, capped at how many pages.
A document contains no resume content — if a field would hold a sentence about
the person, it belongs in the profile.

This split is what lets one profile produce a dozen tailored resumes without
duplicating facts, and it means tailoring for a job can never damage the
original. Retrofitting it later would mean rewriting every consumer, which is
why it exists before there is a UI.

`Profile` follows JSON Resume v1 field names exactly, so a `resume.json` from
any other tool imports without translation. Our own additions live under
`extensions` so exports stay valid for other readers.

Every profile field is optional. This schema has to accept a half-parsed PDF
from a stranger as readily as a profile someone spent an hour on. Reporting
messy input is the parser's job; the schema's job is to not lose it.

## The render model

`buildRenderModel` flattens a profile and a document into what the template
draws: a header, a list of sections, each with a layout and entries.

All decisions happen here — section order, headings, which contact details show,
how a date range reads, what "no end date" means. This is deliberate. Typst is a
typesetting language, and logic living in TypeScript can be unit tested without
compiling a PDF. The template makes no choices.

## The compile seam

`compileResume` is the only place a PDF is produced. Upstream is data, downstream
is bytes. Replacing Typst with another engine is a change to that one file.

Data reaches the template through `sys.inputs` as a JSON string, never by
interpolating values into Typst source. Resume text contains quotes, backslashes
and hash marks, and building a template from it would be an injection bug. A
test covers this so nobody reintroduces string building.

The compiler instance is held on `globalThis`. It caches parsed fonts and
templates, which is the difference between a ~400ms first compile and a ~1ms
edit — and holding it across hot reloads avoids leaking a fresh copy of every
font on each save in development.

### Why compilation runs on the server

Typst also compiles in the browser via WebAssembly, which is the usual answer for
live preview. Measured here, a server-side recompile is about 1ms. At that speed
a round trip is imperceptible, and one engine means the preview and the download
are the same bytes rather than two implementations that can disagree. Revisit
this only if measurements change.

### Fonts

Static per-weight instances, committed under `assets/fonts`, produced by
`scripts/build-fonts.py`. Two findings drove this, both verified by rendering
rather than assumed:

1. Typst does not instantiate a variable font's weight axis. It renders every
   weight at the file's default instance, so bold comes out identical to regular.
2. Pinning a non-weight axis makes fontTools fold that value into the family
   name — `Source Serif 4` becomes `Source Serif 4 11pt`, which Typst cannot find
   and silently substitutes. The build script renames them back.

Committing the output keeps builds hermetic: no Python, no network, no
generation step in CI or Docker.

## Importing works the other way, and only once

```
PDF ─→ positioned lines ─→ Profile + report
        src/lib/parse
```

Import is the one path that reads a document, and it stops at the profile.
Nothing downstream ever consults the uploaded file again.

Lines are rebuilt from glyph coordinates rather than taken as plain text. A PDF
carries runs at positions, not paragraphs, so plain extraction runs a name
straight into the headline below it and loses the line structure the parser
depends on. Font weight needs the operator list walked first, because text
extraction alone never loads fonts.

Where a link goes is not in the text either, so the page's link annotations are
read beside it. A certificate prints "Verify" rather than sixty characters of
badge identifier, and importing that page has to give the address back.

Parsing is deterministic — vocabulary and typography, no model. The same code
answers "what did this resume say" for an import and "what would a machine make
of this resume" for the ATS check, and those have to be one answer. A model that
helpfully inferred a missing job title would make that report a lie.

Whatever the parser could not place is reported rather than guessed. The report
is shown to the user on every import, because a parse that quietly loses half a
work history is worse than one that admits it.

## The ATS check looks at the file as well

```
PDF ─→ lines ───────→ Profile + report ─┐
   └─→ drawing instructions ─→ facts ───┴─→ checks
        src/lib/ats/inspect.ts               src/lib/ats/report.ts
```

Reading a resume well here says little about how another system reads it: this
extractor puts a line split by a wide gap back together, and for a long time that
is why dates at the right margin passed as fine. So the check asks two things,
what the text says and how the file is made, and the second one follows the
drawing instructions of each page: what colour the ink is, how far apart the
letters are, what was painted first.

`inspect` gathers and never judges. The checks judge and never open a PDF, so
each can be tested with a few lines written by hand, and `analyse.test.ts` holds
them together: one sound resume, and the same one with a single defect at a time,
which has to raise its own warning and no other. Those files are written by
`test/pdf.ts`, because our own compiler cannot make a bad one.

A check earns its place by a reader failing or a vendor saying so. One resume was
printed with one defect at a time and given to twelve readers: `pdftotext` in its
three modes, Evince, pdfminer, pdfplumber, PyMuPDF and pdfium, pypdf and PDFBox,
the last and PyMuPDF with and without sorting.

| Defect                                  | Readers that get it wrong             |
| --------------------------------------- | ------------------------------------- |
| Address only inside a link              | 12                                    |
| Accents apart from their letters        | 12                                    |
| Hidden text, read as if it were visible | 11 to 12, and 6 if it is off the page |
| Letters spaced 0.15 of the type size    | 10, against 4 at 0.11                 |
| Letters spaced 0.10                     | 0, so that is the limit               |
| Font that does not say its letters      | 8                                     |
| Text in a comment or a form field       | 7                                     |
| Page drawn out of order, or text twice  | 5, and 4 if it is letter by letter    |
| Text at an angle                        | 4                                     |
| Dates at the right margin, tables, tabs | 3                                     |
| Copying forbidden                       | 2, both of them PDFBox                |
| Emoji, skill dots, justified text       | 0, so nothing is said                 |

Photos, page headers, heavy files, template names and abbreviated titles come from
what Greenhouse documents about failed parses, not from this table.

## Live preview

The editor holds the profile and the document, and posts both to `/api/compile`
on a debounce. An in-flight request is aborted when newer input arrives, so the
answer always describes the latest state.

The preview draws to a canvas rather than handing the PDF to the browser's
viewer. An iframe reloads on every new document, which blanks the page on each
keystroke; a canvas keeps the last good page on screen until the next has
finished drawing.

## Accounts sit beside the pipeline, not inside it

```
Postgres ─→ better-auth ─→ session
   src/lib/db        src/lib/auth
```

Nothing above reads from here. A resume compiles the same whether or not
anybody is signed in, and every page except the account ones works without an
account. That is deliberate and it is what stage 2 is for: an account exists so
that generated writing can be attributed and a stranger cannot spend the model
budget anonymously, not to gate the product.

The database is plain Postgres reached through `pg`, and the account tables are
ordinary tables in it. A provider-managed identity service would put user
records behind an API that has to be reimplemented to move; sessions in your own
Postgres move with a `pg_dump`.

Sessions are rows referenced by an opaque cookie, not tokens. That is what makes
one revocable, and revoking one has to be possible.

## Deployment

`output: 'standalone'` traces the server and its real dependencies, including
the native binding, the fonts and the templates. The container starts that.

The container's health check compiles a real resume rather than pinging a status
page, because a running process proves nothing about whether the native compiler
loaded or the fonts resolved — the two things most likely to break in a new
environment.
