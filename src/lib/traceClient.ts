import type { TraceRequest, TraceResponse } from '../workers/trace.worker'
import { decodeTrace } from './tracer'
import type { TraceSettings, VectorDoc } from './types'

export class CancelledError extends Error {
  constructor() {
    super('cancelled')
  }
}

interface Pending {
  resolve: (r: { doc: VectorDoc; ms: number }) => void
  reject: (e: Error) => void
}

const canDecodeInWorker = typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined'

/** Main-thread decode for browsers without OffscreenCanvas. */
async function decodeOnMainThread(file: Blob, maxSize: number) {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode().catch(() => {
      throw new Error("Can't read this image. Try PNG, JPG, WebP, GIF or BMP.")
    })
    const sourceWidth = img.naturalWidth
    const sourceHeight = img.naturalHeight
    const ratio = Math.min(1, maxSize / Math.max(sourceWidth, sourceHeight))
    const width = Math.max(1, Math.round(sourceWidth * ratio))
    const height = Math.max(1, Math.round(sourceHeight * ratio))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, width, height)
    return { data: ctx.getImageData(0, 0, width, height).data, width, height, sourceWidth, sourceHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Runs tracing jobs in a Web Worker; `cancelAll` aborts work in progress. */
export class TraceClient {
  private worker: Worker
  private pending = new Map<number, Pending>()
  private nextId = 1

  constructor() {
    this.worker = this.spawn()
  }

  private spawn(): Worker {
    const w = new Worker(new URL('../workers/trace.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<TraceResponse>) => {
      const res = e.data
      const p = this.pending.get(res.id)
      if (!p) return
      this.pending.delete(res.id)
      if (res.ok) p.resolve({ doc: decodeTrace(res.buffer, res.sourceWidth, res.sourceHeight), ms: res.ms })
      else p.reject(new Error(res.error))
    }
    w.onerror = (e) => {
      const err = new Error(e.message || 'The tracing engine crashed')
      for (const p of this.pending.values()) p.reject(err)
      this.pending.clear()
      this.worker.terminate()
      this.worker = this.spawn()
    }
    return w
  }

  async trace(file: Blob, settings: TraceSettings): Promise<{ doc: VectorDoc; ms: number }> {
    const id = this.nextId++
    let source: TraceRequest['source'] = file
    if (!canDecodeInWorker) source = await decodeOnMainThread(file, settings.maxSize)
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      const req: TraceRequest = { id, source, settings }
      this.worker.postMessage(req)
    })
  }

  /** Stop the current job immediately (the worker is replaced). */
  cancelAll(): void {
    this.worker.terminate()
    for (const p of this.pending.values()) p.reject(new CancelledError())
    this.pending.clear()
    this.worker = this.spawn()
  }

  dispose(): void {
    this.worker.terminate()
    this.pending.clear()
  }
}
