import { describe, expect, it } from 'vitest'
import { decodeTrace, docStats } from '../src/lib/tracer'
import { preprocess, quantize, removeBackground } from '../src/lib/preprocess'
import { BUILT_IN_PRESETS } from '../src/lib/settings'
import { BLUE, CLEAR, RED, WHITE, close, getTracer, makeImage, sampleScene } from './helpers'

const preset = (id: string) => BUILT_IN_PRESETS.find((p) => p.id === id)!.settings

describe('wasm tracer', () => {
  it('traces colour shapes with their colours', async () => {
    const t = await getTracer()
    const s = preset('illustration')
    const doc = decodeTrace(t.traceRaw(preprocess(sampleScene(), s), s))
    expect(doc.width).toBe(200)
    expect(doc.height).toBe(200)
    const colors = doc.shapes.map((sh) => [sh.r, sh.g, sh.b])
    expect(colors.some((c) => close(c, RED.slice(0, 3)))).toBe(true)
    expect(colors.some((c) => close(c, BLUE.slice(0, 3)))).toBe(true)
    // Splines: every spline subpath has 1 + 3n points.
    for (const sh of doc.shapes)
      for (const sp of sh.subpaths) if (sp.kind === 1) expect((sp.pts.length / 2 - 1) % 3).toBe(0)
    const stats = docStats(doc)
    expect(stats.shapes).toBe(doc.shapes.length)
    expect(stats.nodes).toBeGreaterThan(4)
  })

  it('traces black & white images as black shapes only', async () => {
    const t = await getTracer()
    const s = preset('lineart')
    const doc = decodeTrace(t.traceRaw(preprocess(sampleScene(), s), s))
    expect(doc.shapes.length).toBeGreaterThan(0)
    for (const sh of doc.shapes) expect([sh.r, sh.g, sh.b]).toEqual([0, 0, 0])
  })

  it('leaves transparent areas empty', async () => {
    const t = await getTracer()
    const s = preset('illustration')
    const doc = decodeTrace(t.traceRaw(preprocess(sampleScene(CLEAR), s), s))
    // No shape in the background colour of the keyed area.
    for (const sh of doc.shapes) expect(close([sh.r, sh.g, sh.b], [0, 0, 0], 5)).toBe(false)
    const colors = doc.shapes.map((sh) => [sh.r, sh.g, sh.b])
    expect(colors.some((c) => close(c, RED.slice(0, 3)))).toBe(true)
  })

  it('supports polygon and pixel curve modes and cut-out layering', async () => {
    const t = await getTracer()
    for (const curve of ['polygon', 'pixel'] as const) {
      const s = { ...preset('illustration'), curve, layering: 'cutout' as const }
      const doc = decodeTrace(t.traceRaw(preprocess(sampleScene(), s), s))
      expect(doc.shapes.length).toBeGreaterThan(0)
      for (const sh of doc.shapes) for (const sp of sh.subpaths) expect(sp.kind).toBe(0)
    }
  })

  it('can be called repeatedly (memory is reused)', async () => {
    const t = await getTracer()
    const s = preset('photo')
    for (let i = 0; i < 5; i++) {
      const doc = decodeTrace(t.traceRaw(preprocess(sampleScene(), s), s))
      expect(doc.shapes.length).toBeGreaterThan(0)
    }
  })
})

describe('preprocessing', () => {
  it('quantizes to at most k colours', () => {
    const img = makeImage(64, 64, (x, y) => [x * 4, y * 4, (x + y) * 2, 255])
    const palette = quantize(img, 6)
    expect(palette.length).toBeLessThanOrEqual(6)
    const seen = new Set<string>()
    for (let i = 0; i < img.data.length; i += 4) seen.add(`${img.data[i]},${img.data[i + 1]},${img.data[i + 2]}`)
    expect(seen.size).toBeLessThanOrEqual(6)
  })

  it('removes a border-connected background but keeps enclosed holes', () => {
    const img = sampleScene(WHITE)
    removeBackground(img, 20)
    const alpha = (x: number, y: number) => img.data[(y * 200 + x) * 4 + 3]
    expect(alpha(2, 2)).toBe(0) // background
    expect(alpha(100, 100)).toBe(255) // red disc
    expect(alpha(50, 150)).toBe(255) // white hole enclosed by the blue square
  })
})

describe('background and noise', () => {
  it('covers the whole canvas for opaque images (no rounded-off corners)', async () => {
    const t = await getTracer()
    const s = { ...preset('photo'), cornerThreshold: 180 }
    const doc = decodeTrace(t.traceRaw(preprocess(sampleScene(), s), s))
    const first = doc.shapes[0]
    expect(first.subpaths).toHaveLength(1)
    expect(Array.from(first.subpaths[0].pts)).toEqual([0, 0, 200, 0, 200, 200, 0, 200])
    expect(close([first.r, first.g, first.b], WHITE.slice(0, 3))).toBe(true)
  })

  it('median filter removes isolated noise but keeps edges', async () => {
    const { median3 } = await import('../src/lib/preprocess')
    const img = makeImage(9, 9, (x) => (x < 4.5 ? [0, 0, 0, 255] : [255, 255, 255, 255]))
    img.data.set([255, 255, 255, 255], (2 * 9 + 2) * 4) // speck in the black half
    median3(img)
    expect(img.data[(2 * 9 + 2) * 4]).toBe(0) // speck gone
    expect(img.data[(4 * 9 + 3) * 4]).toBe(0) // edge kept
    expect(img.data[(4 * 9 + 5) * 4]).toBe(255)
  })
})
