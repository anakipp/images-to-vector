import type { OutputSettings, TraceSettings } from './types'

export interface Preset {
  id: string
  name: string
  description: string
  settings: TraceSettings
  builtIn?: boolean
}

const base: TraceSettings = {
  mode: 'color',
  colors: 0,
  denoise: 0,
  threshold: 128,
  filterSpeckle: 4,
  colorPrecision: 8,
  layerDifference: 16,
  curve: 'spline',
  cornerThreshold: 60,
  lengthThreshold: 4,
  spliceThreshold: 45,
  layering: 'stacked',
  removeBackground: false,
  bgTolerance: 20,
  maxSize: 2000,
}

export const BUILT_IN_PRESETS: Preset[] = [
  {
    id: 'photo-detailed',
    name: 'Photo',
    description: 'Faithful colours and detail for photos',
    builtIn: true,
    settings: { ...base, denoise: 1, filterSpeckle: 4, layerDifference: 24, cornerThreshold: 120, maxSize: 2400 },
  },
  {
    id: 'photo',
    name: 'Photo (simplified)',
    description: 'Painterly look, fewer shapes, smaller files',
    builtIn: true,
    settings: { ...base, denoise: 1, filterSpeckle: 10, layerDifference: 48, cornerThreshold: 180, maxSize: 1600 },
  },
  {
    id: 'illustration',
    name: 'Illustration',
    description: 'Artwork, drawings and cartoons',
    builtIn: true,
    settings: { ...base },
  },
  {
    id: 'logo',
    name: 'Logo',
    description: 'Flat colours with crisp edges',
    builtIn: true,
    settings: { ...base, colors: 8, filterSpeckle: 6, maxSize: 2000 },
  },
  {
    id: 'lineart',
    name: 'Line art / B&W',
    description: 'Sketches, signatures, scans, icons',
    builtIn: true,
    settings: { ...base, mode: 'bw', filterSpeckle: 4 },
  },
  {
    id: 'pixel',
    name: 'Pixel art',
    description: 'Keeps hard pixel edges',
    builtIn: true,
    settings: { ...base, curve: 'pixel', filterSpeckle: 0, layerDifference: 0, maxSize: 4000 },
  },
]

export const DEFAULT_PRESET_ID = 'photo-detailed'

export const DEFAULT_OUTPUT: OutputSettings = {
  sizeMode: 'original',
  width: 210,
  unit: 'mm',
  zipFormats: ['svg', 'pdf', 'ai', 'eps'],
}

/** Clamp/merge untrusted saved data onto defaults so old saves stay usable. */
export function sanitizeTrace(raw: unknown): TraceSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof TraceSettings, unknown>>
  const n = (v: unknown, d: number, lo: number, hi: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d
  const pick = <T extends string>(v: unknown, opts: readonly T[], d: T): T =>
    opts.includes(v as T) ? (v as T) : d
  return {
    mode: pick(r.mode, ['color', 'bw'] as const, base.mode),
    colors: n(r.colors, base.colors, 0, 64),
    denoise: n(r.denoise, base.denoise, 0, 3),
    threshold: n(r.threshold, base.threshold, 1, 254),
    filterSpeckle: n(r.filterSpeckle, base.filterSpeckle, 0, 128),
    colorPrecision: n(r.colorPrecision, base.colorPrecision, 1, 8),
    layerDifference: n(r.layerDifference, base.layerDifference, 0, 128),
    curve: pick(r.curve, ['spline', 'polygon', 'pixel'] as const, base.curve),
    cornerThreshold: n(r.cornerThreshold, base.cornerThreshold, 0, 180),
    lengthThreshold: n(r.lengthThreshold, base.lengthThreshold, 3.5, 10),
    spliceThreshold: n(r.spliceThreshold, base.spliceThreshold, 0, 180),
    layering: pick(r.layering, ['stacked', 'cutout'] as const, base.layering),
    removeBackground: typeof r.removeBackground === 'boolean' ? r.removeBackground : base.removeBackground,
    bgTolerance: n(r.bgTolerance, base.bgTolerance, 0, 100),
    maxSize: n(r.maxSize, base.maxSize, 64, 4000),
  }
}

