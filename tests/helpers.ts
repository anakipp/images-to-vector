import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Tracer, type RawImage } from '../src/lib/tracer'

let tracer: Promise<Tracer> | null = null
export function getTracer(): Promise<Tracer> {
  tracer ??= Tracer.fromBytes(readFileSync(new URL('../src/wasm/tracer.wasm', import.meta.url)))
  return tracer
}

type RGBA = [number, number, number, number]

/** Build a test image by evaluating `paint(x, y)` for every pixel. */
export function makeImage(w: number, h: number, paint: (x: number, y: number) => RGBA): RawImage {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) data.set(paint(x + 0.5, y + 0.5), (y * w + x) * 4)
  return { data, width: w, height: h }
}

export const WHITE: RGBA = [255, 255, 255, 255]
export const RED: RGBA = [220, 30, 40, 255]
export const BLUE: RGBA = [30, 60, 200, 255]
export const CLEAR: RGBA = [0, 0, 0, 0]

/**
 * 200×200: white background, red disc (centre 100,100 r 50), blue square
 * (20..80, 120..180) with a white square hole (40..60, 140..160).
 */
export function sampleScene(bg: RGBA = WHITE): RawImage {
  return makeImage(200, 200, (x, y) => {
    if ((x - 100) ** 2 + (y - 100) ** 2 < 50 ** 2) return RED
    if (x >= 20 && x < 80 && y >= 120 && y < 180) {
      if (x >= 40 && x < 60 && y >= 140 && y < 160) return bg
      return BLUE
    }
    return bg
  })
}

export function hasGhostscript(): boolean {
  try {
    execFileSync('gs', ['--version'])
    return true
  } catch {
    return false
  }
}

/** Render a PDF/EPS file with Ghostscript at 72 dpi and return its pixels. */
export function renderWithGhostscript(
  bytes: Uint8Array,
  ext: string,
): { width: number; height: number; px: (x: number, y: number) => [number, number, number] } {
  const dir = mkdtempSync(join(tmpdir(), 'i2v-'))
  try {
    const input = join(dir, `in.${ext}`)
    const output = join(dir, 'out.ppm')
    writeFileSync(input, bytes)
    const args = ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=ppmraw', '-r72', `-sOutputFile=${output}`]
    if (ext === 'eps') args.push('-dEPSCrop')
    args.push(input)
    execFileSync('gs', args)
    return parsePPM(readFileSync(output))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function parsePPM(buf: Buffer) {
  // Header: P6 <ws> width <ws> height <ws> maxval <single ws> data
  const tokens: string[] = []
  let i = 0
  while (tokens.length < 4) {
    while (/\s/.test(String.fromCharCode(buf[i]))) i++
    if (buf[i] === 0x23) {
      while (buf[i] !== 0x0a) i++
      continue
    }
    let t = ''
    while (!/\s/.test(String.fromCharCode(buf[i]))) t += String.fromCharCode(buf[i++])
    tokens.push(t)
  }
  i++
  const width = Number(tokens[1])
  const height = Number(tokens[2])
  const data = buf.subarray(i)
  return {
    width,
    height,
    px: (x: number, y: number): [number, number, number] => {
      const o = (y * width + x) * 3
      return [data[o], data[o + 1], data[o + 2]]
    },
  }
}

export function close(a: number[], b: number[], tol = 12): boolean {
  return a.every((v, i) => Math.abs(v - b[i]) <= tol)
}
