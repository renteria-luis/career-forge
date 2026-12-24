// Classic resume template.
//
// Reads the render model from sys.inputs and draws it. Every decision about
// what appears and in what order was already made in TypeScript — this file
// only typesets.
//
// Constraints that are not style preferences:
//   - One column. Multi-column layouts interleave when an ATS extracts text,
//     which turns a good resume into scrambled input.
//   - Nothing at the right margin. A date set apart from its title is a second
//     column to a reader that goes by position: it came out after the bullets,
//     or run into the end of another line. Each line is one run of text.
//   - Nothing in the page header or footer. Extraction frequently drops both.
//   - No icons or images for contact details. They extract as nothing.
//   - Real text throughout, so the PDF carries a text layer.

#let data = json(bytes(sys.inputs.at("model")))
#let page-opts = data.page
#let d = page-opts.density

// --- spacing scale ----------------------------------------------------------
// Five values, and nothing in this file may invent a sixth. Every gap on the
// page is one of these, which is what makes the rhythm uniform: two sections
// are separated by the same distance wherever they appear, and a wrapped line
// inside a bullet sits exactly as far from its neighbour as one inside the
// summary.
//
// Blocks set only `above` and leave `below` at zero. Typst collapses adjacent
// spacing to the larger of the two, so controlling one side keeps every gap
// decided by exactly one rule.

// The values grow strictly: a reader separates content by comparing gaps, so
// two lines of one bullet must sit closer than two bullets, which must sit
// closer than two jobs, which must sit closer than two sections. Measured
// baseline to baseline at the default size these come out near 13, 15, 18 and
// 23 points. spacing.test.ts asserts the ordering against the rendered page.

/** Between lines of the same paragraph. The only leading in the document. */
#let leading = 0.62em * d
/** Between paragraphs and between bullets inside one entry. */
#let gap-paragraph = 0.72em * d
/**
 * Between one entry and the next within a section — one job to the next, one
 * project to the next.
 *
 * The lines inside an entry (name to stack, stack to link, role to employer)
 * are all separated by `leading` and are therefore already identical to each
 * other. Changing one of them would break that.
 */
#let gap-entry = 0.9em * d
/** Between a section heading and the first line under it. */
#let gap-heading = 0.62em * d
/**
 * Between the heading's words and the rule under them. Closer to the heading
 * than to the content, so the rule reads as belonging to its own title rather
 * than floating loose above the text — but not touching the descenders.
 */
#let gap-rule = 0.36em * d

/**
 * Section headings run one point above the body. Set at or below body size a
 * heading stops announcing itself, and much larger it competes with the name.
 */
#let heading-size = (page-opts.size + 1) * 1pt
/**
 * The headline under the name, one point below where it was. It sat a shade
 * above body size and read as a second title competing with the name; below it,
 * it reads as the caption to the name that it is.
 */
#let headline-size = (page-opts.size * 1.02 - 1) * 1pt
/** Between the last line of a section and the next section's heading. */
#let gap-section = 1.3em * d

#set document(title: data.name + " — Resume", author: data.name)

#set page(
  paper: page-opts.paper,
  // The model carries CSS pixels; 1px is exactly 0.75pt.
  margin: page-opts.margin * 0.75pt,
)

#set text(
  font: page-opts.font,
  size: page-opts.size * 1pt,
  lang: "en",
  // Hyphenation splits technical terms in ways that read as typos on a resume.
  hyphenate: false,
  // One glyph for "ti" or "ft" is two letters only to a reader that looks the
  // glyph up. Some keep the first and drop the rest: "Sofware", "Validaton".
  ligatures: false,
)

#set par(justify: false, leading: leading, spacing: gap-paragraph)

/**
 * Something short that moves to the next line whole instead of breaking: a date,
 * a tool, an issuer. "GitHub" at the end of one line and "Actions" on the next
 * is not a tool anybody searches for. Past this length it is a phrase, and
 * holding it together would leave a hole at the end of the line above.
 */
