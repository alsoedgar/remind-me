import { Temporal } from '@js-temporal/polyfill'
import type { CleanupWindow, EventEntity, ReminderEntity, Weekday } from '@remind-me/contracts'
import type { BulkClearIntent, BulkClearScope } from './bulk-clear-intent'

const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const months = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december'
]

function day(text: string, today: Temporal.PlainDate): Temporal.PlainDate | null {
  if (text === 'today') return today
  if (text === 'tomorrow') return today.add({ days: 1 })
  if (text === 'yesterday') return today.subtract({ days: 1 })
  const weekday = weekdays.indexOf(text.replace(/^(?:this|next) /u, ''))
  if (weekday >= 0) {
    const offset = (weekday + 1 - today.dayOfWeek + 7) % 7
    return today.add({ days: offset === 0 && text.startsWith('next ') ? 7 : offset })
  }
  if (/^\d{4}-\d\d-\d\d$/u.test(text)) return Temporal.PlainDate.from(text)
  const date = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/u.exec(text)
  if (!date) return null
  const month = months.findIndex((name) => name === date[1] || name.slice(0, 3) === date[1]) + 1
  if (!month) return null
  const result = Temporal.PlainDate.from(
    { month, day: Number(date[2]), year: Number(date[3] ?? today.year) },
    { overflow: 'reject' }
  )
  return !date[3] && Temporal.PlainDate.compare(result, today) < 0
    ? result.add({ years: 1 })
    : result
}

/**
 * Parses a bulk calendar cleanup request into a scope and date window.
 *
 * Requires a complete match and returns `null` if the text includes extra
 * qualifiers (such as exclusions like "except work") so restrictions are never
 * silently discarded.
 */
export function parseCalendarCleanup(
  text: string,
  localDate: string,
  timezone: string,
  weekStartsOn: Weekday
): BulkClearIntent | null {
  const input = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[,.!?]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  const command =
    /^(?:(?:please|can you|could you|would you|i want you to) )*(clear(?: out)?|delete|remove|erase|wipe|empty|purge|get rid of|free up) (.+?)(?: please)?$/u.exec(
      input
    )
  if (!command?.[2]) return null
  let tail = command[2].replace(/^(?:(?:all|of|my|the|entire|whole) )+/u, '')
  const period = /^(past|previous|future|upcoming|completed|done) (.+)$/u.exec(tail)
  if (period) tail = period[2]!
  const target =
    /^(events and reminders|reminders and events|calendar and reminders|reminders|tasks|events|calendar|schedule|agenda|day)\b\s*/u.exec(
      tail
    )
  if (!target && !/^(?:clear|free up)/u.test(command[1]!)) return null
  const scope: BulkClearScope = target?.[1]?.includes(' and ')
    ? 'both'
    : /^(?:reminders|tasks)$/u.test(target?.[1] ?? '')
      ? 'reminders'
      : 'events'
  tail = tail
    .slice(target?.[0].length ?? 0)
    .replace(/^(?:on|for|from|in|of) /u, '')
    .replace(/^the /u, '')
  if (period) {
    if (!target || tail) return null
    tail = period[1]!
  }
  if (!tail && target?.[1] === 'day') tail = 'today'
  if (!tail || (!target && /^(past|previous|future|upcoming)$/u.test(tail))) return null
  const today = Temporal.PlainDate.from(localDate)
  const window: CleanupWindow = { start: null, end: null, completedOnly: false, timezone }
  try {
    if (tail === 'completed' || tail === 'done') {
      if (scope !== 'reminders' || !target) return null
      window.completedOnly = true
    } else if (/^(?:past|previous|the past)$/u.test(tail))
      window.end = today.subtract({ days: 1 }).toString()
    else if (/^(?:upcoming|future)$/u.test(tail)) window.start = today.add({ days: 1 }).toString()
    else if (/^(?:this|last|next) (?:week|month)$/u.test(tail)) {
      const shift = tail.startsWith('last') ? -1 : tail.startsWith('next') ? 1 : 0
      const month = tail.endsWith('month')
      const first = month
        ? today.with({ day: 1 }).add({ months: shift })
        : today
            .subtract({ days: (today.dayOfWeek - 1 - weekdays.indexOf(weekStartsOn) + 7) % 7 })
            .add({ weeks: shift })
      window.start = first.toString()
      window.end = first.add({ days: month ? first.daysInMonth - 1 : 6 }).toString()
    } else {
      const bound = /^(before|after|through|starting) (.+)$/u.exec(tail)
      const parts = (bound?.[2] ?? tail).split(/ (?:through|to) /u)
      if (parts.length > 2 || (bound && parts.length !== 1)) return null
      const start = day(parts[0]!, today)
      if (!start) return null
      if (bound) {
        if (bound[1] === 'before' || bound[1] === 'through')
          window.end = start.subtract({ days: bound[1] === 'before' ? 1 : 0 }).toString()
        else window.start = start.add({ days: bound[1] === 'after' ? 1 : 0 }).toString()
      } else {
        const end = parts.length === 2 ? day(parts[1]!, today) : start
        if (!end || Temporal.PlainDate.compare(end, start) < 0) return null
        window.start = start.toString()
        window.end = end.toString()
      }
    }
  } catch {
    return null
  }
  return { scope, window }
}

/** Formats a cleanup window as a concise user-facing phrase for confirmation prompts. */
export function cleanupLabel(window: CleanupWindow): string {
  if (window.completedOnly) return 'marked complete'
  if (!window.start) return `through ${window.end}`
  if (!window.end) return `from ${window.start} onward`
  return window.start === window.end
    ? `on ${window.start}`
    : `from ${window.start} through ${window.end}`
}

/**
 * Selects non-recurring events and reminders wholly covered by the cleanup intent.
 *
 * When a date window is present, recurring items are excluded so partial date
 * clears do not unexpectedly delete entire series.
 */
export function cleanupSelection(
  intent: BulkClearIntent,
  events: EventEntity[],
  reminders: ReminderEntity[]
) {
  const w = intent.window
  const local = (utc: string, zone: string, exclusive = false) =>
    Temporal.Instant.from(utc)
      .subtract({ nanoseconds: exclusive ? 1 : 0 })
      .toZonedDateTimeISO(zone)
      .toPlainDate()
      .toString()
  const inside = (date: string) => (!w?.start || date >= w.start) && (!w?.end || date <= w.end)
  const selectedEvents =
    intent.scope === 'reminders'
      ? []
      : events.filter((event) => {
          if (!w) return true
          if (w.completedOnly || event.recurrence) return false
          const zone = event.allDay ? event.timezone : w.timezone
          return inside(local(event.startUtc, zone)) && inside(local(event.endUtc, zone, true))
        })
  const selectedReminders =
    intent.scope === 'events'
      ? []
      : reminders.filter((reminder) => {
          if (!w) return true
          if (reminder.recurrence) return false
          return w.completedOnly
            ? reminder.status === 'completed'
            : Boolean(reminder.dueAtUtc && inside(local(reminder.dueAtUtc, w.timezone)))
        })
  return { events: selectedEvents, reminders: selectedReminders }
}
