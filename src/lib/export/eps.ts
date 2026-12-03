import type { OutputSettings, VectorDoc } from '../types'
import { numD, outputGeometry, postfixPath } from './common'

/** PostScript-safe ASCII for DSC comments. */
function ascii(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, '_').replace(/[()\\]/g, '_')
}

/**
 * Write an EPS (EPSF-3.0, PostScript Level 2) file with one filled path per
 * shape. Opens in Illustrator, Affinity Designer, Inkscape, CorelDRAW, etc.
 */
export function toEPS(doc: VectorDoc, out: OutputSettings, title = 'Vector image', date = new Date()): string {
  const { widthPt, heightPt, scale } = outputGeometry(doc, out)
  const lines: string[] = [
    '%!PS-Adobe-3.0 EPSF-3.0',
    `%%BoundingBox: 0 0 ${Math.ceil(widthPt)} ${Math.ceil(heightPt)}`,
    `%%HiResBoundingBox: 0 0 ${numD(widthPt, 3)} ${numD(heightPt, 3)}`,
    `%%Title: ${ascii(title)}`,
    '%%Creator: Image to Vector',
    `%%CreationDate: ${date.toISOString()}`,
    '%%LanguageLevel: 2',
    '%%DocumentData: Clean7Bit',
    '%%Pages: 1',
    '%%EndComments',
    '%%BeginProlog',
    '/I2Vdict 12 dict def',
    'I2Vdict begin',
    '/m {moveto} bind def',
    '/l {lineto} bind def',
    '/c {curveto} bind def',
    '/h {closepath} bind def',
    '/f {fill} bind def',
    '/n {newpath} bind def',
    '/rg {setrgbcolor} bind def',
    'end',
    '%%EndProlog',
    '%%Page: 1 1',
    'I2Vdict begin',
    'gsave',
    // Flip y so traced pixel coordinates can be used directly.
    `0 ${numD(heightPt, 4)} translate ${numD(scale, 6)} ${numD(-scale, 6)} scale`,
  ]
  let last = ''
  for (const sh of doc.shapes) {
    if (sh.subpaths.length === 0) continue
    const color = `${numD(sh.r / 255, 3)} ${numD(sh.g / 255, 3)} ${numD(sh.b / 255, 3)} rg`
    if (color !== last) {
      lines.push(color)
      last = color
    }
    lines.push('n')
    for (const sp of sh.subpaths) postfixPath(sp, lines)
    lines.push('f')
  }
  lines.push('grestore', 'end', 'showpage', '%%Trailer', '%%EOF', '')
  return lines.join('\n')
}
