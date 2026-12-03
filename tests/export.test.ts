import { describe, expect, it } from 'vitest'
import { unzipSync, strFromU8, unzlibSync } from 'fflate'
import { decodeTrace } from '../src/lib/tracer'
import { preprocess } from '../src/lib/preprocess'
import { BUILT_IN_PRESETS, DEFAULT_OUTPUT, sanitizeOutput, sanitizeTrace, presetsFromJSON, presetsToJSON } from '../src/lib/settings'
import { exportBytes, exportZip, outputGeometry, toEPS, toPDF, toSVG } from '../src/lib/export'
import type { OutputSettings, VectorDoc } from '../src/lib/types'
import { BLUE, RED, close, getTracer, hasGhostscript, renderWithGhostscript, sampleScene } from './helpers'

async function sampleDoc(): Promise<VectorDoc> {
  const t = await getTracer()
  const s = BUILT_IN_PRESETS.find((p) => p.id === 'illustration')!.settings
  return decodeTrace(t.traceRaw(preprocess(sampleScene(), s), s))
}

const original: OutputSettings = { ...DEFAULT_OUTPUT, sizeMode: 'original' }

/** Checks the colour at known points of the sample scene (in 72 dpi pixels). */
function expectScene(px: (x: number, y: number) => [number, number, number], scale = 1) {
  const at = (x: number, y: number) => px(Math.round(x * scale), Math.round(y * scale))
  expect(close(at(100, 100), RED.slice(0, 3))).toBe(true)
  expect(close(at(30, 130), BLUE.slice(0, 3))).toBe(true)
  expect(close(at(50, 150), [255, 255, 255])).toBe(true) // hole stays empty
  expect(close(at(180, 20), [255, 255, 255])).toBe(true)
}

