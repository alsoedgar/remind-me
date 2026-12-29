import { useState, type FormEvent, type ReactNode } from 'react'
import { quickDueValues, type QuickDuePreset } from '../calendar-utils'
import { useCalendarStore } from '../store/calendar-store'

const quickDueOptions: ReadonlyArray<{ id: QuickDuePreset; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'next-week', label: 'Next week' },
  { id: 'none', label: 'No date' }
]

export function QuickAddBar({
  timezone,
  defaultPreset = 'today',
  compact = false,
  placeholder = 'Add a reminder…'
}: {
  timezone: string
  defaultPreset?: QuickDuePreset
  compact?: boolean
  placeholder?: string
}): ReactNode {
  const [title, setTitle] = useState('')
  const [preset, setPreset] = useState<QuickDuePreset>(defaultPreset)
  const saveReminder = useCalendarStore((state) => state.saveReminder)
  const busy = useCalendarStore((state) => state.busy)

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed || busy) return
    const { dueDate, dueTime } = quickDueValues(preset, timezone)
    const saved = await saveReminder({
      id: null,
      calendarId: null,
      title: trimmed,
      notes: '',
      dueDate,
      dueTime,
      timezone,
      recurrence: null
    })
    if (saved) setTitle('')
  }

  return (
    <form
      className={compact ? 'quick-add-bar quick-add-bar-compact' : 'quick-add-bar'}
      data-testid={compact ? 'today-quick-add-bar' : 'reminders-quick-add-bar'}
      onSubmit={(event) => void handleSubmit(event)}
    >
      <div className="quick-add-bar-input-row">
        <label className="quick-add-bar-field">
          <span className="visually-hidden">New reminder title</span>
          <input
            type="text"
            value={title}
            maxLength={1000}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={placeholder}
            disabled={busy}
          />
        </label>
        <button
          className="retro-button quick-add-bar-submit"
          type="submit"
          disabled={busy || !title.trim()}
        >
          Add
        </button>
      </div>
      <div className="quick-add-bar-chips" role="group" aria-label="Due date preset">
        {quickDueOptions.map((option) => (
          <button
            key={option.id}
            type="button"
            data-active={preset === option.id}
            aria-pressed={preset === option.id}
            disabled={busy}
            onClick={() => setPreset(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </form>
  )
}
