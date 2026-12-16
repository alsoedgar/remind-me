import type { AssistantProposal } from '@remind-me/contracts'
import { recurrenceLabel } from '../calendar-utils'

export interface ProposalDetails {
  action: string
  title: string
  rows: [string, string][]
}

/** These are already wall-clock values in the form's timezone, including inclusive all-day ends. */
export function proposalDetails(proposal: AssistantProposal, locale: string): ProposalDetails {
  const { payload } = proposal
  if (payload.kind === 'batch') {
    return {
      action: 'Review together',
      title: `${payload.items.length} calendar changes`,
      rows: []
    }
  }
  if (payload.kind !== 'event-save' && payload.kind !== 'reminder-save') {
    return { action: 'Review change', title: proposal.summary, rows: [] }
  }
  const date = (day: string): string =>
    new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    }).format(new Date(`${day}T00:00:00Z`))
  const time = (clock: string): string =>
    new Intl.DateTimeFormat(locale, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC'
    }).format(new Date(`2000-01-01T${clock}Z`))
  const rows: [string, string][] = []
  const form = payload.form
  const verb =
    proposal.operation === 'event.move'
      ? 'Move'
      : proposal.operation === 'event.duplicate'
        ? 'Duplicate'
        : form.id
          ? 'Update'
          : 'Create'
  if (payload.kind === 'event-save') {
    const { startDate, endDate, startTime, endTime, allDay, location, description } = payload.form
    const spansDays = startDate !== endDate
    if (allDay || !startTime || !endTime) {
      rows.push(['All day', spansDays ? `${date(startDate)} – ${date(endDate)}` : date(startDate)])
    } else if (spansDays) {
      rows.push(['Starts', `${date(startDate)} · ${time(startTime)}`])
      rows.push(['Ends', `${date(endDate)} · ${time(endTime)}`])
    } else {
      rows.push(['When', `${date(startDate)}\n${time(startTime)} – ${time(endTime)}`])
    }
    if (location) rows.push(['Where', location])
    if (description) rows.push(['Notes', description])
  } else {
    const { dueDate, dueTime, notes } = payload.form
    rows.push(['Due', dueDate && dueTime ? `${date(dueDate)} · ${time(dueTime)}` : 'No due date'])
    if (notes) rows.push(['Notes', notes])
  }
  const rule = form.recurrence
  if (rule) {
    const days =
      rule.byWeekday.map((day) => day[0]!.toUpperCase() + day.slice(1, 3)).join(', ') ||
      rule.byMonthDay.map((day) => `Day ${day}`).join(', ')
    const ends =
      rule.end.kind === 'until'
        ? `Until ${date(rule.end.date)}`
        : rule.end.kind === 'count'
          ? `${rule.end.count} occurrences`
          : ''
    rows.push(['Repeats', [recurrenceLabel(rule), days, ends].filter(Boolean).join(' · ')])
  }
  if (payload.kind === 'event-save' ? !payload.form.allDay : payload.form.dueDate)
    rows.push(['Time zone', form.timezone])
  return {
    action: `${verb} ${payload.kind === 'event-save' ? 'event' : 'reminder'}`,
    title: form.title,
    rows
  }
}
