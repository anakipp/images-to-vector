/// <reference lib="webworker" />
import wasmUrl from '../wasm/tracer.wasm?url'
import { Tracer, type RawImage } from '../lib/tracer'
import { preprocess } from '../lib/preprocess'
import type { TraceSettings } from '../lib/types'

export interface TraceRequest {
  id: number
  /** Either the image file (decoded here) or pixels decoded on the main thread. */
  source: Blob | (RawImage & { sourceWidth: number; sourceHeight: number })
  settings: TraceSettings
}

export type TraceResponse =
  | { id: number; ok: true; buffer: Float32Array; sourceWidth: number; sourceHeight: number; ms: number }
  | { id: number; ok: false; error: string }

let tracer: Promise<Tracer> | null = null
function getTracer(): Promise<Tracer> {
  tracer ??= (async () => {
    const res = await fetch(wasmUrl)
    if (!res.ok) throw new Error(`Could not load the tracing engine (${res.status})`)
    try {
      return await Tracer.fromModule(await WebAssembly.compileStreaming(res.clone()))
    } catch {
      return Tracer.fromBytes(await res.arrayBuffer())
    }
  })()
  tracer.catch(() => (tracer = null))
  return tracer
}

/** Decode and downscale (in halving steps for quality) to fit `maxSize`. */
async function decode(blob: Blob, maxSize: number) {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(blob)
  } catch {
    throw new Error("Can't read this image. Try PNG, JPG, WebP, GIF or BMP.")
  }
  const sourceWidth = bitmap.width
  const sourceHeight = bitmap.height
  const ratio = Math.min(1, maxSize / Math.max(sourceWidth, sourceHeight))
  const tw = Math.max(1, Math.round(sourceWidth * ratio))
  const th = Math.max(1, Math.round(sourceHeight * ratio))

  let src: CanvasImageSource = bitmap
  let w = sourceWidth
  let h = sourceHeight
  while (w / 2 >= tw && h / 2 >= th) {
    const step = new OffscreenCanvas(Math.round(w / 2), Math.round(h / 2))
    const sctx = step.getContext('2d')!
    sctx.imageSmoothingQuality = 'high'
    sctx.drawImage(src, 0, 0, step.width, step.height)
    src = step
    w = step.width
    h = step.height
  }
  const canvas = new OffscreenCanvas(tw, th)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, tw, th)
  bitmap.close()
  const data = ctx.getImageData(0, 0, tw, th)
  return { data: data.data, width: tw, height: th, sourceWidth, sourceHeight }
}

async function handle(req: TraceRequest): Promise<TraceResponse> {
  const started = performance.now()
  try {
    const img =
      req.source instanceof Blob ? await decode(req.source, req.settings.maxSize) : req.source
    const t = await getTracer()
    preprocess(img, req.settings)
    let buffer: Float32Array
    try {
      buffer = t.traceRaw(img, req.settings)
    } catch (err) {
      // A trap leaves the wasm instance unusable; start fresh next time.
      tracer = null
      throw err
    }
    return {
      id: req.id,
      ok: true,
      buffer,
      sourceWidth: img.sourceWidth,
      sourceHeight: img.sourceHeight,
      ms: performance.now() - started,
    }
  } catch (err) {
    return { id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

// Process one request at a time.
let chain: Promise<unknown> = Promise.resolve()
self.onmessage = (e: MessageEvent<TraceRequest>) => {
  chain = chain.then(async () => {
    const res = await handle(e.data)
    if (res.ok) (self as DedicatedWorkerGlobalScope).postMessage(res, [res.buffer.buffer])
    else (self as DedicatedWorkerGlobalScope).postMessage(res)
  })
}
