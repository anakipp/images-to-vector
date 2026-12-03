import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon, Segmented, Spinner, cx } from './ui'

type View = 'split' | 'vector' | 'original'

interface Props {
  originalUrl: string
  vectorUrl: string | null
  width: number
  height: number
  busy: boolean
  error?: string
}

const ZOOMS = [0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16]

export function Preview({ originalUrl, vectorUrl, width, height, busy, error }: Props) {
  const [view, setView] = useState<View>('split')
  const [zoom, setZoom] = useState(1) // relative to "fit"
  const [split, setSplit] = useState(0.5)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const scroller = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Reset zoom when switching to a different image.
  useEffect(() => setZoom(1), [originalUrl])

  const fit = width && height && box.w ? Math.min((box.w - 32) / width, (box.h - 32) / height) : 1
  const scale = Math.max(0.01, fit * zoom)
  const dispW = Math.max(1, Math.round(width * scale))
  const dispH = Math.max(1, Math.round(height * scale))

  const zoomTo = useCallback(
    (next: number, anchor?: { x: number; y: number }) => {
      const el = scroller.current
      const clamped = Math.min(16, Math.max(0.25, next))
      if (!el) return setZoom(clamped)
      // Keep the point under the cursor (or the centre) in place.
      const ax = anchor?.x ?? el.clientWidth / 2
      const ay = anchor?.y ?? el.clientHeight / 2
      const fx = (el.scrollLeft + ax) / el.scrollWidth
      const fy = (el.scrollTop + ay) / el.scrollHeight
      setZoom(clamped)
      requestAnimationFrame(() => {
        el.scrollLeft = fx * el.scrollWidth - ax
        el.scrollTop = fy * el.scrollHeight - ay
      })
    },
    [],
  )

  // Ctrl/⌘ + wheel (and trackpad pinch) zooms.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomTo(zoom * Math.exp(-e.deltaY * 0.0025), { x: e.clientX - r.left, y: e.clientY - r.top })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoom, zoomTo])

  // Drag to pan (not on the split handle).
  const pan = useRef<{ x: number; y: number; sl: number; st: number } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-split-handle]')) return
    const el = scroller.current!
    if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return
    pan.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop }
    el.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const p = pan.current
    if (!p) return
    const el = scroller.current!
    el.scrollLeft = p.sl - (e.clientX - p.x)
    el.scrollTop = p.st - (e.clientY - p.y)
  }
  const endPan = () => (pan.current = null)

  const dragSplit = (e: React.PointerEvent) => {
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const r = stage.current!.getBoundingClientRect()
      setSplit(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)))
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const showVector = view !== 'original' && vectorUrl
  const showOriginal = view !== 'vector' || !vectorUrl
  const pixelated = scale > 2 ? 'pixelated' : 'auto'

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
        <div className="w-64 max-w-full">
          <Segmented
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: 'split', label: 'Compare' },
              { value: 'vector', label: 'Vector' },
              { value: 'original', label: 'Original' },
            ]}
          />
        </div>
        <div className="flex items-center gap-1">
          <ZoomButton label="Zoom out" icon="minus" onClick={() => zoomTo(ZOOMS.filter((z) => z < zoom - 1e-6).pop() ?? 0.25)} />
          <span className="w-14 text-center text-xs tabular-nums text-zinc-500" aria-live="polite">
            {Math.round(scale * 100)}%
          </span>
          <ZoomButton label="Zoom in" icon="plus" onClick={() => zoomTo(ZOOMS.find((z) => z > zoom + 1e-6) ?? 16)} />
          <ZoomButton label="Fit to window" icon="fit" onClick={() => setZoom(1)} />
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        className={cx('absolute inset-0 overflow-auto', zoom > 1 && 'cursor-grab active:cursor-grabbing')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        data-testid="preview"
      >
        <div className="flex min-h-full min-w-full items-center justify-center p-4" style={{ width: 'max-content' }}>
          <div
            ref={stage}
            className="checker relative shrink-0 shadow-sm ring-1 ring-zinc-200 select-none dark:ring-zinc-800"
            style={{ width: dispW, height: dispH }}
          >
            {showOriginal && (
              <img
                src={originalUrl}
                alt="Original"
                draggable={false}
                className="absolute inset-0 h-full w-full"
                style={{ imageRendering: pixelated }}
              />
            )}
            {showVector && (
              <img
                src={vectorUrl}
                alt="Vector result"
                draggable={false}
                data-testid="vector-preview"
                className="absolute inset-0 h-full w-full"
                style={{ clipPath: view === 'split' ? `inset(0 0 0 ${split * 100}%)` : undefined }}
              />
            )}
            {view === 'split' && vectorUrl && (
              <div
                data-split-handle
                role="slider"
                aria-label="Compare original and vector"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(split * 100)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') setSplit((v) => Math.max(0, v - 0.05))
                  if (e.key === 'ArrowRight') setSplit((v) => Math.min(1, v + 0.05))
                }}
                onPointerDown={dragSplit}
                className="absolute top-0 bottom-0 z-10 w-6 -translate-x-1/2 cursor-ew-resize touch-none"
                style={{ left: `${split * 100}%` }}
              >
                <div className="absolute top-0 bottom-0 left-1/2 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.25)]" />
                <div className="absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-zinc-700 shadow-md ring-1 ring-black/10">
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path d="m9 7-5 5 5 5M15 7l5 5-5 5" />
                  </svg>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

        {view === 'split' && vectorUrl && (
          <>
            <Badge className="left-3">Original</Badge>
            <Badge className="right-3">Vector</Badge>
          </>
        )}
        {busy && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            <div className="flex items-center gap-2 rounded-full bg-zinc-900/85 px-3 py-1.5 text-xs font-medium text-white shadow-lg">
              <Spinner className="h-3.5 w-3.5" /> {vectorUrl ? 'Updating…' : 'Tracing…'}
            </div>
          </div>
        )}
        {error && !busy && (
          <div className="absolute inset-x-0 bottom-3 flex justify-center px-3">
            <div role="alert" className="flex items-center gap-2 rounded-lg bg-red-600 px-3 py-2 text-sm text-white shadow-lg">
              <Icon name="alert" /> {error}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Badge({ children, className }: { children: string; className: string }) {
  return (
    <span
      className={cx(
        'pointer-events-none absolute top-3 rounded bg-zinc-900/70 px-1.5 py-0.5 text-[11px] font-medium text-white',
        className,
      )}
    >
      {children}
    </span>
  )
}

function ZoomButton({ label, icon, onClick }: { label: string; icon: 'plus' | 'minus' | 'fit'; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="rounded-md p-1.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
    >
      <Icon name={icon} />
    </button>
  )
}
