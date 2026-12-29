import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import type {
  CalendarCleanupPreviewRequest,
  CalendarCleanupPreviewResult,
  CalendarCleanupScope
} from '@remind-me/contracts'
import { useCalendarStore } from '../store/calendar-store'

export type CleanupPeriod = 'day' | 'range' | 'past' | 'future' | 'completed' | 'all'

function formatItemDate(iso: string, timezone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: timezone }).format(
    new Date(iso)
  )
}

function buildPreviewRequest(
  period: CleanupPeriod,
  scope: CalendarCleanupScope,
  start: string,
  end: string,
  timezone: string,
  today: string
): CalendarCleanupPreviewRequest | null {
  if (period === 'all') {
    return { scope, window: null }
  }
  if (period === 'completed') {
    return {
      scope: 'reminders',
      window: { start: null, end: null, completedOnly: true, timezone }
    }
  }
  if (period === 'past') {
    return {
      scope,
      window: {
        start: null,
        end: Temporal.PlainDate.from(today).subtract({ days: 1 }).toString(),
        completedOnly: false,
        timezone
      }
    }
  }
  if (period === 'future') {
    return {
      scope,
      window: {
        start: Temporal.PlainDate.from(today).add({ days: 1 }).toString(),
        end: null,
        completedOnly: false,
        timezone
      }
    }
  }
  if (!start || (period === 'range' && (!end || end < start))) return null
  return {
    scope,
    window: {
      start,
      end: period === 'day' ? start : end,
      completedOnly: false,
      timezone
    }
  }
}

