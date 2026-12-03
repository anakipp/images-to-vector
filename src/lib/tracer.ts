import type { Shape, Subpath, TraceSettings, VectorDoc } from './types'

interface TracerExports {
  memory: WebAssembly.Memory
  alloc(len: number): number
  trace(
    ptr: number,
    width: number,
    height: number,
    binary: number,
    cutout: number,
    filterSpeckle: number,
    colorPrecision: number,
    layerDifference: number,
    mode: number,
    cornerThreshold: number,
    lengthThreshold: number,
    maxIterations: number,
    spliceThreshold: number,
  ): number
  result_ptr(): number
  result_len(): number
  error_ptr(): number
  error_len(): number
  clear_result(): void
}

export interface RawImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** Thin wrapper over the VTracer WebAssembly module (see tracer-wasm/). */
export class Tracer {
  private constructor(private ex: TracerExports) {}

  static async fromBytes(bytes: BufferSource): Promise<Tracer> {
    const { instance } = await WebAssembly.instantiate(bytes, {})
    return new Tracer(instance.exports as unknown as TracerExports)
  }

  static async fromModule(module: WebAssembly.Module): Promise<Tracer> {
    const instance = await WebAssembly.instantiate(module, {})
    return new Tracer(instance.exports as unknown as TracerExports)
  }

  /**
   * Trace an already pre-processed image. Returns the raw encoded result
   * (see `decodeTrace`), copied out of wasm memory so it can be transferred.
   */
  traceRaw(img: RawImage, s: TraceSettings): Float32Array {
    const ex = this.ex
    const len = img.width * img.height * 4
    const ptr = ex.alloc(len)
    new Uint8Array(ex.memory.buffer, ptr, len).set(img.data)
    const status = ex.trace(
      ptr,
      img.width,
      img.height,
      s.mode === 'bw' ? 1 : 0,
      s.layering === 'cutout' ? 1 : 0,
      Math.max(0, Math.round(s.filterSpeckle)),
      Math.round(s.colorPrecision),
      Math.round(s.layerDifference),
      s.curve === 'pixel' ? 0 : s.curve === 'polygon' ? 1 : 2,
      s.cornerThreshold,
      s.lengthThreshold,
      10,
      s.spliceThreshold,
    )
    if (status !== 0) {
      const msg = new TextDecoder().decode(
        new Uint8Array(ex.memory.buffer, ex.error_ptr(), ex.error_len()),
      )
      ex.clear_result()
      throw new Error(msg || 'Tracing failed')
    }
    const out = new Float32Array(ex.memory.buffer, ex.result_ptr(), ex.result_len()).slice()
    ex.clear_result()
    return out
  }
}

/** Decode the flat buffer produced by the wasm tracer (views, no copying). */
export function decodeTrace(
  buf: Float32Array,
  sourceWidth?: number,
  sourceHeight?: number,
): VectorDoc {
  const width = buf[0]
  const height = buf[1]
  const count = buf[2]
  const shapes: Shape[] = new Array(count)
  let i = 3
  for (let s = 0; s < count; s++) {
    const r = buf[i++]
    const g = buf[i++]
    const b = buf[i++]
    const nSub = buf[i++]
    const subpaths: Subpath[] = new Array(nSub)
    for (let k = 0; k < nSub; k++) {
      const kind = buf[i++] as 0 | 1
      const n = buf[i++]
      subpaths[k] = { kind, pts: buf.subarray(i, i + n * 2) }
      i += n * 2
    }
    shapes[s] = { r, g, b, subpaths }
  }
  return {
    width,
    height,
    sourceWidth: sourceWidth ?? width,
    sourceHeight: sourceHeight ?? height,
    shapes,
  }
}

export interface DocStats {
  shapes: number
  nodes: number
  colors: number
}

export function docStats(doc: VectorDoc): DocStats {
  let nodes = 0
  const colors = new Set<number>()
  for (const sh of doc.shapes) {
    colors.add((sh.r << 16) | (sh.g << 8) | sh.b)
    for (const sp of sh.subpaths) {
      const n = sp.pts.length / 2
      nodes += sp.kind === 1 ? Math.ceil((n - 1) / 3) + 1 : n
    }
  }
  return { shapes: doc.shapes.length, nodes, colors: colors.size }
}
