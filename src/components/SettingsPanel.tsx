import { useRef, useState } from 'react'
import type { Preset } from '../lib/settings'
import { presetsFromJSON, presetsToJSON } from '../lib/settings'
import type { TraceSettings } from '../lib/types'
import { downloadBlob } from '../lib/export'
import { Button, Icon, Section, Segmented, Slider, Toggle, cx } from './ui'

interface Props {
  settings: TraceSettings
  onChange: (s: TraceSettings) => void
  presets: Preset[]
  presetId: string | null
  modified: boolean
  onApplyPreset: (p: Preset) => void
  onSavePreset: (name: string) => void
  onDeletePreset: (id: string) => void
  onImportPresets: (p: Preset[]) => void
  storageOk: boolean
}

export function SettingsPanel(props: Props) {
  const { settings: s, onChange } = props
  const set = <K extends keyof TraceSettings>(k: K, v: TraceSettings[K]) => onChange({ ...s, [k]: v })
  const [advanced, setAdvanced] = useState(false)
  const isColor = s.mode === 'color'

  return (
    <div className="space-y-6">
      <PresetPicker {...props} />

      <Section title="Tracing">
        <Segmented
          label="Mode"
          value={s.mode}
          onChange={(v) => set('mode', v)}
          options={[
            { value: 'color', label: 'Color' },
            { value: 'bw', label: 'Black & white' },
          ]}
        />

        {isColor ? (
          <Slider
            label="Colors"
            hint="Limit the palette. Auto keeps the image's own colors."
            value={s.colors}
            min={0}
            max={64}
            onChange={(v) => set('colors', v === 1 ? 2 : v)}
            format={(v) => (v === 0 ? 'Auto' : String(v))}
          />
        ) : (
          <Slider
            label="Threshold"
            hint="Pixels darker than this become ink."
            value={s.threshold}
            min={1}
            max={254}
            onChange={(v) => set('threshold', v)}
          />
        )}

        <Slider
          label="Reduce noise"
          hint="Smooths grain and JPEG artifacts first. Faster and cleaner for photos and scans."
          value={s.denoise}
          min={0}
          max={3}
          onChange={(v) => set('denoise', v)}
          format={(v) => ['Off', 'Low', 'Medium', 'High'][v]}
        />

        <Slider
          label="Remove specks"
          hint="Ignore spots smaller than this (pixels)."
          value={s.filterSpeckle}
          min={0}
          max={64}
          onChange={(v) => set('filterSpeckle', v)}
          format={(v) => (v === 0 ? 'Off' : `${v}px`)}
        />

        <Segmented
          label="Curves"
          value={s.curve}
          onChange={(v) => set('curve', v)}
          options={[
            { value: 'spline', label: 'Smooth', title: 'Bézier curves' },
            { value: 'polygon', label: 'Polygon', title: 'Straight segments' },
            { value: 'pixel', label: 'Pixel', title: 'Follow pixel edges exactly' },
          ]}
        />

        {isColor && (
          <>
            <Toggle
              label="Remove background"
              hint="Makes the color around the edges transparent."
              checked={s.removeBackground}
              onChange={(v) => set('removeBackground', v)}
            />
            {s.removeBackground && (
              <Slider
                label="Background tolerance"
                value={s.bgTolerance}
                min={0}
                max={100}
                onChange={(v) => set('bgTolerance', v)}
              />
            )}
          </>
        )}
      </Section>

      <section>
        <button
          type="button"
          onClick={() => setAdvanced(!advanced)}
          aria-expanded={advanced}
          className="flex w-full items-center gap-1 text-xs font-semibold uppercase tracking-wide text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
        >
          <Icon name="chevron" className={cx('h-3.5 w-3.5 transition', advanced && 'rotate-90')} />
          Advanced
        </button>
        {advanced && (
          <div className="mt-3 space-y-4">
            {isColor && (
              <>
                <Slider
                  label="Color precision"
                  hint="Higher keeps subtler color differences."
                  value={s.colorPrecision}
                  min={1}
                  max={8}
                  onChange={(v) => set('colorPrecision', v)}
                />
                <Slider
                  label="Gradient step"
                  hint="Lower gives smoother gradients with more layers."
                  value={s.layerDifference}
                  min={0}
                  max={128}
                  onChange={(v) => set('layerDifference', v)}
                />
                <Segmented
                  label="Layering"
                  size="sm"
                  value={s.layering}
                  onChange={(v) => set('layering', v)}
                  options={[
                    { value: 'stacked', label: 'Stacked', title: 'Shapes sit on top of each other' },
                    { value: 'cutout', label: 'Cut-out', title: 'Shapes do not overlap' },
                  ]}
                />
              </>
            )}
            {s.curve === 'spline' && (
              <>
                <Slider
                  label="Corner threshold"
                  hint="Lower keeps more sharp corners."
                  value={s.cornerThreshold}
                  min={0}
                  max={180}
                  onChange={(v) => set('cornerThreshold', v)}
                  format={(v) => `${v}°`}
                />
                <Slider
                  label="Segment length"
                  hint="Higher gives simpler, smoother paths."
                  value={s.lengthThreshold}
                  min={3.5}
                  max={10}
                  step={0.5}
                  onChange={(v) => set('lengthThreshold', v)}
                />
                <Slider
                  label="Splice threshold"
                  value={s.spliceThreshold}
                  min={0}
                  max={180}
                  onChange={(v) => set('spliceThreshold', v)}
                  format={(v) => `${v}°`}
                />
              </>
            )}
            <Slider
              label="Max tracing size"
              hint="Larger images are scaled down first. Bigger is more detailed but slower."
              value={s.maxSize}
              min={256}
              max={4000}
              step={64}
              onChange={(v) => set('maxSize', v)}
              format={(v) => `${v}px`}
            />
          </div>
        )}
      </section>
    </div>
  )
}

