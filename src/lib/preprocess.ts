import type { RawImage } from './tracer'
import type { TraceSettings } from './types'

/**
 * Prepare pixels for the tracer according to the settings. Mutates and
 * returns `img`.
 */
export function preprocess(img: RawImage, s: TraceSettings): RawImage {
  for (let i = 0; i < s.denoise; i++) median3(img)
  if (s.mode === 'bw') {
    toBlackAndWhite(img, s.threshold)
    return img
  }
  if (s.removeBackground) removeBackground(img, s.bgTolerance)
  if (s.colors > 0) quantize(img, s.colors)
  return img
}

/**
 * 3×3 median filter on the RGB channels (alpha untouched). Removes sensor noise
 * and JPEG speckle while keeping edges, which makes photo tracing much faster
 * and cleaner. Uses the column-sort trick: median9 = med3(max(lows),
 * med3(mids), min(highs)) over three sorted columns.
 */
export function median3(img: RawImage): void {
  const { width: w, height: h, data: d } = img
  if (w < 3 || h < 3) return
  const src = d.slice()
  const lo = new Uint8Array(w)
  const mi = new Uint8Array(w)
  const hi = new Uint8Array(w)
  for (let c = 0; c < 3; c++) {
    for (let y = 1; y < h - 1; y++) {
      const r0 = (y - 1) * w
      const r1 = y * w
      const r2 = (y + 1) * w
      // Sort each column (3 vertically adjacent pixels) once.
      for (let x = 0; x < w; x++) {
        let a = src[(r0 + x) * 4 + c]
        let b = src[(r1 + x) * 4 + c]
        let e = src[(r2 + x) * 4 + c]
        let t: number
        if (a > b) { t = a; a = b; b = t }
        if (b > e) { t = b; b = e; e = t }
        if (a > b) { t = a; a = b; b = t }
        lo[x] = a
        mi[x] = b
        hi[x] = e
      }
      for (let x = 1; x < w - 1; x++) {
        const maxLo = Math.max(lo[x - 1], lo[x], lo[x + 1])
        const minHi = Math.min(hi[x - 1], hi[x], hi[x + 1])
        const m0 = mi[x - 1]
        const m1 = mi[x]
        const m2 = mi[x + 1]
        const medMid = Math.max(Math.min(m0, m1), Math.min(Math.max(m0, m1), m2))
        d[(r1 + x) * 4 + c] = Math.max(Math.min(maxLo, medMid), Math.min(Math.max(maxLo, medMid), minHi))
      }
    }
  }
}

/** Composite onto white, then threshold the luminance to pure black/white. */
export function toBlackAndWhite(img: RawImage, threshold: number): void {
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    const v = a * lum + (1 - a) * 255 < threshold ? 0 : 255
    d[i] = d[i + 1] = d[i + 2] = v
    d[i + 3] = 255
  }
}

/**
 * Detect the dominant colour along the image border and make every pixel
 * connected to the border with a similar colour transparent (flood fill).
 */
export function removeBackground(img: RawImage, tolerance: number): void {
  const { width: w, height: h, data: d } = img
  if (w === 0 || h === 0) return
  const bg = dominantBorderColor(img)
  if (!bg) return
  // tolerance 0–100 maps onto an RGB distance of 0–160.
  const maxDist = (Math.max(0, Math.min(100, tolerance)) / 100) * 160
  const maxDist2 = maxDist * maxDist
  const matches = (p: number) => {
    const o = p * 4
    if (d[o + 3] < 128) return true
    const dr = d[o] - bg[0]
    const dg = d[o + 1] - bg[1]
    const db = d[o + 2] - bg[2]
    return dr * dr + dg * dg + db * db <= maxDist2
  }
  const visited = new Uint8Array(w * h)
  const stack: number[] = []
  const push = (p: number) => {
    if (!visited[p] && matches(p)) {
      visited[p] = 1
      stack.push(p)
    }
  }
  for (let x = 0; x < w; x++) {
    push(x)
    push((h - 1) * w + x)
  }
  for (let y = 0; y < h; y++) {
    push(y * w)
    push(y * w + w - 1)
  }
  while (stack.length) {
    const p = stack.pop()!
    d[p * 4 + 3] = 0
    const x = p % w
    if (x > 0) push(p - 1)
    if (x < w - 1) push(p + 1)
    if (p >= w) push(p - w)
    if (p < w * (h - 1)) push(p + w)
  }
}

