import type { Item } from '../App'
import { Icon, Spinner, cx } from './ui'

interface Props {
  items: Item[]
  selectedId: string | null
  currentKey: string
  onSelect: (id: string) => void
  onRemove: (id: string) => void
  onClear: () => void
  onAdd: () => void
}

export function FileQueue({ items, selectedId, currentKey, onSelect, onRemove, onClear, onAdd }: Props) {
  const done = items.filter((i) => i.doc && i.key === currentKey).length
  return (
    <div className="border-t border-zinc-200 bg-white/60 dark:border-zinc-800 dark:bg-zinc-900/60">
      <div className="flex items-center justify-between px-3 pt-2">
        <p className="text-xs text-zinc-500 dark:text-zinc-400" aria-live="polite">
          {items.length} {items.length === 1 ? 'image' : 'images'} · {done} converted
        </p>
        {items.length > 1 && (
          <button
            type="button"
            onClick={onClear}
            className="text-xs text-zinc-500 hover:text-red-600 dark:text-zinc-400"
          >
            Remove all
          </button>
        )}
      </div>
      <ul className="flex gap-2 overflow-x-auto p-3" aria-label="Images">
        {items.map((it) => {
          const current = it.doc && it.key === currentKey
          const failed = it.error && it.errorKey === currentKey
          return (
            <li key={it.id} className="relative shrink-0">
              <button
                type="button"
                onClick={() => onSelect(it.id)}
                aria-current={it.id === selectedId}
                title={it.name}
                className={cx(
                  'checker block h-16 w-16 overflow-hidden rounded-lg ring-2 transition',
                  it.id === selectedId ? 'ring-indigo-500' : 'ring-transparent hover:ring-zinc-300 dark:hover:ring-zinc-600',
                )}
              >
                <img src={it.url} alt={it.name} className="h-full w-full object-cover" draggable={false} />
                <span
                  className={cx(
                    'absolute bottom-1 left-1 flex h-5 w-5 items-center justify-center rounded-full text-white shadow',
                    failed ? 'bg-red-600' : current ? 'bg-emerald-600' : 'bg-zinc-900/70',
                  )}
                  aria-label={failed ? 'Failed' : current ? 'Converted' : it.tracing ? 'Converting' : 'Waiting'}
                >
                  {failed ? (
                    <Icon name="alert" className="h-3 w-3" />
                  ) : current ? (
                    <Icon name="check" className="h-3 w-3" />
                  ) : it.tracing ? (
                    <Spinner className="h-3 w-3" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-white/80" />
                  )}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onRemove(it.id)}
                aria-label={`Remove ${it.name}`}
                className="absolute -top-1.5 -right-1.5 rounded-full bg-white p-0.5 text-zinc-500 shadow ring-1 ring-zinc-200 hover:text-red-600 dark:bg-zinc-800 dark:ring-zinc-700"
              >
                <Icon name="x" className="h-3 w-3" />
              </button>
            </li>
          )
        })}
        <li className="shrink-0">
          <button
            type="button"
            onClick={onAdd}
            className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed border-zinc-300 text-xs text-zinc-500 hover:border-indigo-400 hover:text-indigo-600 dark:border-zinc-700"
          >
            <Icon name="plus" />
            Add
          </button>
        </li>
      </ul>
    </div>
  )
}
