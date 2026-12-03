/** One closed outline. Coordinates are absolute, in traced-image pixels. */
export interface Subpath {
  /** 0 = polygon (straight segments), 1 = cubic spline (1 + 3n points). */
  kind: 0 | 1
  /** Interleaved x, y pairs. */
  pts: Float32Array
}

/** A filled shape: one colour, one or more outlines (holes included). */
export interface Shape {
  r: number
  g: number
  b: number
  subpaths: Subpath[]
}

export interface VectorDoc {
  /** Size of the image that was traced (after any downscaling). */
  width: number
  height: number
  /** Size of the original image before downscaling. */
  sourceWidth: number
  sourceHeight: number
  shapes: Shape[]
}

export type ColorMode = 'color' | 'bw'
export type CurveMode = 'spline' | 'polygon' | 'pixel'
export type Layering = 'stacked' | 'cutout'

export interface TraceSettings {
  mode: ColorMode
  /** Reduce the image to this many colours before tracing. 0 = automatic. */
  colors: number
  /** Noise reduction passes (3×3 median) before tracing, 0–3. */
  denoise: number
  /** Black & white: pixels darker than this (0–255) become ink. */
  threshold: number
  /** Ignore specks smaller than this many pixels across. */
  filterSpeckle: number
  /** Colour precision, 1–8 bits per channel. */
  colorPrecision: number
  /** Gradient step: how different neighbouring colour layers must be (0–128). */
  layerDifference: number
  curve: CurveMode
  /** Corner threshold in degrees (0–180): lower keeps more sharp corners. */
  cornerThreshold: number
  /** Minimum segment length (3.5–10): higher gives smoother, simpler paths. */
  lengthThreshold: number
  /** Splice threshold in degrees (0–180). */
  spliceThreshold: number
  layering: Layering
  /** Make the background colour (detected from the image edges) transparent. */
  removeBackground: boolean
  /** How similar a colour must be to the background to be removed (0–100). */
  bgTolerance: number
  /** Downscale images whose long side is larger than this before tracing. */
  maxSize: number
}

export type ExportFormat = 'svg' | 'pdf' | 'ai' | 'eps'
export type SizeUnit = 'mm' | 'cm' | 'in' | 'pt' | 'px'

export interface OutputSettings {
  /** 'original': 1 source pixel = 1 pt (Illustrator's 72 ppi convention). */
  sizeMode: 'original' | 'custom'
  width: number
  unit: SizeUnit
  /** Formats included in "Download all (ZIP)". */
  zipFormats: ExportFormat[]
}
