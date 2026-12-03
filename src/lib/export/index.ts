import { zipSync, strToU8 } from 'fflate'
import type { ExportFormat, OutputSettings, VectorDoc } from '../types'
import { baseName } from './common'
import { toEPS } from './eps'
import { toPDF } from './pdf'
import { toSVG } from './svg'

export { baseName, outputGeometry } from './common'
export { toSVG, toPreviewSVG } from './svg'
export { toPDF } from './pdf'
export { toEPS } from './eps'

export const FORMAT_INFO: Record<ExportFormat, { label: string; mime: string; ext: string; hint: string }> = {
  svg: { label: 'SVG', mime: 'image/svg+xml', ext: 'svg', hint: 'Web, Figma, Cricut, any vector app' },
  pdf: { label: 'PDF', mime: 'application/pdf', ext: 'pdf', hint: 'Print, sharing, any vector app' },
  ai: { label: 'AI', mime: 'application/postscript', ext: 'ai', hint: 'Illustrator, Affinity, Inkscape' },
  eps: { label: 'EPS', mime: 'application/postscript', ext: 'eps', hint: 'Older design and print workflows' },
}

/**
 * Produce the file bytes for one format.
 *
 * The .ai file is PDF-compatible (the structure Illustrator itself has used
 * since CS): Illustrator, Affinity Designer/Publisher, Inkscape and CorelDRAW
 * open it with fully editable paths.
 */
export function exportBytes(
  doc: VectorDoc,
  format: ExportFormat,
  out: OutputSettings,
  title: string,
): Uint8Array {
  switch (format) {
    case 'svg':
      return strToU8(toSVG(doc, out, title))
    case 'pdf':
      return toPDF(doc, out, { title })
    case 'ai':
      return toPDF(doc, out, { title, illustrator: true })
    case 'eps':
      return strToU8(toEPS(doc, out, title))
  }
}

export function exportBlob(doc: VectorDoc, format: ExportFormat, out: OutputSettings, title: string): Blob {
  return new Blob([exportBytes(doc, format, out, title) as BlobPart], { type: FORMAT_INFO[format].mime })
}

/** Bundle several documents and formats into one ZIP. */
export function exportZip(
  items: { name: string; doc: VectorDoc }[],
  formats: ExportFormat[],
  out: OutputSettings,
): Uint8Array {
  const files: Record<string, Uint8Array> = {}
  const used = new Set<string>()
  for (const { name, doc } of items) {
    const stem = baseName(name)
    let unique = stem
    for (let i = 2; used.has(unique.toLowerCase()); i++) unique = `${stem}-${i}`
    used.add(unique.toLowerCase())
    for (const f of formats) {
      files[`${unique}.${FORMAT_INFO[f].ext}`] = exportBytes(doc, f, out, stem)
    }
  }
  // PDF/AI content is already compressed; light compression keeps it fast.
  return zipSync(files, { level: 1 })
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
