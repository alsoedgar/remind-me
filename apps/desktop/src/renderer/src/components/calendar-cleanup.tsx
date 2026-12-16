import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useAssistantStore } from '../store/assistant-store'
import { useUiStore } from '../store/ui-store'

export function CalendarCleanup({
  initialDate,
  onClose
}: {
  initialDate: string
  onClose: () => void
}) {
  const [period, setPeriod] = useState('day')
  const [items, setItems] = useState('events')
  const [start, setStart] = useState(initialDate)
  const [end, setEnd] = useState(initialDate)
  const first = useRef<HTMLSelectElement>(null)
  const busy = useAssistantStore((s) => s.busy || s.loading)
  const pending = useAssistantStore((s) => s.conversation?.activeProposal)
  useEffect(() => {
    first.current?.focus()
    void useAssistantStore.getState().initialize()
  }, [])
  const dated = period === 'day' || period === 'range'
  const invalid = dated && (!start || (period === 'range' && (!end || end < start)))
  function review(e: FormEvent) {
    e.preventDefault()
    if (busy || invalid) return
    useUiStore.getState().setAssistantOpen(true)
    if (!pending) {
      const command =
        period === 'completed'
          ? 'completed reminders'
          : period === 'day'
            ? `${items} on ${start}`
            : period === 'range'
              ? `${items} from ${start} through ${end}`
              : `${period} ${items}`
      void useAssistantStore.getState().send(`Clear ${command}`)
    }
    onClose()
  }
  return (
    <form className="calendar-cleanup" aria-label="Calendar cleanup" onSubmit={review}>
      <label>
        When
        <select ref={first} value={period} onChange={(e) => setPeriod(e.target.value)}>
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
          <select value={items} onChange={(e) => setItems(e.target.value)}>
            <option value="events">Events</option>
            <option value="reminders">Reminders</option>
            <option value="events and reminders">Events and reminders</option>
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
      <button className="primary-button" disabled={busy || invalid} type="submit">
        {pending ? 'Review pending change' : 'Preview cleanup'}
      </button>
      <button className="secondary-button" type="button" onClick={onClose}>
        Cancel
      </button>
      <small aria-live="polite">
        {period === 'all'
          ? 'Includes repeating series and any undated items in the selected category.'
          : period === 'completed'
            ? 'Only completed, non-repeating reminders, regardless of date.'
            : 'Only one-time events fully inside the dates and reminders due within them qualify.'}{' '}
        Nothing changes until you confirm.
      </small>
    </form>
  )
}