function dominantBorderColor(img: RawImage): [number, number, number] | null {
  const { width: w, height: h, data: d } = img
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>()
  let opaque = 0
  const add = (p: number) => {
    const o = p * 4
    if (d[o + 3] < 128) return
    opaque++
    const key = ((d[o] >> 4) << 8) | ((d[o + 1] >> 4) << 4) | (d[o + 2] >> 4)
    const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 }
    bucket.n++
    bucket.r += d[o]
    bucket.g += d[o + 1]
    bucket.b += d[o + 2]
    buckets.set(key, bucket)
  }
  for (let x = 0; x < w; x++) {
    add(x)
    add((h - 1) * w + x)
  }
  for (let y = 1; y < h - 1; y++) {
    add(y * w)
    add(y * w + w - 1)
  }
  if (opaque === 0) return null
  let best: { n: number; r: number; g: number; b: number } | null = null
  for (const b of buckets.values()) if (!best || b.n > best.n) best = b
  if (!best) return null
  return [best.r / best.n, best.g / best.n, best.b / best.n]
}

/** Small deterministic PRNG so results are reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Reduce opaque pixels to at most `k` colours with k-means (k-means++ seeding
 * on a sample of pixels). Returns the palette that was used.
 */
export function quantize(img: RawImage, k: number): number[][] {
  const d = img.data
  const n = d.length / 4
  const opaqueIdx: number[] = []
  const step = Math.max(1, Math.floor(n / 40000))
  for (let p = 0; p < n; p += step) if (d[p * 4 + 3] >= 128) opaqueIdx.push(p)
  if (opaqueIdx.length === 0) return []

  const sample = new Float32Array(opaqueIdx.length * 3)
  opaqueIdx.forEach((p, i) => {
    sample[i * 3] = d[p * 4]
    sample[i * 3 + 1] = d[p * 4 + 1]
    sample[i * 3 + 2] = d[p * 4 + 2]
  })
  const m = opaqueIdx.length
  k = Math.max(1, Math.min(k, m))
  const rand = mulberry32(12345)

  // k-means++ seeding.
  const centers: number[][] = []
  const first = Math.floor(rand() * m)
  centers.push([sample[first * 3], sample[first * 3 + 1], sample[first * 3 + 2]])
  const dist = new Float32Array(m).fill(Infinity)
  while (centers.length < k) {
    const c = centers[centers.length - 1]
    let total = 0
    for (let i = 0; i < m; i++) {
      const dr = sample[i * 3] - c[0]
      const dg = sample[i * 3 + 1] - c[1]
      const db = sample[i * 3 + 2] - c[2]
      const dd = dr * dr + dg * dg + db * db
      if (dd < dist[i]) dist[i] = dd
      total += dist[i]
    }
    if (total === 0) break // fewer distinct colours than k
    let target = rand() * total
    let pick = 0
    for (; pick < m - 1; pick++) {
      target -= dist[pick]
      if (target <= 0) break
    }
    centers.push([sample[pick * 3], sample[pick * 3 + 1], sample[pick * 3 + 2]])
  }

  // Lloyd iterations on the sample.
  const kk = centers.length
  const assign = new Int32Array(m)
  for (let iter = 0; iter < 12; iter++) {
    const sums = new Float64Array(kk * 4)
    let moved = false
    for (let i = 0; i < m; i++) {
      const c = nearest(centers, sample[i * 3], sample[i * 3 + 1], sample[i * 3 + 2])
      if (c !== assign[i]) moved = true
      assign[i] = c
      sums[c * 4] += sample[i * 3]
      sums[c * 4 + 1] += sample[i * 3 + 1]
      sums[c * 4 + 2] += sample[i * 3 + 2]
      sums[c * 4 + 3]++
    }
    for (let c = 0; c < kk; c++) {
      const cnt = sums[c * 4 + 3]
      if (cnt > 0) centers[c] = [sums[c * 4] / cnt, sums[c * 4 + 1] / cnt, sums[c * 4 + 2] / cnt]
    }
    if (!moved && iter > 0) break
  }

  const palette = centers.map((c) => c.map((v) => Math.round(v)))
  // Map every opaque pixel to its nearest palette colour (cached per colour).
  const cache = new Map<number, number>()
  for (let p = 0; p < n; p++) {
    const o = p * 4
    if (d[o + 3] < 128) continue
    const key = (d[o] << 16) | (d[o + 1] << 8) | d[o + 2]
    let c = cache.get(key)
    if (c === undefined) {
      c = nearest(palette, d[o], d[o + 1], d[o + 2])
      cache.set(key, c)
    }
    d[o] = palette[c][0]
    d[o + 1] = palette[c][1]
    d[o + 2] = palette[c][2]
    d[o + 3] = 255
  }
  return palette
}

function nearest(centers: number[][], r: number, g: number, b: number): number {
  let best = 0
  let bestD = Infinity
  for (let c = 0; c < centers.length; c++) {
    const dr = r - centers[c][0]
    const dg = g - centers[c][1]
    const db = b - centers[c][2]
    const dd = dr * dr + dg * dg + db * db
    if (dd < bestD) {
      bestD = dd
      best = c
    }
  }
  return best
}
