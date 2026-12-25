import { createHash } from 'node:crypto'

/**
 * A PDF written by hand, for the defects nothing here will draw.
 *
 * Our own compiler cannot make a bad resume, which is the point of it, so what
 * the ATS check has to catch needs another source. This is the least a reader
 * accepts: fonts every reader carries, and pages in the drawing language of the
 * format itself, so a test says exactly what is wrong with its file.
 */

export interface HandmadePdf {
  /** Drawing instructions, one string for each page. */
  pages: string[]
  /** Annotation dictionaries, hung from the first page. */
  annotations?: string[]
  /** The page as stored, before `rotate` turns it for the reader. */
  width?: number
  height?: number
  rotate?: number
  /** Restrictions, and the password it asks for if it has one. */
  protect?: { password?: string; mayCopy: boolean }
  /** Dead weight, in bytes. */
  ballast?: number
}

interface Lettering {
  size?: number
  /** `Joined` has an "fi" of a single character at `\x01`, `Icons` an envelope. */
  font?: 'Body' | 'Bold' | 'Joined' | 'Icons'
  /** Instructions to run first, such as a colour or a spacing. */
  first?: string
}

/** One line of text, from the bottom left of the page, in points. */
export function write(
  text: string,
  x: number,
  y: number,
  { size = 10, font = 'Body', first = '' }: Lettering = {},
): string {
  const escaped = text.replace(/[\\()]/g, (mark) => `\\${mark}`)
  return `q BT ${first} /${font} ${size} Tf ${x} ${y} Td (${escaped}) Tj ET Q`
}

/** The picture every page can use, at a size in points. */
export function picture(x: number, y: number, width: number, height: number): string {
  return `q ${width} 0 0 ${height} ${x} ${y} cm /Picture Do Q`
}

const FONT = '<< /Type /Font /Subtype /Type1 /BaseFont'
const CMAP =
  '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Icons def ' +
  '1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <01> <F0E0> endbfchar ' +
  'endcmap end end'

export function handmadePdf({
  pages,
  annotations = [],
  width = 612,
  height = 792,
  rotate = 0,
  protect,
  ballast = 0,
}: HandmadePdf): Uint8Array<ArrayBuffer> {
  const objects: { dictionary: string; stream?: Buffer }[] = []
  const add = (dictionary: string, stream?: Buffer) => objects.push({ dictionary, stream })

  // The catalogue and the page tree come first, so the numbers of the rest are
  // known before any of them is written.
  const firstPage = 10
  const kids = pages.map((_, index) => `${firstPage + index * 2} 0 R`).join(' ')
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  add(`${FONT} /Helvetica /Encoding /WinAnsiEncoding >>`)
  add(`${FONT} /Helvetica-Bold /Encoding /WinAnsiEncoding >>`)
  add(`${FONT} /Helvetica /Encoding << /Type /Encoding /Differences [1 /fi] >> >>`)
  add(`${FONT} /Helvetica /Encoding << /Type /Encoding /Differences [1 /a] >> /ToUnicode 7 0 R >>`)
  add('<<', Buffer.from(CMAP))
  add(
    '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray',
    Buffer.from([90]),
  )
  add('<<', Buffer.alloc(ballast))
  pages.forEach((content, index) => {
    const hung = index === 0 ? annotations.join(' ') : ''
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Rotate ${rotate} ` +
        `/Contents ${firstPage + index * 2 + 1} 0 R /Annots [${hung}] /Resources << ` +
        '/Font << /Body 3 0 R /Bold 4 0 R /Joined 5 0 R /Icons 6 0 R >> ' +
        '/XObject << /Picture 8 0 R >> /ExtGState << /Clear << /ca 0 >> >> >> >>',
    )
    add('<<', Buffer.from(content, 'latin1'))
  })

  const lock = protect && lockWith(protect)
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')]
  const offsets: number[] = []
  let length = parts[0].length
  const push = (part: Buffer) => {
    parts.push(part)
    length += part.length
  }

  objects.forEach(({ dictionary, stream }, index) => {
    offsets.push(length)
    push(Buffer.from(`${index + 1} 0 obj\n${dictionary}`))
    if (stream) {
      push(Buffer.from(` /Length ${stream.length} >>\nstream\n`))
      push(lock ? lock.encrypt(stream, index + 1) : stream)
      push(Buffer.from('\nendstream'))
    }
    push(Buffer.from('\nendobj\n'))
  })

  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  const start = length
  push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}` +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${lock?.trailer ?? ''} >>\n` +
        `startxref\n${start}\n%%EOF\n`,
    ),
  )
  return new Uint8Array(Buffer.concat(parts))
}

/** The standard protection of the format, in its oldest and shortest version. */
function lockWith({ password = '', mayCopy }: NonNullable<HandmadePdf['protect']>) {
  const md5 = (...data: Buffer[]) => createHash('md5').update(Buffer.concat(data)).digest()
  const filler = Buffer.from(
    '28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a',
    'hex',
  )
  const pad = (text: string) => Buffer.concat([Buffer.from(text), filler]).subarray(0, 32)

  const id = Buffer.from('career-forge-pdf')
  const allowed = Buffer.alloc(4)
  allowed.writeInt32LE(mayCopy ? -1 : ~16)
  const owner = rc4(md5(pad('owner')).subarray(0, 5), pad(password))
  const key = md5(pad(password), owner, allowed, id).subarray(0, 5)
  const hex = (data: Buffer) => `<${data.toString('hex')}>`

  return {
    encrypt(data: Buffer, object: number): Buffer {
      const salt = Buffer.from([object & 255, (object >> 8) & 255, 0, 0, 0])
      return rc4(md5(key, salt).subarray(0, 10), data)
    },
    trailer:
      `/ID [${hex(id)} ${hex(id)}] /Encrypt << /Filter /Standard /V 1 /R 2 ` +
      `/O ${hex(owner)} /U ${hex(rc4(key, filler))} /P ${allowed.readInt32LE()} >>`,
  }
}

/** Long broken as a cipher, and what a PDF of that version uses. */
function rc4(key: Buffer, data: Buffer): Buffer {
  const state = Array.from({ length: 256 }, (_, index) => index)
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + state[i] + key[i % key.length]) & 255
    ;[state[i], state[j]] = [state[j], state[i]]
  }
  let i = 0
  let j = 0
  return Buffer.from(
    data.map((byte) => {
      i = (i + 1) & 255
      j = (j + state[i]) & 255
      ;[state[i], state[j]] = [state[j], state[i]]
      return byte ^ state[(state[i] + state[j]) & 255]
    }),
  )
}
