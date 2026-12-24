'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentLoadingTask } from 'pdfjs-dist'
import { loadPdfjs } from '@/lib/parse/pdfjs'
import { useEdgeScroll } from '@/lib/editor/edge-scroll'
import { blockAt } from '@/lib/editor/field-index'
import { scrollingAncestor } from '@/lib/editor/follow'
import { joinPhrases, type TextBox, type TextPiece } from '@/lib/editor/phrases'
import type { CompiledPdf } from '@/lib/editor/use-compiled-pdf'
import type { LayoutBlock } from '@/lib/typst/compile'
import { RearrangeOverlay, useBlockDrag, type RearrangeMode } from './rearrange-overlay'

/**
 * Draws the compiled resume.
 *
 * Rendered to a canvas rather than handed to the browser's PDF viewer, for one
 * reason: an <iframe> reloads on every new document, so the preview blanks on
 * each keystroke. Canvas lets the previous page stay on screen until the next
 * has finished drawing, which is what makes this read as live rather than as
 * something reloading over and over.
 */

/** A little air above the block, so it does not sit flush against the edge. */
const FOLLOW_MARGIN_PX = 16

interface RenderedPage {
  canvas: HTMLCanvasElement
  boxes: TextBox[]
  /** Page height in points, which is what block positions are measured in. */
  heightPt: number
}

export function Preview({
  compiled,
  onSelectField,
  rearrange,
  onReorder,
  focus,
}: {
  compiled: CompiledPdf
  /**
   * Called with the text under a click, how far along it the pointer was, from
   * 0 to 1, and the block it was drawn in, so the editor can find the field it
   * came from.
   */
  onSelectField?: (text: string, at: number, block?: string) => void
  /** When set, blocks can be dragged into a new order on the page. */
  rearrange?: RearrangeMode
  onReorder?: (fromId: string, toId: string) => void
  /** The block the form is sitting on, to bring into view. See `follow.ts`. */
  focus?: LayoutBlock | null
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState<RenderedPage[]>([])
  const [width, setWidth] = useState(0)
  // One drag, shared by every page, so a block can be dropped on the other one.
  const drag = useBlockDrag(onReorder ?? (() => {}))
  // Holding a block against the top or bottom of the pane scrolls it, so a move
  // from page one to page two does not need the wheel turned at the same time.
  useEdgeScroll(containerRef, drag.dragging !== null, drag.onHover, drag.scrolling)

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!compiled.bytes || width === 0) return
    let cancelled = false
    // The loading task owns the worker; destroying it is what releases both.
    let task: PDFDocumentLoadingTask | undefined

    void (async () => {
      const library = await loadPdfjs()
      // pdf.js takes ownership of the buffer it is given, so hand it a copy —
      // the same bytes are still needed for the download button.
      task = library.getDocument({ data: compiled.bytes!.slice() })
      const document = await task.promise
      if (cancelled) return

      const rendered: RenderedPage[] = []
      for (let number = 1; number <= document.numPages; number++) {
        const page = await document.getPage(number)
        const base = page.getViewport({ scale: 1 })
        // Fit the width of the pane, then multiply by the device pixel ratio so
        // 10pt type stays legible instead of turning to mush on a retina panel.
        const scale = (width / base.width) * Math.min(window.devicePixelRatio || 1, 2)
        const viewport = page.getViewport({ scale })

        const canvas = window.document.createElement('canvas')
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        canvas.style.width = '100%'
        canvas.style.height = 'auto'
        const context = canvas.getContext('2d')
        if (!context) continue
        await page.render({ canvas, canvasContext: context, viewport }).promise
        if (cancelled) return

        // Kept alongside the pixels so a click can be answered with the words
        // under it, which is what lets the editor jump to the matching field.
        const content = await page.getTextContent()
        const pieces: TextPiece[] = []
        for (const item of content.items) {
          if (!('str' in item) || item.str.trim() === '') continue
          const [x, y] = viewport.convertToViewportPoint(
            item.transform[4] as number,
            item.transform[5] as number,
          )
          const w = (item.width as number) * scale
          const h = (item.height as number) * scale
          pieces.push({
            str: item.str,
            font: item.fontName,
            left: x,
            top: y - h,
            right: x + w,
            bottom: y,
          })
        }

        rendered.push({ canvas, boxes: joinPhrases(pieces), heightPt: base.height })
      }

      // Swapped in one go, so the old pages stay visible until these are ready.
      if (!cancelled) setPages(rendered)
    })().catch((error: unknown) => {
      // Destroying the task to make way for a newer PDF rejects whatever it
      // was drawing. That is this effect doing its job, not a failure — but
      // unhandled it reached the browser as an uncaught rejection, which in
      // development puts Next's error overlay over the page on every compile
      // that lands mid-render.
      if (cancelled || (error as { name?: string })?.name === 'RenderingCancelledException') return
      throw error
    })

    return () => {
      cancelled = true
      void task?.destroy()
    }
  }, [compiled.bytes, width])

  // One array for the whole list. Built inside the map it was rebuilt for every
  // page, and each overlay wants the same heights to place a drop against.
  const pageHeights = useMemo(() => pages.map((page) => page.heightPt), [pages])

  /**
   * Bring the block the form is on into view.
   *
   * Only when the block changes, not when its position does. A compile lands on
   * every keystroke and moves everything below the edit by a fraction of a
   * point; scrolling on that would drag the page around while somebody types.
   */
  const shown = useRef<string | null>(null)
  useEffect(() => {
    const container = containerRef.current
    if (!focus || !container || pages.length === 0) return
    if (shown.current === focus.id) return

    const page = container.children[focus.page - 1]
    const heightPt = pages[focus.page - 1]?.heightPt
    if (!(page instanceof HTMLElement) || !heightPt || page.offsetHeight === 0) return

    const scroller = scrollingAncestor(container)
    if (!scroller) return

    // Positions arrive in points from the top of the page; the page is drawn at
    // whatever width the pane allows. A share of its height needs no scale.
    const withinPage = (focus.y / heightPt) * page.offsetHeight
    const offset = page.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    shown.current = focus.id
    scroller.scrollTo({
      top: Math.max(0, scroller.scrollTop + offset + withinPage - FOLLOW_MARGIN_PX),
      behavior: 'smooth',
    })
  }, [focus, pages])

  return (
    <div ref={containerRef} className="flex w-full flex-col gap-4">
      {pages.length === 0 ? (
        <div className="border-hairline text-muted rounded-panel text-small flex aspect-[1/1.414] items-center justify-center border border-dashed">
          {compiled.status === 'error' ? 'Nothing to show' : 'Compiling…'}
        </div>
      ) : (
        pages.map((rendered, index) => (
          <CanvasFrame
            key={index}
            page={rendered}
            blocks={compiled.blocks}
            number={index + 1}
            total={pages.length}
            onSelectField={rearrange ? undefined : onSelectField}
            overlay={
              rearrange && onReorder ? (
                <RearrangeOverlay
                  blocks={compiled.blocks}
                  pageNumber={index + 1}
                  pageHeights={pageHeights}
                  mode={rearrange}
                  drag={drag}
                />
              ) : null
            }
          />
        ))
      )}
    </div>
  )
}