#let whole(it) = {
  let words = if type(it) == str { it } else { it.text }
  if words.clusters().len() <= 40 { box(it) } else { it }
}

// A line may also break after a hyphen or a slash, inside a word. A reader that
// mends hyphenation gives that back as "prerelease", and any other as "CI/ CD".
#show regex("[^\\s]+[-/][^\\s]+"): whole

// Links look like links. A reader has to be able to tell that the portfolio
// address is clickable, and the same styling on screen and on paper is what
// people already recognise from every other document.
#let link-blue = rgb("#1155cc")
#show link: it => text(fill: link-blue, underline(offset: 1.5pt, it))

// The name and the section headings, the two things an eye scanning the page
// lands on first. Dark enough to read as near-black body weight, coloured
// enough that the structure separates from the text it organises.
#let navy = rgb("#1f3864")

/**
 * One link, printing its label and opening its href when it has one, so
 * "jamessmith.dev" is what appears and the full address is what opens.
 *
 * Boxed, because a box will not break across lines: a long address moves to
 * the next line whole instead of being split down the middle — which is both
 * unreadable and impossible to retype.
 */
#let link-item(item) = box(
  if "href" in item and item.href != none { link(item.href, item.label) } else { item.label },
)

/**
 * Between things set on one line: a title and its dates, the contact details,
 * links.
 *
 * The spaces are characters and not gaps, because a reader that goes by the
 * characters alone runs both sides together. For the same reason nothing here
 * holds the pipe in place when a line wraps: a word joiner would, and it is
 * written into the text as a character of its own.
 */
#let separator = [ #text(fill: luma(140))[|] ]

/** Puts what is there on one line, and nothing at all where nothing is. */
#let on-one-line(..parts) = parts.pos().filter(part => part != none).join(separator)

/** "Python, GitHub Actions, SQL": wraps between the items and never inside one. */
#let listed(items) = items.map(whole).join(", ")

// `tight: false` makes items use paragraph spacing, so the gap between two
// bullets matches the gap between two paragraphs instead of being its own value.
#set list(marker: [•], indent: 0pt, body-indent: 6pt, tight: false, spacing: gap-paragraph)

// The rule is positioned by its own value rather than by pulling it back up
// with a negative offset, which was landing it on the descenders of the words.
/**
 * Records where a block landed on the page.
 *
 * The preview is a picture, so rearranging on it needs to know what sits where.
 * A marker is placed at the start of every section and every entry, and the
 * positions are gathered at the end of the document, once layout has run.
 */
#let mark(id) = if id != none [#metadata(id)<cf-mark>]

#let section-heading(title) = {
  block(above: gap-section, below: 0pt, breakable: false)[
    // Paragraph spacing would otherwise be added between the title, the rule
    // and the gap below it, on top of the values set here.
    #set par(spacing: 0pt)
    #text(size: heading-size, weight: 700, tracking: 0.06em, fill: navy, upper(title))
    #v(gap-rule, weak: false)
    #line(length: 100%, stroke: 0.5pt + luma(160))
    #v(gap-heading, weak: false)
  ]
}

#let entry(item, first) = {
  let stack(keywords) = text(style: "italic", size: 0.94em, listed(keywords))
  let lines = (
    // The dates come straight after the title in every kind of entry, before a
    // project's stack: a long stack wraps, and would take them down with it.
    on-one-line(
      if "title" in item { text(weight: 700, item.title) },
      if "meta" in item { whole(item.meta) },
      if "titleKeywords" in item { stack(item.titleKeywords) },
    ),
    // The employer, where the job was and how it was worked.
    on-one-line(
      if "subtitle" in item { text(style: "italic", item.subtitle) },
      if "subtitleMeta" in item { text(style: "italic", whole(item.subtitleMeta)) },
    ),
    // The stack a project was built with belongs with its name, not trailing
    // after the bullets where it reads as an afterthought.
    if "keywords" in item { stack(item.keywords) },
    if "links" in item { text(size: 0.92em, on-one-line(..item.links.map(link-item))) },
  )
  block(
    above: if first { 0pt } else { gap-entry },
    below: 0pt,
    breakable: false,
    lines.filter(line => line != none).join(linebreak()),
  )
  if "summary" in item {
    block(above: gap-paragraph, below: 0pt, item.summary)
  }
  if "highlights" in item {
    block(above: gap-paragraph, below: 0pt, list(..item.highlights))
  }
}

