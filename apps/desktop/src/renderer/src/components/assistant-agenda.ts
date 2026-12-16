import type { AssistantConversation, CalendarSnapshot } from '@remind-me/contracts'
import { formatEventTime } from '../calendar-utils'

export interface AgendaReply {
  turnId: string
  rows: { key: string; day: string; time: string; title: string; reminder: boolean }[]
}

/** Enrich only the latest name list when every occurrence still matches the local snapshot. */
export function agendaReply(
  conversation: AssistantConversation | null,
  snapshot: CalendarSnapshot | null
): AgendaReply | null {
  const turn = conversation?.turns.at(-1)
  const state = conversation?.dialogueState
  const query = state?.lastQuery
  if (
    !snapshot ||
    !turn ||
    turn.role !== 'assistant' ||
    !state ||
    !query ||
    query.requestId !== turn.requestId ||
    query.operation !== 'calendar.list' ||
    /\b(?:names?|titles?|only|just)\b/iu.test(query.sourceText)
  )
    return null
  const frame = state.queryFrames.find((entry) => entry.frameId === state.activeQueryFrameId)
  if (
    !frame ||
    frame.continuationCursor ||
    frame.requestedFields.join() !== 'name' ||
    !frame.selectedItems.length ||
    frame.selectedItems.length > 8
  )
    return null
  const { locale, timezone } = snapshot.preferences
  const dayLabel = new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  })
  const rows: AgendaReply['rows'] = []
  for (const item of frame.selectedItems) {
    const start = item.occurrenceStart
    if (!start) return null
    const reminder = item.kind === 'reminder'
    const entity = reminder
      ? snapshot.reminders.find(
          (r) => r.id === item.id && r.dueAtUtc === start && r.status === 'active'
        )
      : snapshot.occurrences.find((e) => e.eventId === item.id && e.startUtc === start)
    if (!entity) return null
    const allDay = 'allDay' in entity && entity.allDay
    const zone = allDay ? entity.timezone : timezone
    const day =
      zone === timezone
        ? dayLabel.format(new Date(start))
        : new Intl.DateTimeFormat(locale, {
            timeZone: zone,
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric'
          }).format(new Date(start))
    rows.push({
      key: `${item.id}:${start}`,
      day,
      title: entity.title,
      reminder,
      time: formatEventTime(start, zone, locale, allDay)
    })
  }
  const names = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(
    rows.map((row) => row.title)
  )
  if (turn.text !== names && turn.text !== names + '.') return null
  return { turnId: turn.id, rows }
}
