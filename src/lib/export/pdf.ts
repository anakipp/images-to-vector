import { zlibSync, strToU8 } from 'fflate'
import type { OutputSettings, VectorDoc } from '../types'
import { numD, outputGeometry, postfixPath } from './common'

export interface PdfOptions {
  title?: string
  /** Mark the file as an Illustrator document in its XMP metadata (for .ai). */
  illustrator?: boolean
  /** Compress the page content (on by default). */
  compress?: boolean
  date?: Date
}

const PRODUCER = 'Image to Vector'

/** Build the page content stream: one filled path per shape. */
export function pdfContent(doc: VectorDoc, scale: number): string {
  const ops: string[] = []
  // Flip the y axis so the traced pixel coordinates can be used as-is.
  ops.push('q', `${numD(scale, 6)} 0 0 ${numD(-scale, 6)} 0 ${numD(doc.height * scale, 4)} cm`)
  let last = ''
  for (const sh of doc.shapes) {
    if (sh.subpaths.length === 0) continue
    const color = `${numD(sh.r / 255, 3)} ${numD(sh.g / 255, 3)} ${numD(sh.b / 255, 3)} rg`
    if (color !== last) {
      ops.push(color)
      last = color
    }
    for (const sp of sh.subpaths) postfixPath(sp, ops)
    ops.push('f')
  }
  ops.push('Q', '')
  return ops.join('\n')
}

/** PDF text string; UTF-16BE hex when it isn't plain ASCII. */
function pdfString(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return '(' + s.replace(/[\\()]/g, (c) => '\\' + c) + ')'
  let h = 'FEFF'
  for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0')
  return `<${h.toUpperCase()}>`
}

function pdfDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
}

function xmlEscape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

function xmp(title: string, illustrator: boolean, date: Date): string {
  const iso = date.toISOString().replace(/\.\d{3}Z$/, 'Z')
  const format = illustrator ? 'application/vnd.adobe.illustrator' : 'application/pdf'
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about=""
 xmlns:dc="http://purl.org/dc/elements/1.1/"
 xmlns:xmp="http://ns.adobe.com/xap/1.0/"
 xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
<dc:format>${format}</dc:format>
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlEscape(title)}</rdf:li></rdf:Alt></dc:title>
<xmp:CreatorTool>${PRODUCER}</xmp:CreatorTool>
<xmp:CreateDate>${iso}</xmp:CreateDate>
<xmp:ModifyDate>${iso}</xmp:ModifyDate>
<pdf:Producer>${PRODUCER}</pdf:Producer>
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`
}

/**
 * Write a single-page vector PDF. Every shape becomes an editable filled path
 * (non-zero winding, same as the SVG output).
 */
export function toPDF(doc: VectorDoc, out: OutputSettings, opts: PdfOptions = {}): Uint8Array {
  const { widthPt, heightPt, scale } = outputGeometry(doc, out)
  const title = opts.title ?? 'Vector image'
  const date = opts.date ?? new Date()
  const compress = opts.compress ?? true

  const contentRaw = strToU8(pdfContent(doc, scale))
  const content = compress ? zlibSync(contentRaw, { level: 6 }) : contentRaw
  const meta = strToU8(xmp(title, !!opts.illustrator, date))

  const W = numD(widthPt, 3)
  const H = numD(heightPt, 3)
  const objects: (string | [string, Uint8Array])[] = [
    '<< /Type /Catalog /Pages 2 0 R /Metadata 6 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /TrimBox [0 0 ${W} ${H}] /ArtBox [0 0 ${W} ${H}] /Resources << >> /Contents 4 0 R >>`,
    [`<< /Length ${content.length}${compress ? ' /Filter /FlateDecode' : ''} >>`, content],
    `<< /Title ${pdfString(title)} /Creator (${PRODUCER}) /Producer (${PRODUCER}) /CreationDate (${pdfDate(date)}) /ModDate (${pdfDate(date)}) >>`,
    [`<< /Type /Metadata /Subtype /XML /Length ${meta.length} >>`, meta],
  ]

  const chunks: Uint8Array[] = []
  let offset = 0
  const write = (data: string | Uint8Array) => {
    const bytes = typeof data === 'string' ? strToU8(data, true) : data
    chunks.push(bytes)
    offset += bytes.length
  }

  write('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
  const offsets: number[] = []
  objects.forEach((obj, i) => {
    offsets.push(offset)
    if (typeof obj === 'string') {
      write(`${i + 1} 0 obj\n${obj}\nendobj\n`)
    } else {
      write(`${i + 1} 0 obj\n${obj[0]}\nstream\n`)
      write(obj[1])
      write('\nendstream\nendobj\n')
    }
  })
  const xref = offset
  let table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) table += `${String(o).padStart(10, '0')} 00000 n \n`
  write(table)
  write(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  const result = new Uint8Array(offset)
  let pos = 0
  for (const c of chunks) {
    result.set(c, pos)
    pos += c.length
  }
  return result
}