describe('PDF / AI export', () => {
  it('writes a structurally valid PDF with correct xref offsets', async () => {
    const doc = await sampleDoc()
    const bytes = toPDF(doc, original, { title: 'Test (1)' })
    const text = new TextDecoder('latin1').decode(bytes)
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    const startxref = Number(/startxref\n(\d+)/.exec(text)![1])
    expect(text.slice(startxref, startxref + 4)).toBe('xref')
    const entries = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]))
    expect(entries.length).toBe(6)
    entries.forEach((off, i) => expect(text.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`))
    expect(text).toContain('/MediaBox [0 0 200 200]')
    expect(text).toContain('/Title (Test \\(1\\))')
  })

  it('uses vector path operators only (no images)', async () => {
    const doc = await sampleDoc()
    const bytes = toPDF(doc, original, { compress: false })
    const text = new TextDecoder('latin1').decode(bytes)
    expect(text).not.toMatch(/\/Image|\/XObject|BI\b/)
    expect(text).toMatch(/ c\n/)
    expect(text).toMatch(/\nf\n/)
  })

  it('compressed content decompresses to the same operators', async () => {
    const doc = await sampleDoc()
    const raw = new TextDecoder('latin1').decode(toPDF(doc, original, { compress: false }))
    const zipped = toPDF(doc, original)
    const text = new TextDecoder('latin1').decode(zipped)
    const m = /4 0 obj\n<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/.exec(text)!
    const start = m.index + m[0].length
    const content = strFromU8(unzlibSync(zipped.subarray(start, start + Number(m[1]))))
    expect(raw).toContain(content)
  })

  it('marks .ai files as Illustrator documents', async () => {
    const doc = await sampleDoc()
    const text = new TextDecoder('latin1').decode(exportBytes(doc, 'ai', original, 'logo'))
    expect(text.startsWith('%PDF-')).toBe(true)
    expect(text).toContain('<dc:format>application/vnd.adobe.illustrator</dc:format>')
  })

  it('scales the page to a custom size', async () => {
    const doc = await sampleDoc()
    const out: OutputSettings = { ...original, sizeMode: 'custom', width: 100, unit: 'mm' }
    const g = outputGeometry(doc, out)
    expect(g.widthPt).toBeCloseTo(283.465, 2)
    expect(g.heightPt).toBeCloseTo(283.465, 2)
    const text = new TextDecoder('latin1').decode(toPDF(doc, out))
    expect(text).toContain('/MediaBox [0 0 283.465 283.465]')
  })

  it.skipIf(!hasGhostscript())('renders correctly (PDF, AI)', async () => {
    const doc = await sampleDoc()
    for (const fmt of ['pdf', 'ai'] as const) {
      const r = renderWithGhostscript(exportBytes(doc, fmt, original, 'x'), 'pdf')
      expect([r.width, r.height]).toEqual([200, 200])
      expectScene(r.px)
    }
    const big = renderWithGhostscript(
      toPDF(doc, { ...original, sizeMode: 'custom', width: 400, unit: 'pt' }),
      'pdf',
    )
    expect([big.width, big.height]).toEqual([400, 400])
    expectScene(big.px, 2)
  })
})

describe('EPS export', () => {
  it('has DSC header and bounding box', async () => {
    const doc = await sampleDoc()
    const eps = toEPS(doc, original, 'Café (logo)')
    expect(eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0\n')).toBe(true)
    expect(eps).toContain('%%BoundingBox: 0 0 200 200')
    expect(eps).toContain('%%Title: Caf_ _logo_')
    expect(/^[\x09\x0a\x20-\x7e]*$/.test(eps)).toBe(true) // clean 7-bit
  })

  it.skipIf(!hasGhostscript())('renders correctly', async () => {
    const doc = await sampleDoc()
    const r = renderWithGhostscript(new TextEncoder().encode(toEPS(doc, original)), 'eps')
    expect([r.width, r.height]).toEqual([200, 200])
    expectScene(r.px)
  })
})

describe('SVG export', () => {
  it('writes paths with fills and physical size', async () => {
    const doc = await sampleDoc()
    const svg = toSVG(doc, { ...original, sizeMode: 'custom', width: 50, unit: 'mm' }, 'a<b')
    expect(svg).toContain('width="50mm" height="50mm" viewBox="0 0 200 200"')
    expect(svg).toContain('<title>a&#60;b</title>')
    expect(svg).toMatch(/<path fill="#[0-9a-f]{6}" d="M[^"]+Z"\/>/)
    expect(svg).not.toContain('NaN')
  })
})

describe('batch ZIP', () => {
  it('contains every file in every chosen format with unique names', async () => {
    const doc = await sampleDoc()
    const zip = exportZip(
      [
        { name: 'cat.png', doc },
        { name: 'cat.jpg', doc },
        { name: 'dog.webp', doc },
      ],
      ['svg', 'ai', 'eps'],
      original,
    )
    const files = Object.keys(unzipSync(zip)).sort()
    expect(files).toEqual(
      ['cat-2.ai', 'cat-2.eps', 'cat-2.svg', 'cat.ai', 'cat.eps', 'cat.svg', 'dog.ai', 'dog.eps', 'dog.svg'].sort(),
    )
  })
})

describe('settings', () => {
  it('sanitizes bad saved data', () => {
    const s = sanitizeTrace({ mode: 'nope', colors: 999, cornerThreshold: -5, maxSize: 'x' })
    expect(s.mode).toBe('color')
    expect(s.colors).toBe(64)
    expect(s.cornerThreshold).toBe(0)
    expect(s.maxSize).toBe(2000)
    const o = sanitizeOutput({ unit: 'furlong', zipFormats: ['svg', 'exe'] })
    expect(o.unit).toBe('mm')
    expect(o.zipFormats).toEqual(['svg'])
  })

  it('round-trips presets through a settings file', () => {
    const json = presetsToJSON([{ id: 'a', name: 'Mine', description: '', settings: BUILT_IN_PRESETS[0].settings }])
    const back = presetsFromJSON(json)
    expect(back).toHaveLength(1)
    expect(back[0].name).toBe('Mine')
    expect(back[0].settings).toEqual(BUILT_IN_PRESETS[0].settings)
    expect(() => presetsFromJSON('{}')).toThrow()
  })
})