export function CalendarCleanup({
  initialDate,
  initialPeriod = 'day',
  initialScope = 'events',
  onClose
}: {
  initialDate: string
  initialPeriod?: CleanupPeriod
  initialScope?: CalendarCleanupScope
  onClose: () => void
}) {
  const [period, setPeriod] = useState<CleanupPeriod>(initialPeriod)
  const [scope, setScope] = useState<CalendarCleanupScope>(initialScope)
  const [start, setStart] = useState(initialDate)
  const [end, setEnd] = useState(initialDate)
  const [preview, setPreview] = useState<CalendarCleanupPreviewResult | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [search, setSearch] = useState('')
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set())
  const first = useRef<HTMLSelectElement>(null)
  const requestSeq = useRef(0)

  const snapshot = useCalendarStore((s) => s.snapshot)
  const busy = useCalendarStore((s) => s.busy)
  const previewCleanup = useCalendarStore((s) => s.previewCleanup)
  const deleteEntities = useCalendarStore((s) => s.deleteEntities)

  const timezone = snapshot?.preferences.timezone ?? 'UTC'
  const locale = snapshot?.preferences.locale ?? 'en-US'
  const today = useMemo(() => Temporal.Now.plainDateISO(timezone).toString(), [timezone])
  const effectiveScope: CalendarCleanupScope = period === 'completed' ? 'reminders' : scope
  const dated = period === 'day' || period === 'range'

  const previewRequest = useMemo(
    () => buildPreviewRequest(period, effectiveScope, start, end, timezone, today),
    [effectiveScope, end, period, start, timezone, today]
  )

  useEffect(() => {
    first.current?.focus()
  }, [])

  useEffect(() => {
    setExcludedIds(new Set())
    setSearch('')
  }, [period, effectiveScope, start, end])

  useEffect(() => {
    if (!previewRequest) {
      setPreview(null)
      setPreviewError(null)
      setPreviewLoading(false)
      return
    }
    const seq = ++requestSeq.current
    setPreviewLoading(true)
    setPreviewError(null)
    void previewCleanup(previewRequest)
      .then((result) => {
        if (seq !== requestSeq.current) return
        setPreview(result)
        setPreviewLoading(false)
      })
      .catch((error: unknown) => {
        if (seq !== requestSeq.current) return
        setPreview(null)
        setPreviewError(error instanceof Error ? error.message : 'Could not load cleanup preview.')
        setPreviewLoading(false)
      })
  }, [previewCleanup, previewRequest, snapshot?.generatedAt])

  const previewItems = useMemo(() => {
    if (!preview) return []
    return [
      ...preview.events.map((event) => ({
        id: event.id,
        kind: 'event' as const,
        title: event.title,
        meta: `${formatItemDate(event.startUtc, event.allDay ? event.timezone : timezone, locale)}${event.recurrence ? ' · series' : ''}`
      })),
      ...preview.reminders.map((reminder) => ({
        id: reminder.id,
        kind: 'reminder' as const,
        title: reminder.title,
        meta: `Reminder${reminder.dueAtUtc ? ` · ${formatItemDate(reminder.dueAtUtc, timezone, locale)}` : ' · no date'}${reminder.recurrence ? ' · series' : ''}`
      }))
    ]
  }, [locale, preview, timezone])

  const query = search.trim().toLocaleLowerCase(locale)
  const filteredItems = useMemo(
    () =>
      query
        ? previewItems.filter((item) =>
            `${item.title} ${item.meta}`.toLocaleLowerCase(locale).includes(query)
          )
        : previewItems,
    [locale, previewItems, query]
  )

  const selectedEventIds = (preview?.events ?? [])
    .map((event) => event.id)
    .filter((id) => !excludedIds.has(id))
  const selectedReminderIds = (preview?.reminders ?? [])
    .map((reminder) => reminder.id)
    .filter((id) => !excludedIds.has(id))
  const totalMatches = previewItems.length
  const selectedCount = selectedEventIds.length + selectedReminderIds.length

  function toggleItem(id: string) {
    setExcludedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function confirmDelete(e: FormEvent) {
    e.preventDefault()
    if (busy || previewLoading || selectedCount === 0) return
    const deleted = await deleteEntities(selectedEventIds, selectedReminderIds)
    if (deleted) onClose()
  }

  return (
    <form
      className="calendar-cleanup"
      aria-label="Calendar cleanup"
      onSubmit={(e) => void confirmDelete(e)}
    >
      <div className="calendar-cleanup-controls">
        <label>
          When
          <select
            ref={first}
            value={period}
            onChange={(e) => setPeriod(e.target.value as CleanupPeriod)}
          >
            <option value="day">One day</option>
            <option value="range">Date range</option>
            <option value="past">Before today</option>
            <option value="future">After today</option>
            <option value="completed">Completed reminders</option>
            <option value="all">All dates</option>
          </select>
        </label>
        {period !== 'completed' && (
          <label>
            Include
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as CalendarCleanupScope)}
            >
              <option value="events">Events</option>
              <option value="reminders">Reminders</option>
              <option value="both">Events and reminders</option>
            </select>
          </label>
        )}
        {dated && (
          <label>
            {period === 'day' ? 'Date' : 'From'}
            <input
              type="date"
              min="0001-01-01"
              max="9999-12-31"
              required
              value={start}
              onChange={(e) => {
                setStart(e.target.value)
                if (end < e.target.value) setEnd(e.target.value)
              }}
            />
          </label>
        )}
        {period === 'range' && (
          <label>
            Through
            <input
              type="date"
              required
              min={start}
              max="9999-12-31"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        )}
        <div className="calendar-cleanup-actions">
          <button
            className="danger-button"
            disabled={busy || previewLoading || !previewRequest || selectedCount === 0}
            type="submit"
          >
            {busy
              ? 'Deleting…'
              : selectedCount > 0
                ? `Delete ${selectedCount} ${selectedCount === 1 ? 'item' : 'items'}`
                : 'Delete'}
          </button>
          <button className="secondary-button" type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>

      <div className="calendar-cleanup-summary" aria-live="polite">
        <span>
          {previewLoading
            ? 'Checking matches…'
            : previewError
              ? previewError
              : totalMatches === 0
                ? 'Nothing matches these filters.'
                : `${selectedCount} of ${totalMatches} matching ${totalMatches === 1 ? 'item' : 'items'} selected.`}
        </span>
        {totalMatches > 0 && (
          <button
            className="text-button"
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded
              ? 'Hide items'
              : `Review ${totalMatches} ${totalMatches === 1 ? 'item' : 'items'}`}
          </button>
        )}
      </div>

      {expanded && totalMatches > 0 && (
        <div className="calendar-cleanup-preview">
          <div className="calendar-cleanup-preview-tools">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter matching items"
              aria-label="Filter matching items"
            />
            <button
              className="text-button"
              type="button"
              onClick={() => setExcludedIds(new Set())}
              disabled={excludedIds.size === 0}
            >
              Include all
            </button>
            <button
              className="text-button"
              type="button"
              onClick={() => setExcludedIds(new Set(previewItems.map((item) => item.id)))}
              disabled={selectedCount === 0}
            >
              Exclude all
            </button>
          </div>
          {filteredItems.length === 0 ? (
            <p className="muted-copy">No matching items for “{search}”.</p>
          ) : (
            <ul className="calendar-cleanup-list" aria-label="Items to delete">
              {filteredItems.map((item) => {
                const included = !excludedIds.has(item.id)
                return (
                  <li key={item.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={included}
                        onChange={() => toggleItem(item.id)}
                      />
                      <span>
                        <strong>{item.title}</strong>
                        <small>{item.meta}</small>
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      <small>
        {period === 'all'
          ? 'Includes repeating series and any undated items in the selected category.'
          : period === 'completed'
            ? 'Only completed, non-repeating reminders, regardless of date.'
            : 'Only one-time events fully inside the dates and reminders due within them qualify.'}{' '}
        Deletes as one undoable action.
      </small>
    </form>
  )
}
