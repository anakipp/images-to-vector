import type { OutputSettings, SizeUnit, Subpath, VectorDoc } from '../types'

/** Points per unit. `px` follows Illustrator's convention of 1 px = 1 pt. */
export const PT_PER_UNIT: Record<SizeUnit, number> = {
  pt: 1,
  px: 1,
  in: 72,
  mm: 72 / 25.4,
  cm: 72 / 2.54,
}

export interface OutputGeometry {
  /** Page size in points. */
  widthPt: number
  heightPt: number
  /** Points per traced pixel. */
  scale: number
}

export function outputGeometry(doc: VectorDoc, out: OutputSettings): OutputGeometry {
  const widthPt =
    out.sizeMode === 'custom' && out.width > 0
      ? out.width * PT_PER_UNIT[out.unit]
      : doc.sourceWidth
  const scale = widthPt / doc.width
  return { widthPt, heightPt: doc.height * scale, scale }
}

/** Round to 2 decimals and print without trailing zeros. */
export function num(v: number): string {
  const r = Math.round(v * 100) / 100
  return r === 0 ? '0' : String(r)
}

/** Round to `d` decimals (used for page sizes and colours). */
export function numD(v: number, d: number): string {
  const f = 10 ** d
  const r = Math.round(v * f) / f
  return r === 0 ? '0' : String(r)
}

/**
 * Append one closed subpath using PDF/PostScript postfix operators
 * (`x y m`, `x y l`, `x1 y1 x2 y2 x y c`, `h`). PDF content streams and the
 * EPS prolog in eps.ts use the same names.
 */
export function postfixPath(sp: Subpath, out: string[]): void {
  const p = sp.pts
  const n = p.length / 2
  if (n < 2) return
  out.push(`${num(p[0])} ${num(p[1])} m`)
  if (sp.kind === 1) {
    for (let i = 1; i + 2 < n; i += 3) {
      const o = i * 2
      out.push(
        `${num(p[o])} ${num(p[o + 1])} ${num(p[o + 2])} ${num(p[o + 3])} ${num(p[o + 4])} ${num(p[o + 5])} c`,
      )
    }
  } else {
    const last = p[(n - 1) * 2] === p[0] && p[(n - 1) * 2 + 1] === p[1] ? n - 1 : n
    for (let i = 1; i < last; i++) out.push(`${num(p[i * 2])} ${num(p[i * 2 + 1])} l`)
  }
  out.push('h')
}

/** SVG path data for one closed subpath (absolute commands). */
export function svgPathData(sp: Subpath): string {
  const p = sp.pts
  const n = p.length / 2
  if (n < 2) return ''
  let s = `M${num(p[0])} ${num(p[1])}`
  if (sp.kind === 1) {
    for (let i = 1; i + 2 < n; i += 3) {
      const o = i * 2
      s += `C${num(p[o])} ${num(p[o + 1])} ${num(p[o + 2])} ${num(p[o + 3])} ${num(p[o + 4])} ${num(p[o + 5])}`
    }
  } else {
    const last = p[(n - 1) * 2] === p[0] && p[(n - 1) * 2 + 1] === p[1] ? n - 1 : n
    for (let i = 1; i < last; i++) s += `L${num(p[i * 2])} ${num(p[i * 2 + 1])}`
  }
  return s + 'Z'
}

export function hex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
}

/** File name without extension, safe for downloads and ZIP entries. */
export function baseName(name: string): string {
  const stem = name.replace(/\.[^.]+$/, '')
  const safe = stem.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim()
  return safe || 'image'
}
