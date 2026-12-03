import type { OutputSettings, VectorDoc } from '../types'
import { hex, numD, outputGeometry, svgPathData } from './common'

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

/** Preview SVG: viewBox in traced pixels, no physical size. */
export function toPreviewSVG(doc: VectorDoc): string {
  return buildSVG(doc, `width="${doc.width}" height="${doc.height}"`)
}

export function toSVG(doc: VectorDoc, out: OutputSettings, title?: string): string {
  let size: string
  if (out.sizeMode === 'custom' && out.width > 0) {
    const h = (out.width * doc.height) / doc.width
    const unit = out.unit === 'px' ? '' : out.unit
    size = `width="${numD(out.width, 3)}${unit}" height="${numD(h, 3)}${unit}"`
  } else {
    const g = outputGeometry(doc, out)
    size = `width="${numD(g.widthPt, 3)}" height="${numD(g.heightPt, 3)}"`
  }
  return buildSVG(doc, size, title)
}

function buildSVG(doc: VectorDoc, sizeAttrs: string, title?: string): string {
  const parts: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" ${sizeAttrs} viewBox="0 0 ${doc.width} ${doc.height}">`,
  ]
  if (title) parts.push(`<title>${escapeXml(title)}</title>`)
  for (const sh of doc.shapes) {
    let d = ''
    for (const sp of sh.subpaths) d += svgPathData(sp)
    if (d) parts.push(`<path fill="${hex(sh.r, sh.g, sh.b)}" d="${d}"/>`)
  }
  parts.push('</svg>', '')
  return parts.join('\n')
}
