import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SettingsPanel } from './components/SettingsPanel'
import { Preview } from './components/Preview'
import { FileQueue } from './components/FileQueue'
import { ExportPanel } from './components/ExportPanel'
import { Icon, cx } from './components/ui'
import { BUILT_IN_PRESETS, loadState, newId, saveState, settingsKey, type Preset } from './lib/settings'
import { TraceClient, CancelledError } from './lib/traceClient'
import { docStats } from './lib/tracer'
import { toPreviewSVG } from './lib/export'
import type { OutputSettings, TraceSettings, VectorDoc } from './lib/types'

export interface Item {
  id: string
  file: File
  name: string
  /** Object URL of the original image. */
  url: string
  doc?: VectorDoc
  /** Settings key the current `doc` was made with. */
  key?: string
  ms?: number
  tracing?: boolean
  error?: string
  errorKey?: string
}

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif'
const MAX_FILE_BYTES = 60 * 1024 * 1024

function isImage(f: File) {
  return f.type.startsWith('image/') && f.type !== 'image/svg+xml'
}

export default function App() {
  const initial = useMemo(loadState, [])
  const [settings, setSettings] = useState<TraceSettings>(initial.trace)
  const [applied, setApplied] = useState<TraceSettings>(initial.trace)
  const [output, setOutput] = useState<OutputSettings>(initial.output)
  const [presetId, setPresetId] = useState<string | null>(initial.presetId)
  const [customPresets, setCustomPresets] = useState<Preset[]>(initial.customPresets)
  const [storageOk, setStorageOk] = useState(true)
  const [items, setItems] = useState<Item[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const presets = useMemo(() => [...BUILT_IN_PRESETS, ...customPresets], [customPresets])
  const activePreset = presets.find((p) => p.id === presetId)
  const modified = !!activePreset && settingsKey(activePreset.settings) !== settingsKey(settings)

  // Persist settings (best effort).
  useEffect(() => {
    setStorageOk(saveState({ trace: settings, output, presetId, customPresets }))
  }, [settings, output, presetId, customPresets])

  // Debounce slider changes before re-tracing.
  useEffect(() => {
    const t = setTimeout(() => setApplied(settings), 300)
    return () => clearTimeout(t)
  }, [settings])
  const appliedKey = useMemo(() => settingsKey(applied), [applied])

  // ---- Tracing queue -------------------------------------------------------
  const client = useRef<TraceClient | null>(null)
  const running = useRef<{ itemId: string; key: string } | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    client.current = new TraceClient()
    return () => client.current?.dispose()
  }, [])

  const updateItem = useCallback((id: string, patch: Partial<Item>) => {
    setItems((list) => list.map((it) => (it.id === id ? { ...it, ...patch } : it)))
  }, [])

  useEffect(() => {
    const c = client.current
    if (!c) return
    const run = running.current
    // Settings changed or the item was removed: abandon the job in progress.
    if (run && (run.key !== appliedKey || !items.some((i) => i.id === run.itemId))) {
      c.cancelAll()
      running.current = null
      updateItem(run.itemId, { tracing: false })
      return
    }
    if (run) return

    const needs = (i: Item) => i.key !== appliedKey && i.errorKey !== appliedKey
    const selected = items.find((i) => i.id === selectedId)
    const next = selected && needs(selected) ? selected : items.find(needs)
    if (!next) return

    const job = { itemId: next.id, key: appliedKey }
    running.current = job
    updateItem(next.id, { tracing: true })
    c.trace(next.file, applied)
      .then(({ doc, ms }) => {
        if (running.current !== job) return
        updateItem(next.id, { doc, ms, key: job.key, tracing: false, error: undefined, errorKey: undefined })
      })
      .catch((err: Error) => {
        if (err instanceof CancelledError || running.current !== job) return
        updateItem(next.id, { tracing: false, error: err.message, errorKey: job.key })
      })
      .finally(() => {
        if (running.current === job) running.current = null
        setTick((t) => t + 1)
      })
  }, [items, appliedKey, applied, selectedId, tick, updateItem])

  // ---- Files ---------------------------------------------------------------
  const addFiles = useCallback((files: Iterable<File>) => {
    const list = [...files]
    const images = list.filter((f) => isImage(f) && f.size <= MAX_FILE_BYTES)
    const skipped = list.length - images.length
    setNotice(
      skipped
        ? `${skipped} ${skipped === 1 ? 'file was' : 'files were'} skipped (not a supported image, or larger than 60 MB).`
        : null,
    )
    if (!images.length) return
    const added: Item[] = images.map((file) => ({
      id: newId(),
      file,
      name: file.name || 'pasted-image.png',
      url: URL.createObjectURL(file),
    }))
    setItems((prev) => [...prev, ...added])
    setSelectedId((cur) => cur ?? added[0].id)
  }, [])

  const removeItem = (id: string) => {
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.id === id)
      const it = prev[idx]
      if (it) URL.revokeObjectURL(it.url)
      const next = prev.filter((i) => i.id !== id)
      setSelectedId((cur) => (cur === id ? (next[Math.min(idx, next.length - 1)]?.id ?? null) : cur))
      return next
    })
  }

  const clearAll = () => {
    items.forEach((i) => URL.revokeObjectURL(i.url))
    setItems([])
    setSelectedId(null)
  }

  // Drag & drop anywhere, and paste from the clipboard.
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setDragging(true)
    }
    const leave = () => {
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault()
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      addFiles(e.dataTransfer!.files)
    }
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])]
      if (files.length) addFiles(files)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
      window.removeEventListener('paste', paste)
    }
  }, [addFiles])

  // ---- Presets -------------------------------------------------------------
  const changeSettings = (s: TraceSettings) => setSettings(s)
  const applyPreset = (p: Preset) => {
    setPresetId(p.id)
    setSettings(p.settings)
  }
  const savePreset = (name: string) => {
    const p: Preset = { id: newId(), name, description: 'Saved setting', settings }
    setCustomPresets((list) => [...list, p])
    setPresetId(p.id)
  }
  const deletePreset = (id: string) => {
    setCustomPresets((list) => list.filter((p) => p.id !== id))
    if (presetId === id) setPresetId(null)
  }
  const importPresets = (list: Preset[]) => {
    setCustomPresets((cur) => [...cur, ...list])
    setNotice(`Imported ${list.length} saved ${list.length === 1 ? 'setting' : 'settings'}.`)
  }

  // ---- Derived view state --------------------------------------------------
  const selected = items.find((i) => i.id === selectedId) ?? null
  const selectedDoc = selected?.doc
  const previewUrl = useMemo(() => {
    if (!selectedDoc) return null
    return URL.createObjectURL(new Blob([toPreviewSVG(selectedDoc)], { type: 'image/svg+xml' }))
  }, [selectedDoc])
  useEffect(() => () => void (previewUrl && URL.revokeObjectURL(previewUrl)), [previewUrl])
  const stats = useMemo(() => (selectedDoc ? docStats(selectedDoc) : null), [selectedDoc])

  const isCurrent = (i: Item) => !!i.doc && i.key === appliedKey && settingsKey(settings) === appliedKey
  const ready = items.filter(isCurrent).map((i) => ({ name: i.name, doc: i.doc! }))
  const current =
    selected && isCurrent(selected) && stats ? { name: selected.name, doc: selected.doc!, stats, ms: selected.ms ?? 0 } : null
  const busy = !!selected && (selected.key !== settingsKey(settings) && selected.errorKey !== settingsKey(settings))
  const selectedError = selected?.errorKey === appliedKey ? selected.error : undefined

  return (
    <div className="flex min-h-full flex-col lg:h-full">
      <header className="flex items-center justify-between gap-3 border-b border-zinc-200 bg-white px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center gap-2">
          <svg viewBox="0 0 32 32" className="h-7 w-7 text-indigo-600 dark:text-indigo-400" aria-hidden="true">
            <path d="M5 25 C10 5 22 5 27 25" fill="none" stroke="currentColor" strokeWidth="2.5" />
            <path d="M5 25 L11 9 M27 25 L21 9" stroke="currentColor" strokeWidth="1.2" opacity=".5" />
            <rect x="2.5" y="22.5" width="5" height="5" rx="1" fill="currentColor" />
            <rect x="24.5" y="22.5" width="5" height="5" rx="1" fill="currentColor" />
            <circle cx="11" cy="9" r="2" fill="currentColor" />
            <circle cx="21" cy="9" r="2" fill="currentColor" />
          </svg>
          <div>
            <h1 className="text-base leading-tight font-semibold">Image to Vector</h1>
            <p className="hidden text-xs text-zinc-500 sm:block dark:text-zinc-400">
              SVG · PDF · AI · EPS — your images never leave this device
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-500"
        >
          <Icon name="upload" /> Add images
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          multiple
          className="hidden"
          data-testid="file-input"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </header>

      {notice && (
        <div className="flex items-center justify-between gap-2 bg-amber-50 px-4 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss">
            <Icon name="x" />
          </button>
        </div>
      )}

      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        <aside className="order-2 border-zinc-200 bg-white p-4 lg:order-1 lg:w-80 lg:shrink-0 lg:overflow-y-auto lg:border-r dark:border-zinc-800 dark:bg-zinc-900">
          <SettingsPanel
            settings={settings}
            onChange={changeSettings}
            presets={presets}
            presetId={presetId}
            modified={modified}
            onApplyPreset={applyPreset}
            onSavePreset={savePreset}
            onDeletePreset={deletePreset}
            onImportPresets={importPresets}
            storageOk={storageOk}
          />
        </aside>

        <main className="order-1 flex h-[75vh] min-w-0 shrink-0 flex-col lg:order-2 lg:h-auto lg:min-h-0 lg:flex-1 lg:shrink">
          {selected ? (
            <>
              <div className="min-h-0 flex-1">
                <Preview
                  originalUrl={selected.url}
                  vectorUrl={previewUrl}
                  width={selected.doc?.width ?? 0}
                  height={selected.doc?.height ?? 0}
                  busy={busy}
                  error={selectedError}
                />
              </div>
              <FileQueue
                items={items}
                selectedId={selectedId}
                currentKey={appliedKey}
                onSelect={setSelectedId}
                onRemove={removeItem}
                onClear={clearAll}
                onAdd={() => fileInput.current?.click()}
              />
            </>
          ) : (
            <EmptyState onPick={() => fileInput.current?.click()} />
          )}
        </main>

        <aside className="order-3 border-zinc-200 bg-white p-4 lg:w-80 lg:shrink-0 lg:overflow-y-auto lg:border-l dark:border-zinc-800 dark:bg-zinc-900">
          <ExportPanel
            output={output}
            onOutputChange={setOutput}
            current={current}
            ready={ready}
            total={items.length}
          />
        </aside>
      </div>

      <div
        className={cx(
          'pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-indigo-600/10 backdrop-blur-[1px] transition',
          dragging ? 'opacity-100' : 'opacity-0',
        )}
        aria-hidden={!dragging}
      >
        <div className="rounded-2xl border-2 border-dashed border-indigo-500 bg-white/90 px-10 py-8 text-center shadow-xl dark:bg-zinc-900/90">
          <Icon name="upload" className="mx-auto h-8 w-8 text-indigo-600" />
          <p className="mt-2 font-medium">Drop images to convert</p>
        </div>
      </div>
    </div>
  )
}

function EmptyState({ onPick }: { onPick: () => void }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <button
        type="button"
        onClick={onPick}
        className="group w-full max-w-xl rounded-2xl border-2 border-dashed border-zinc-300 bg-white px-6 py-14 text-center transition hover:border-indigo-400 hover:bg-indigo-50/40 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-indigo-500/5"
      >
        <Icon name="upload" className="mx-auto h-10 w-10 text-zinc-400 group-hover:text-indigo-500" />
        <p className="mt-3 text-lg font-semibold">Drop images here, or click to choose</p>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          PNG, JPG, WebP, GIF or BMP. Add several at once to convert them in a batch. You can also paste an image.
        </p>
        <p className="mt-4 text-xs text-zinc-400">
          Everything runs in your browser. Nothing is uploaded.
        </p>
      </button>
    </div>
  )
}