/**
 * An entry on one line: a certificate, who issued it, its dates and a link to
 * check it.
 *
 * The link comes last. It reads as a word, and between the issuer and the dates
 * a parser takes that word for part of the issuer's name.
 */
#let line-entry(item, first) = {
  let named = (
    if "title" in item { text(weight: 700, item.title) },
    if "subtitle" in item { text(style: "italic", whole(item.subtitle)) },
  ).filter(part => part != none).join(" - ")
  block(
    above: if first { 0pt } else { gap-paragraph },
    below: 0pt,
    breakable: false,
    on-one-line(
      named,
      ..item.at("dates", default: ()).map(whole),
      ..item.at("links", default: ()).map(it => text(size: 0.92em, link-item(it))),
    ),
  )
}

/** "Spanish: Native", to be run together with its neighbours on one line. */
#let joined-entry(item) = {
  let label = if "title" in item {
    text(weight: 700, if "keywords" in item { item.title + ": " } else { item.title })
  }
  let body = if "keywords" in item { listed(item.keywords) }
  box[#label#body]
}

#let inline-entry(item, first) = {
  let label = if "title" in item {
    text(weight: 700, if "keywords" in item { item.title + ": " } else { item.title })
  }
  let body = if "keywords" in item { listed(item.keywords) }
  block(above: if first { 0pt } else { gap-paragraph }, below: 0pt)[#label#body]
}

// --- header -----------------------------------------------------------------
#align(center)[
  // Under twice the size of the line below it. Past that, pdfminer takes the two
  // for separate blocks and can read the contact details ahead of the name.
  #block(below: 0pt)[#text(size: 1.8em, weight: 700, fill: navy, data.name)]

  #if "headline" in data and data.headline != none [
    #block(above: gap-paragraph, below: 0pt)[#text(size: headline-size, data.headline)]
  ]

  #if data.contacts.len() > 0 [
    #block(above: gap-paragraph, below: 0pt)[
      #text(
        size: 0.92em,
        on-one-line(..data.contacts.map(link-item)),
      )
    ]
  ]
]

// --- sections ---------------------------------------------------------------
#for section in data.sections [
  #mark("section:" + section.ref)
  #section-heading(section.title)
  #if section.layout == "prose" [
    // The heading already carries the gap below its rule, the same as it does
    // for every other layout. Adding it again here spaced the summary twice as
    // far from its rule as anything else on the page.
    #block(above: 0pt, below: 0pt, section.at("body", default: ""))
  ] else if section.layout == "inline" [
    #for (i, item) in section.entries.enumerate() [
      #mark(item.at("ref", default: none))#inline-entry(item, i == 0)
    ]
  ] else if section.layout == "lines" [
    #for (i, item) in section.entries.enumerate() [
      #mark(item.at("ref", default: none))#line-entry(item, i == 0)
    ]
  ] else if section.layout == "joined" [
    #block(above: 0pt, below: 0pt)[
      #section.entries.map(joined-entry).join([,#h(0.3em)])
    ]
  ] else [
    #for (i, item) in section.entries.enumerate() [
      #mark(item.at("ref", default: none))#entry(item, i == 0)
    ]
  ]
]

// Gathered after everything has been laid out, so every marker has a position.
#context [
  #metadata(
    query(<cf-mark>).map(m => (
      id: m.value,
      page: m.location().page(),
      y: m.location().position().y / 1pt,
    )),
  )<cf-layout>
]