/** Mounts an already-drawn canvas, so drawing never blocks the paint. */
function CanvasFrame({
  page,
  blocks,
  number,
  total,
  onSelectField,
  overlay,
}: {
  page: RenderedPage
  blocks: LayoutBlock[]
  number: number
  total: number
  onSelectField?: (text: string, at: number, block?: string) => void
  overlay?: React.ReactNode
}) {
  const holder = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = holder.current
    if (!element) return
    element.replaceChildren(page.canvas)
  }, [page])

  function handleClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!onSelectField) return
    const rect = page.canvas.getBoundingClientRect()
    if (rect.width === 0) return
    // The canvas is drawn at device resolution and displayed at CSS width, so
    // a click has to be scaled back into the coordinates the boxes are in.
    const ratio = page.canvas.width / rect.width
    const x = (event.clientX - rect.left) * ratio
    const y = (event.clientY - rect.top) * ratio

    const hit =
      page.boxes.find((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) ??
      // Nothing directly under the pointer, so take the nearest run on the same
      // line. Clicking the empty half of a short line still selects that line.
      page.boxes
        .filter((b) => y >= b.top && y <= b.bottom)
        .sort((a, b) => Math.abs(x - a.left) - Math.abs(x - b.left))[0]

    if (!hit) return
    // Where along the run the pointer landed. A run is often several fields at
    // once — an employer and the place beside it, or both ends of a date range
    // — and this is the only thing that says which of them was meant.
    const span = hit.right - hit.left
    // From the baseline of the run rather than the pointer. A block starts level
    // with its capitals, and the box around a line reaches a little above them.
    const baseline = (hit.bottom / page.canvas.height) * page.heightPt
    onSelectField(hit.str, span > 0 ? (x - hit.left) / span : 0, blockAt(blocks, number, baseline))
  }

  return (
    <figure className="flex flex-col gap-1.5">
      <div className="rounded-edge shadow-sheet bg-sheet relative overflow-hidden">
        <div
          ref={holder}
          onClick={handleClick}
          className={onSelectField ? 'cursor-pointer' : undefined}
          title={onSelectField ? 'Click a line to jump to it in the form' : undefined}
        />
        {overlay}
      </div>
      {total > 1 && (
        <figcaption className="text-muted text-micro text-right font-mono">
          {number} / {total}
        </figcaption>
      )}
    </figure>
  )
}
