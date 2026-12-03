import { useState } from 'react'
import type { ExportFormat, OutputSettings, SizeUnit, VectorDoc } from '../lib/types'
import { FORMAT_INFO, baseName, downloadBlob, exportBlob, exportZip, outputGeometry } from '../lib/export'
import { PT_PER_UNIT } from '../lib/export/common'
import type { DocStats } from '../lib/tracer'
import { Button, Icon, Section, Segmented, Spinner, cx } from './ui'

const FORMATS: ExportFormat[] = ['svg', 'pdf', 'ai', 'eps']
const UNITS: SizeUnit[] = ['mm', 'cm', 'in', 'pt', 'px']

interface Props {
  output: OutputSettings
  onOutputChange: (o: OutputSettings) => void
  current: { name: string; doc: VectorDoc; stats: DocStats; ms: number } | null
  /** Converted items with the current settings (for the ZIP). */
  ready: { name: string; doc: VectorDoc }[]
  total: number
}

function fmtSize(pt: number, unit: SizeUnit): string {
  const v = pt / PT_PER_UNIT[unit]
  return v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)
}

export function ExportPanel({ output, onOutputChange, current, ready, total }: Props) {
  const set = <K extends keyof OutputSettings>(k: K, v: OutputSettings[K]) => onOutputChange({ ...output, [k]: v })
  const [zipping, setZipping] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const geom = current ? outputGeometry(current.doc, output) : null
  const showUnit: SizeUnit = output.sizeMode === 'custom' ? output.unit : 'px'

  const download = (fmt: ExportFormat) => {
    if (!current) return
    try {
      const stem = baseName(current.name)
      downloadBlob(exportBlob(current.doc, fmt, output, stem), `${stem}.${FORMAT_INFO[fmt].ext}`)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed')
    }
  }

  const downloadZip = async () => {
    setZipping(true)
    setError(null)
    // Let the spinner paint before the (synchronous) export work.
    await new Promise((r) => setTimeout(r, 30))
    try {
      const zip = exportZip(ready, output.zipFormats, output)
      downloadBlob(new Blob([zip as BlobPart], { type: 'application/zip' }), 'vectors.zip')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed')
    } finally {
      setZipping(false)
    }
  }

  return (
    <div className="space-y-6">
      <Section title="Output size">
        <Segmented
          size="sm"
          value={output.sizeMode}
          onChange={(v) => set('sizeMode', v)}
          options={[
            { value: 'original', label: 'Same as image', title: '1 image pixel = 1 point' },
            { value: 'custom', label: 'Custom width' },
          ]}
        />
        {output.sizeMode === 'custom' && (
          <div className="flex gap-1.5">
            <input
              type="number"
              min={0.1}
              step="any"
              value={output.width}
              aria-label="Output width"
              onChange={(e) => {
                const v = Number(e.target.value)
                if (Number.isFinite(v) && v > 0) set('width', v)
              }}
              className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm tabular-nums outline-none focus:border-indigo-500 dark:border-zinc-600 dark:bg-zinc-900"
            />
            <select
              value={output.unit}
              aria-label="Unit"
              onChange={(e) => set('unit', e.target.value as SizeUnit)}
              className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-indigo-500 dark:border-zinc-600 dark:bg-zinc-900"
            >
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>
        )}
        {geom && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {fmtSize(geom.widthPt, showUnit)} × {fmtSize(geom.heightPt, showUnit)} {showUnit}
            {output.sizeMode === 'original' && ' (1 px = 1 pt in PDF, AI and EPS)'}
          </p>
        )}
      </Section>

      <Section title="Download this image">
        {current ? (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              {FORMATS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => download(f)}
                  title={FORMAT_INFO[f].hint}
                  className="group flex flex-col items-start rounded-lg border border-zinc-200 bg-white px-3 py-2 text-left shadow-sm transition hover:border-indigo-400 hover:bg-indigo-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:border-indigo-400 dark:hover:bg-indigo-500/10"
                >
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    <Icon name="download" className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />.
                    {FORMAT_INFO[f].ext}
                  </span>
                  <span className="text-[11px] leading-tight text-zinc-500 dark:text-zinc-400">
                    {FORMAT_INFO[f].hint}
                  </span>
                </button>
              ))}
            </div>
            <dl className="grid grid-cols-3 gap-2 rounded-lg bg-zinc-100 p-2.5 text-center dark:bg-zinc-800/60">
              <Stat label="Shapes" value={current.stats.shapes} />
              <Stat label="Nodes" value={current.stats.nodes} />
              <Stat label="Colors" value={current.stats.colors} />
            </dl>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Traced at {current.doc.width}×{current.doc.height}px in {(current.ms / 1000).toFixed(1)}s
              {current.doc.width < current.doc.sourceWidth &&
                ` (scaled down from ${current.doc.sourceWidth}×${current.doc.sourceHeight}px)`}
              .
            </p>
          </>
        ) : (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">Waiting for the vector result…</p>
        )}
      </Section>

      <Section title="Download all (ZIP)">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Formats in ZIP">
          {FORMATS.map((f) => {
            const on = output.zipFormats.includes(f)
            return (
              <button
                key={f}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  const next = on ? output.zipFormats.filter((x) => x !== f) : FORMATS.filter((x) => x === f || output.zipFormats.includes(x))
                  if (next.length) set('zipFormats', next)
                }}
                className={cx(
                  'rounded-full border px-2.5 py-1 text-xs font-medium transition',
                  on
                    ? 'border-indigo-500 bg-indigo-600 text-white'
                    : 'border-zinc-300 text-zinc-600 hover:border-zinc-400 dark:border-zinc-600 dark:text-zinc-300',
                )}
              >
                {FORMAT_INFO[f].label}
              </button>
            )
          })}
        </div>
        <Button variant="primary" className="w-full" disabled={ready.length === 0 || zipping} onClick={downloadZip}>
          {zipping ? <Spinner /> : <Icon name="download" />}
          {ready.length < total
            ? `Download ${ready.length} of ${total} ready`
            : `Download all ${total} ${total === 1 ? 'image' : 'images'}`}
        </Button>
        {ready.length < total && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">The rest are still converting.</p>
        )}
      </Section>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-[11px] text-zinc-500 dark:text-zinc-400">{label}</dt>
      <dd className="text-sm font-semibold tabular-nums">{value.toLocaleString()}</dd>
    </div>
  )
}
