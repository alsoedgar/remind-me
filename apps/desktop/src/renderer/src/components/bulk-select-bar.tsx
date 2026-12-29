import type { ReactNode } from 'react'

export function BulkSelectBar({
  selectedCount,
  totalCount,
  busy = false,
  onSelectAll,
  onClear,
  onDelete,
  onDone
}: {
  selectedCount: number
  totalCount: number
  busy?: boolean
  onSelectAll: () => void
  onClear: () => void
  onDelete: () => void
  onDone?: () => void
}): ReactNode {
  return (
    <div className="bulk-select-bar" role="region" aria-label="Selected items">
      <span className="bulk-select-count" aria-live="polite">
        {selectedCount} of {totalCount} selected
      </span>
      <div className="bulk-select-actions">
        <button
          className="secondary-button"
          type="button"
          disabled={busy || totalCount === 0 || selectedCount === totalCount}
          onClick={onSelectAll}
        >
          Select all
        </button>
        <button
          className="secondary-button"
          type="button"
          disabled={busy || selectedCount === 0}
          onClick={onClear}
        >
          Clear
        </button>
        <button
          className="danger-button"
          type="button"
          disabled={busy || selectedCount === 0}
          onClick={onDelete}
        >
          {selectedCount > 0 ? `Delete selected (${selectedCount})` : 'Delete selected'}
        </button>
        {onDone ? (
          <button className="secondary-button" type="button" onClick={onDone}>
            Done
          </button>
        ) : null}
      </div>
    </div>
  )
}