function PresetPicker(props: Props) {
  const { presets, presetId, modified, onApplyPreset, onSavePreset, onDeletePreset, onImportPresets, storageOk } =
    props
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const [importError, setImportError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const custom = presets.filter((p) => !p.builtIn)

  const submit = () => {
    const n = name.trim()
    if (!n) return
    onSavePreset(n)
    setName('')
    setNaming(false)
  }

  return (
    <Section
      title="Presets"
      aside={
        modified && presetId ? (
          <span className="text-xs text-amber-600 dark:text-amber-400">Modified</span>
        ) : undefined
      }
    >
      <div className="grid grid-cols-2 gap-1.5">
        {presets.map((p) => (
          <div key={p.id} className="group relative">
            <button
              type="button"
              onClick={() => onApplyPreset(p)}
              title={p.description}
              aria-pressed={p.id === presetId}
              className={cx(
                'w-full truncate rounded-lg border px-2.5 py-1.5 text-left text-sm transition',
                p.id === presetId
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-500/10 dark:text-indigo-300'
                  : 'border-zinc-200 hover:border-zinc-300 dark:border-zinc-700 dark:hover:border-zinc-600',
                !p.builtIn && 'pr-7',
              )}
            >
              {!p.builtIn && <span aria-hidden="true" className="mr-1 text-indigo-500">★</span>}
              {p.name}
            </button>
            {!p.builtIn && (
              <button
                type="button"
                onClick={() => onDeletePreset(p.id)}
                title={`Delete "${p.name}"`}
                aria-label={`Delete saved setting ${p.name}`}
                className="absolute top-1/2 right-1 -translate-y-1/2 rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800"
              >
                <Icon name="x" className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>

      {naming ? (
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <input
            autoFocus
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
            placeholder="Name this setting"
            aria-label="Setting name"
            className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-indigo-500 dark:border-zinc-600 dark:bg-zinc-900"
          />
          <Button type="submit" variant="primary" disabled={!name.trim()}>
            Save
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-1">
          <Button onClick={() => setNaming(true)} className="w-full">
            <Icon name="save" /> Save current settings
          </Button>
          <span className="flex-1 text-xs text-zinc-500 dark:text-zinc-400">Settings file:</span>
          <Button
            variant="ghost"
            title="Download your saved settings as a file"
            disabled={custom.length === 0}
            onClick={() =>
              downloadBlob(
                new Blob([presetsToJSON(custom)], { type: 'application/json' }),
                'image-to-vector-settings.json',
              )
            }
          >
            Export
          </Button>
          <Button variant="ghost" title="Load saved settings from a file" onClick={() => fileRef.current?.click()}>
            Import
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              try {
                onImportPresets(presetsFromJSON(await f.text()))
                setImportError(null)
              } catch {
                setImportError("That file isn't a settings file from this app.")
              }
            }}
          />
        </div>
      )}
      {importError && <p className="text-xs text-red-600">{importError}</p>}
      {!storageOk && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          This browser is blocking storage, so settings won't be remembered after you close the page. Use Export to
          keep them.
        </p>
      )}
    </Section>
  )
}