export function sanitizeOutput(raw: unknown): OutputSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof OutputSettings, unknown>>
  const units = ['mm', 'cm', 'in', 'pt', 'px'] as const
  const formats = ['svg', 'pdf', 'ai', 'eps'] as const
  const zip = Array.isArray(r.zipFormats)
    ? formats.filter((f) => (r.zipFormats as unknown[]).includes(f))
    : DEFAULT_OUTPUT.zipFormats
  return {
    sizeMode: r.sizeMode === 'custom' ? 'custom' : 'original',
    width:
      typeof r.width === 'number' && Number.isFinite(r.width) && r.width > 0 ? r.width : DEFAULT_OUTPUT.width,
    unit: units.includes(r.unit as (typeof units)[number]) ? (r.unit as (typeof units)[number]) : DEFAULT_OUTPUT.unit,
    zipFormats: zip.length ? zip : DEFAULT_OUTPUT.zipFormats,
  }
}

export function sameSettings(a: TraceSettings, b: TraceSettings): boolean {
  return settingsKey(a) === settingsKey(b)
}

export function settingsKey(s: TraceSettings): string {
  return JSON.stringify(sanitizeTrace(s))
}

// ---------------------------------------------------------------------------
// Persistence. Storage can be unavailable (private mode, blocked cookies), so
// every access is guarded and the app works without it.

const KEY = 'images-to-vector:v1'

export interface SavedState {
  trace: TraceSettings
  output: OutputSettings
  presetId: string | null
  customPresets: Preset[]
}

export function loadState(): SavedState {
  const fallback: SavedState = {
    trace: BUILT_IN_PRESETS.find((p) => p.id === DEFAULT_PRESET_ID)!.settings,
    output: DEFAULT_OUTPUT,
    presetId: DEFAULT_PRESET_ID,
    customPresets: [],
  }
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return fallback
    const data = JSON.parse(raw) as Record<string, unknown>
    const customPresets = Array.isArray(data.customPresets)
      ? (data.customPresets as unknown[])
          .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
          .filter((p) => typeof p.id === 'string' && typeof p.name === 'string')
          .map((p) => ({
            id: p.id as string,
            name: (p.name as string).slice(0, 60),
            description: 'Saved setting',
            settings: sanitizeTrace(p.settings),
          }))
      : []
    return {
      trace: sanitizeTrace(data.trace),
      output: sanitizeOutput(data.output),
      presetId: typeof data.presetId === 'string' ? data.presetId : null,
      customPresets,
    }
  } catch {
    return fallback
  }
}

export function saveState(state: SavedState): boolean {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        trace: state.trace,
        output: state.output,
        presetId: state.presetId,
        customPresets: state.customPresets.map(({ id, name, settings }) => ({ id, name, settings })),
      }),
    )
    return true
  } catch {
    return false
  }
}

/** Settings files let people move saved settings between browsers/devices. */
export function presetsToJSON(presets: Preset[]): string {
  return JSON.stringify(
    { app: 'images-to-vector', version: 1, presets: presets.map(({ name, settings }) => ({ name, settings })) },
    null,
    2,
  )
}

export function presetsFromJSON(text: string): Preset[] {
  const data = JSON.parse(text) as { presets?: unknown }
  if (!data || !Array.isArray(data.presets)) throw new Error('Not a settings file')
  return (data.presets as unknown[])
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && typeof (p as Record<string, unknown>).name === 'string')
    .map((p) => ({
      id: newId(),
      name: (p.name as string).slice(0, 60),
      description: 'Saved setting',
      settings: sanitizeTrace(p.settings),
    }))
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}
