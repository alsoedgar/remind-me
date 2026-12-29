import type { ReactNode } from 'react'
import { computeSnoozeUntilUtc, type SnoozePreset } from '../calendar-utils'

const snoozeOptions: ReadonlyArray<{
  preset: SnoozePreset
  label: string
  compactLabel: string
  title: string
}> = [
  { preset: '15m', label: '+15m', compactLabel: '+15m', title: 'Snooze 15 minutes' },
  { preset: '1h', label: '+1h', compactLabel: '+1h', title: 'Snooze 1 hour' },
  {
    preset: 'tomorrow-9am',
    label: 'Tomorrow 9am',
    compactLabel: 'Tmrw 9am',
    title: 'Snooze until tomorrow at 9:00 AM'
  }
]

export function SnoozeControls({
  reminderTitle,
  timezone,
  busy = false,
  compact = false,
  onSnooze
}: {
  reminderTitle: string
  timezone: string
  busy?: boolean
  compact?: boolean
  onSnooze: (untilUtc: string) => void
}): ReactNode {
  return (
    <div
      className={compact ? 'snooze-controls snooze-controls-compact' : 'snooze-controls'}
      role="group"
      aria-label={`Snooze ${reminderTitle}`}
    >
      {snoozeOptions.map((option) => (
        <button
          key={option.preset}
          type="button"
          className="snooze-chip"
          disabled={busy}
          title={option.title}
          aria-label={`${option.title} for ${reminderTitle}`}
          onClick={() => onSnooze(computeSnoozeUntilUtc(option.preset, timezone))}
        >
          {compact ? option.compactLabel : option.label}
        </button>
      ))}
    </div>
  )
}
