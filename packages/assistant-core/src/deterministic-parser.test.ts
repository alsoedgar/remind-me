import { describe, expect, it } from 'vitest'
import {
  eventEntitySchema,
  reminderEntitySchema,
  type EventEntity,
  type ReminderEntity
} from '@remind-me/contracts'
import { parseCalendarText, type DeterministicParserContext } from './deterministic-parser'

function event(id: string, title: string): EventEntity {
  return eventEntitySchema.parse({
    id,
    calendarId: 'calendar:local',
    title,
    description: '',
    location: '',
    startUtc: '2026-08-28T14:00:00.000Z',
    endUtc: '2026-08-28T15:00:00.000Z',
    timezone: 'America/Chicago',
    allDay: false,
    recurrence: null,
    status: 'active',
    provenance: 'manual',
    createdAt: '2026-08-20T12:00:00.000Z',
    updatedAt: '2026-08-20T12:00:00.000Z'
  })
}

function reminder(id: string, title: string): ReminderEntity {
  return reminderEntitySchema.parse({
    id,
    calendarId: 'calendar:local',
    title,
    notes: '',
    dueAtUtc: '2026-08-24T23:00:00.000Z',
    timezone: 'America/Chicago',
    recurrence: null,
    status: 'active',
    completedAt: null,
    provenance: 'manual',
    createdAt: '2026-08-20T12:00:00.000Z',
    updatedAt: '2026-08-20T12:00:00.000Z'
  })
}

function parse(
  text: string,
  options: {
    previousUserText?: string | null
    events?: EventEntity[]
    reminders?: ReminderEntity[]
    focusedEventIds?: string[]
    focusedReminderIds?: string[]
  } = {}
) {
  const context: DeterministicParserContext = {
    requestId: 'request:test',
    text,
    previousUserText: options.previousUserText ?? null,
    nowUtc: '2026-08-23T17:00:00.000Z',
    localDate: '2026-08-23',
    timezone: 'America/Chicago',
    locale: 'en-US',
    events: options.events ?? [],
    reminders: options.reminders ?? [],
    focusedEventIds: options.focusedEventIds ?? [],
    focusedReminderIds: options.focusedReminderIds ?? []
  }
  return parseCalendarText(context).draft
}

describe('deterministic calendar parser', () => {
  it('keeps durations before the title and rejects contradictory durations', () => {
    const meeting = parse('Schedule a 30-minute meeting with Alex tomorrow at 3 PM')
    expect(meeting.fields.title?.value).toBe('meeting with Alex')
    expect(meeting.fields.when?.value.durationMinutes).toBe(30)
    expect(
      parse('Book a forty five minute catch up tomorrow at noon').fields.when?.value.durationMinutes
    ).toBe(45)
    expect(parse('Book a 30 minute call tomorrow at noon for 45 minutes').operation).toBe(
      'assistant.clarify'
    )
  })
  it('uses a trailing year for both ends of a past or cross-year date range', () => {
    const past = parse('Add conference from September 2 through September 4, 2025')
    expect(past.fields.when?.value.start.date).toEqual({ kind: 'absolute', date: '2025-09-02' })
    expect(past.fields.when?.value.end?.date).toEqual({ kind: 'absolute', date: '2025-09-04' })
    const crossing = parse('Add holiday from December 28 through January 3, 2027')
    expect(crossing.fields.when?.value.start.date).toEqual({ kind: 'absolute', date: '2026-12-28' })
    expect(crossing.fields.when?.value.end?.date).toEqual({ kind: 'absolute', date: '2027-01-03' })
  })
  it.each(['no due date', 'without a due date', 'without due dates', 'undated', 'someday'])(
    'understands an explicit %s reminder',
    (suffix) => {
      const draft = parse(`Remind me to buy oat milk, ${suffix}`)
      expect(draft.operation).toBe('reminder.create')
      expect(draft.fields.title?.value).toBe('buy oat milk')
      expect(draft.fields.when).toBeNull()
      expect(draft.recurrence).toBeNull()
    }
  )

  it.each([
    'in 0 minutes',
    'in 90 seconds',
    'today or tomorrow at 6 PM',
    'tomorrow at 3 PM or 4 PM',
    'every 400 days at 9 AM',
    'daily at 9 AM for 20000 occurrences',
    'daily at 9 AM until next month',
    'in 2 hours tomorrow',
    'in 10 minutes or 20 minutes',
    'next week',
    'when I get home',
    'on February 30',
    'on 2/30',
    'on 2026-02-30'
  ])('asks about unresolved timing instead of silently dropping %s', (timing) => {
    expect(parse(`Remind me to call Mom ${timing}`).operation).toBe('assistant.clarify')
  })

  it.each([
    ['Remind me to call Mom in 2 hours', 'call Mom', '14:00'],
    ['Remind me in 15 minutes to check the oven', 'check the oven', '12:15'],
    ['Remind me to put away groceries in twenty five minutes', 'put away groceries', '12:25'],
    ['Remind me to stretch in an hour and a half', 'stretch', '13:30'],
    ['Remind me tomorrow morning to call Mom at 9:00 AM', 'call Mom', '09:00'],
    ['Remind me to call Pat at 7 tonight', 'call Pat', '19:00']
  ])(
    'resolves the exact reminder and keeps timing out of the title for %s',
    (text, title, time) => {
      const draft = parse(text)
      expect(draft.operation).toBe('reminder.create')
      expect(draft.fields.title?.value).toBe(title)
      expect(draft.fields.when?.value.start.time).toBe(time)
    }
  )

  it('selects the next future daily or weekday reminder when no start date is given', () => {
    for (const cadence of ['every weekday', 'daily', 'every day']) {
      const draft = parse(`Remind me to drink water ${cadence} at 8 AM`)
      expect(draft.fields.when?.value.start).toEqual({
        date: { kind: 'absolute', date: '2026-08-24' },
        time: '08:00'
      })
      expect(draft.recurrence?.frequency).toBe(cadence === 'every weekday' ? 'weekly' : 'daily')
    }
  })

  it('keeps the explicit year in short ranges and distinguishes dates from clock ranges', () => {
    const span = parse('Add conference January 3–5, 2028').fields.when!.value
    expect(span.start.date).toEqual({ kind: 'absolute', date: '2028-01-03' })
    expect(span.end?.date).toEqual({ kind: 'absolute', date: '2028-01-05' })
    const lunch = parse('Add lunch tomorrow from 11:30–12:30pm').fields.when!.value
    expect(lunch.start.time).toBe('11:30')
    expect(lunch.end?.time).toBe('12:30')
  })

  it('uses the local date for calendar delays and preserves a title that contains a day part', () => {
    const draft = parse('Remind me in two days to call Mom at 7 PM')
    expect(draft.fields.title?.value).toBe('call Mom')
    expect(draft.fields.when?.value.start).toEqual({
      date: { kind: 'relative-day', offset: 2 },
      time: '19:00'
    })
    expect(parse('Schedule morning run Friday at 7 AM').fields.title?.value).toBe('morning run')
    const call = parse('Schedule a call Friday at 11 AM for 15 minutes at Town Hall')
    expect(call.fields.location?.value).toBe('Town Hall')
    expect(call.fields.when?.value.durationMinutes).toBe(15)
  })

  it('separates recurrence starts, repeat limits and weekdays', () => {
    const daily = parse('Remind me to stretch every 2 days at 6 PM until August 30')
    expect(daily.fields.when?.value.start.date).toEqual({ kind: 'absolute', date: '2026-08-23' })
    expect(daily.recurrence).toMatchObject({
      frequency: 'daily',
      interval: 2,
      end: { kind: 'until', date: '2026-08-30' }
    })
    const weekly = parse('Schedule training every other Monday at 9 AM until Friday')
    expect(weekly.recurrence).toMatchObject({
      frequency: 'weekly',
      interval: 2,
      byWeekday: ['monday'],
      end: { kind: 'until', date: '2026-08-28' }
    })
    expect(parse('Remind me to walk daily at 7 AM for five occurrences').recurrence?.end).toEqual({
      kind: 'count',
      count: 5
    })
    expect(parse('Remind me to walk daily at 7').ambiguities[0]?.options).toEqual(['AM', 'PM'])
  })

  it('uses a specific clock instead of the whole day part', () => {
    const draft = parse('Remind me to walk tomorrow morning at 7')
    expect(draft.fields.when?.value.start.time).toBe('07:00')
    expect(draft.fields.when?.value.end).toBeNull()
    expect(parse('Am I free tomorrow morning at 10?').fields.when?.value.start.time).toBe('10:00')
  })

  it('lets a user choose no due date while answering a reminder question', () => {
    const draft = parse('no due date', { previousUserText: 'Remind me to call Mom tomorrow' })
    expect(draft.operation).toBe('reminder.create')
    expect(draft.fields.title?.value).toBe('call Mom')
    expect(draft.fields.when).toBeNull()
  })
  it.each([
    ['Remind me to call Mom tomorrow at 6 PM', 'reminder.create'],
    ['Remind me tomorrow at 6 PM to call Mom', 'reminder.create'],
    ['Remember to water plants on Monday at 8 AM', 'reminder.create'],
    ['Set a reminder for submit report on 9/2 at 10:30 AM', 'reminder.create'],
    ['Block focus time Friday from 2 PM to 4 PM', 'event.create'],
    ['Schedule lunch with Maya tomorrow at noon', 'event.create'],
    ['Lunch with Maya Friday at 1 PM', 'event.create'],
    ['Add birthday all-day on June 4', 'event.create'],
    ['What do I have today?', 'calendar.list'],
    ["What's scheduled next Monday?", 'calendar.list'],
    ['What classes do I have next Monday?', 'calendar.list'],
    ['What does next Monday look like?', 'calendar.list'],
    ['What does tomorrow look like?', 'calendar.list'],
    ['What did I have yesterday?', 'calendar.list'],
    ['What was on my schedule last Monday?', 'calendar.list'],
    ["What's next?", 'calendar.list'],
    ['whats tmr?', 'calendar.list'],
    ["What's my next event?", 'calendar.list'],
    ["What's my first class today?", 'calendar.list'],
    ['Which class comes second today?', 'calendar.list'],
    ['In what room is my first class today?', 'calendar.list'],
    ['Show my upcoming events', 'calendar.list'],
    ['What assignments are due today?', 'calendar.list'],
    ['Do I have any upcoming assignments?', 'calendar.list'],
    ['What exams do I have next week?', 'calendar.list'],
    ["What's my next assignment?", 'calendar.list'],
    ["What's due today?", 'calendar.list'],
    ["What's on my calendar next week?", 'calendar.list'],
    ['Show my schedule Friday', 'calendar.list'],
    ['Summarize tomorrow with details', 'calendar.list'],
    ['Walk me through Friday', 'calendar.list'],
    ['Am I free next Tuesday afternoon?', 'calendar.availability'],
    ['Is the time open tomorrow from 9 AM to 10 AM?', 'calendar.availability'],
    ['Any conflicts this week?', 'calendar.conflicts'],
    ['Find dentist', 'calendar.search'],
    ['When is team sync?', 'calendar.search'],
    ['Where is team sync?', 'calendar.search']
  ])('maps “%s” to %s', (text, operation) => {
    expect(parse(text).operation).toBe(operation)
  })

  it('extracts grounded reminder fields and a daily recurrence', () => {
    const draft = parse('Remind me to water plants tomorrow at 8 AM every day for 5 times')
    expect(draft.fields.title?.value).toBe('water plants')
    expect(draft.fields.when?.value.start.time).toBe('08:00')
    expect(draft.fields.when?.value.start.date).toEqual({ kind: 'relative-day', offset: 1 })
    expect(draft.recurrence).toEqual({
      frequency: 'daily',
      interval: 1,
      byWeekday: [],
      byMonthDay: [],
      end: { kind: 'count', count: 5 }
    })
  })

  it('creates an undated reminder when no schedule is requested', () => {
    const draft = parse('Remind me to buy oat milk')

    expect(draft.operation).toBe('reminder.create')
    expect(draft.fields.title?.value).toBe('buy oat milk')
    expect(draft.fields.when).toBeNull()
    expect(draft.recurrence).toBeNull()
  })

  it('understands a reminder action placed after the date and time', () => {
    const draft = parse('Remind me tomorrow at 6 PM to call Mom')
    expect(draft.fields.title?.value).toBe('call Mom')
    expect(draft.fields.when?.value.start.time).toBe('18:00')
  })

  it('extracts an explicit event range', () => {
    const draft = parse('Block focus time Friday from 2 PM to 4 PM')
    expect(draft.fields.title?.value).toBe('focus time')
    expect(draft.fields.when?.value).toMatchObject({
      start: { time: '14:00' },
      end: { time: '16:00' },
      allDay: false
    })
    expect(draft.recurrence).toBeNull()
  })

  it('accepts compact ranges while keeping missing meridiems ambiguous', () => {
    const compact = parse('Add Calc III exam on October 31 from 6pm-7:30pm')
    const inherited = parse('Add Calc III exam on October 31 from 6-7:30 PM')
    const canonicalDate = parse('Add Calc III exam 2026-10-31 from 6:00 PM to 7:30 PM')
    const malformed = parse('Add Calc III exam on October 31 6:7-30')

    expect(compact.fields.when?.value).toMatchObject({
      start: { time: '18:00' },
      end: { time: '19:30' }
    })
    expect(inherited.fields.when?.value).toMatchObject({
      start: { time: '18:00' },
      end: { time: '19:30' }
    })
    expect(canonicalDate.fields.when?.value).toMatchObject({
      start: { date: { kind: 'absolute', date: '2026-10-31' }, time: '18:00' },
      end: { time: '19:30' }
    })
    expect(malformed.operation).toBe('assistant.clarify')
    expect(malformed.ambiguities[0]?.code).toBe('missing-time')
  })

  it('keeps polite reminder requests as reminders and never discards a duration', () => {
    const reminder = parse('Can you add a reminder for call Mom tomorrow at 6 PM')
    const ranged = parse(
      'Can you add a reminder for my Calc III exam on October 31 from 6 PM to 7:30 PM'
    )

    expect(reminder.operation).toBe('reminder.create')
    expect(reminder.fields.title?.value).toBe('call Mom')
    expect(ranged.operation).toBe('assistant.clarify')
    expect(ranged.ambiguities[0]).toMatchObject({
      code: 'unsupported-expression',
      options: ['Create calendar events']
    })
  })

  it('only treats a named weekday as recurring when the user says every', () => {
    const once = parse('Schedule yoga Monday at 7 AM')
    const weekly = parse('Schedule yoga every Monday at 7 AM')
    expect(once.recurrence).toBeNull()
    expect(weekly.recurrence).toMatchObject({
      frequency: 'weekly',
      byWeekday: ['monday']
    })
  })

  it('parses inclusive multi-day event and schedule windows', () => {
    const eventDraft = parse('Add conference from September 2 through September 4, 2026')
    const queryDraft = parse('What do I have from Monday through Friday?')
    expect(eventDraft.operation).toBe('event.create')
    expect(eventDraft.fields.title?.value).toBe('conference')
    expect(eventDraft.fields.when?.value).toMatchObject({
      start: { date: { kind: 'absolute', date: '2026-09-02' }, time: null },
      end: { date: { kind: 'absolute', date: '2026-09-04' }, time: null },
      allDay: true
    })
    expect(queryDraft.operation).toBe('calendar.list')
    expect(queryDraft.fields.when?.value.end?.date).toEqual({
      kind: 'weekday',
      weekday: 'friday',
      relation: 'this'
    })
  })

  it('keeps past dates in the past and supports broader calendar periods', () => {
    const yesterday = parse('What did I have yesterday?')
    const lastMonday = parse('What was on my schedule last Monday?')
    const lastWeek = parse('What did I have last week?')
    const thisMonth = parse('Show my calendar this month')
    const upcoming = parse("What's next?")
    const yearlessPast = parse('What did I have on August 20?')

    expect(yesterday.fields.when?.value.start.date).toEqual({
      kind: 'relative-day',
      offset: -1
    })
    expect(lastMonday.fields.when?.value.start.date).toEqual({
      kind: 'absolute',
      date: '2026-08-17'
    })
    expect(lastWeek.fields.when?.value).toMatchObject({
      start: { date: { kind: 'absolute', date: '2026-08-10' } },
      end: { date: { kind: 'absolute', date: '2026-08-16' } }
    })
    expect(thisMonth.fields.when?.value).toMatchObject({
      start: { date: { kind: 'absolute', date: '2026-08-01' } },
      end: { date: { kind: 'absolute', date: '2026-08-31' } }
    })
    expect(upcoming.fields.when?.value).toMatchObject({
      start: { date: { kind: 'absolute', date: '2026-08-23' } },
      end: { date: { kind: 'absolute', date: '2026-09-22' } }
    })
    expect(yearlessPast.fields.when?.value.start.date).toEqual({
      kind: 'absolute',
      date: '2026-08-20'
    })
  })

  it('does not silently collapse a multi-day reminder into one due date', () => {
    const draft = parse(
      'Remind me to check the exhibit from September 2 through September 4, 2026 at 6 PM'
    )
    expect(draft.operation).toBe('assistant.clarify')
    expect(draft.ambiguities[0]?.code).toBe('unsupported-expression')
  })

  it('asks before choosing an ambiguous twelve-hour clock time', () => {
    const draft = parse('Book dinner tomorrow at 6')
    expect(draft.operation).toBe('assistant.clarify')
    expect(draft.ambiguities[0]?.code).toBe('missing-time')
  })

  it('asks for missing reminder time and missing availability date', () => {
    expect(parse('Remind me to call Mom tomorrow').ambiguities[0]?.code).toBe('missing-time')
    expect(parse('Am I free at 2 PM?').ambiguities[0]?.code).toBe('missing-date')
  })

  it('uses a short clarification reply with the previous request', () => {
    const draft = parse('at 6 PM', {
      previousUserText: 'Remind me to call Mom tomorrow'
    })
    expect(draft.operation).toBe('reminder.create')
    expect(draft.fields.title?.value).toBe('call Mom')
    expect(draft.fields.when?.value.start.time).toBe('18:00')
  })

  it('uses recent question context for short read-only follow-ups', () => {
    const schedule = parse('What about Friday?', {
      previousUserText: 'What do I have Thursday?'
    })
    const availability = parse('How about 3 PM?', {
      previousUserText: 'Am I free Friday at 2 PM?'
    })

    expect(schedule.operation).toBe('calendar.list')
    expect(schedule.fields.when?.value.start.date).toEqual({
      kind: 'weekday',
      weekday: 'friday',
      relation: 'this'
    })
    expect(availability.operation).toBe('calendar.availability')
    expect(availability.fields.when?.value.start.time).toBe('15:00')
  })

  it('retrieves event and reminder targets before mutations', () => {
    const events = [event('event:sync', 'Team sync')]
    const reminders = [reminder('reminder:plants', 'Water plants')]
    const moved = parse('Move team sync to Friday at 2 PM', { events, reminders })
    const renamed = parse('Rename team sync to planning session', { events, reminders })
    const completed = parse('Mark water plants done', { events, reminders })
    const deleted = parse('Delete team sync', { events, reminders })
    expect(moved.operation).toBe('event.move')
    expect(moved.selection?.eventIds).toEqual(['event:sync'])
    expect(renamed.operation).toBe('event.update')
    expect(renamed.fields.title?.value).toBe('planning session')
    expect(completed.operation).toBe('reminder.complete')
    expect(completed.selection?.reminderIds).toEqual(['reminder:plants'])
    expect(deleted.operation).toBe('event.delete')
  })

  it('retrieves a saved target when its words contain small typos', () => {
    const events = [event('event:sync', 'Team sync')]
    const moved = parse('Move teem sycn to Friday at 2 PM', { events })
    expect(moved.operation).toBe('event.move')
    expect(moved.selection?.eventIds).toEqual(['event:sync'])
  })

  it('preserves stored event details when a move changes only the day or only the time', () => {
    const events = [event('event:sync', 'Team sync')]
    const dayOnly = parse('Move team sync to Monday', { events })
    const timeOnly = parse('Move team sync to 4 PM', { events })

    expect(dayOnly.fields.when?.value).toMatchObject({
      start: {
        date: { kind: 'weekday', weekday: 'monday', relation: 'this' },
        time: '09:00'
      },
      end: null,
      allDay: false
    })
    expect(timeOnly.fields.when?.value).toMatchObject({
      start: { date: { kind: 'absolute', date: '2026-08-28' }, time: '16:00' },
      end: null,
      allDay: false
    })
  })

  it('duplicates events and reuses their time when only a new day is supplied', () => {
    const events = [event('event:sync', 'Team sync')]
    const duplicated = parse('Duplicate team sync to Monday', { events })
    expect(duplicated.operation).toBe('event.duplicate')
    expect(duplicated.selection?.eventIds).toEqual(['event:sync'])
    expect(duplicated.fields.when?.value).toMatchObject({
      start: { date: { kind: 'weekday', weekday: 'monday' }, time: '09:00' },
      end: { time: '10:00' }
    })
  })

  it('updates a whole series with an exact custom weekday set', () => {
    const events = [event('event:sync', 'Team sync')]
    const updated = parse(
      'Change team sync to repeat on Mondays, Wednesdays and Fridays until December 4, 2026',
      { events }
    )
    expect(updated.operation).toBe('event.update')
    expect(updated.scope).toBe('series')
    expect(updated.recurrence).toEqual({
      frequency: 'weekly',
      interval: 1,
      byWeekday: ['monday', 'wednesday', 'friday'],
      byMonthDay: [],
      end: { kind: 'until', date: '2026-12-04' }
    })
  })

  it('clarifies equally plausible targets instead of mutating both', () => {
    const draft = parse('Delete project review', {
      events: [event('event:one', 'Project review'), event('event:two', 'Project review')]
    })
    expect(draft.operation).toBe('assistant.clarify')
    expect(draft.ambiguities[0]?.code).toBe('multiple-targets')
  })

  it('resolves singular dialogue references only through an explicit focused entity', () => {
    const events = [event('event:review', 'Design review')]
    const read = parse('Where is it?', {
      events,
      focusedEventIds: ['event:review']
    })
    expect(read.operation).toBe('calendar.search')
    expect(read.selection?.eventIds).toEqual(['event:review'])

    const move = parse('Move that one to Monday at 3 PM', {
      events,
      focusedEventIds: ['event:review']
    })
    expect(move.operation).toBe('event.move')
    expect(move.selection?.eventIds).toEqual(['event:review'])

    const stale = parse('Where is it?', { events })
    expect(stale.operation).toBe('assistant.clarify')
    expect(stale.ambiguities[0]?.code).toBe('unclear-reference')
  })

  it('resolves ordinal dialogue targets by exact focused ID, even with duplicate titles', () => {
    const events = [
      event('event:office-hours:first', 'Office hours'),
      event('event:office-hours:second', 'Office hours')
    ]
    const focus = events.map((candidate) => candidate.id)

    const moved = parse('Move the second one to Monday at 3 PM', {
      events,
      focusedEventIds: focus
    })
    expect(moved.operation).toBe('event.move')
    expect(moved.selection?.eventIds).toEqual(['event:office-hours:second'])

    const deleted = parse('Delete the last event', { events, focusedEventIds: focus })
    expect(deleted.operation).toBe('event.delete')
    expect(deleted.selection?.eventIds).toEqual(['event:office-hours:second'])

    const outOfRange = parse('Delete the third one', { events, focusedEventIds: focus })
    expect(outOfRange.operation).toBe('assistant.clarify')
    expect(outOfRange.ambiguities[0]).toMatchObject({ code: 'unclear-reference' })
  })

  it('resolves focused items by stored time or location without confusing the move destination', () => {
    const morning = {
      ...event('event:office-hours:morning', 'Office hours'),
      location: 'Library 201'
    }
    const afternoon = {
      ...event('event:office-hours:afternoon', 'Office hours'),
      location: 'Studio B',
      startUtc: '2026-08-28T20:00:00.000Z',
      endUtc: '2026-08-28T21:00:00.000Z'
    }
    const events = [morning, afternoon]
    const focus = events.map((candidate) => candidate.id)

    const moved = parse('Move the 3 PM one to Saturday at 4 PM', {
      events,
      focusedEventIds: focus
    })
    expect(moved.operation).toBe('event.move')
    expect(moved.selection?.eventIds).toEqual(['event:office-hours:afternoon'])
    expect(moved.fields.when?.value).toMatchObject({
      start: { date: { kind: 'weekday', weekday: 'saturday' }, time: '16:00' }
    })

    const deleted = parse('Delete the one in Studio B', { events, focusedEventIds: focus })
    expect(deleted.operation).toBe('event.delete')
    expect(deleted.selection?.eventIds).toEqual(['event:office-hours:afternoon'])

    const deletedByTime = parse('Delete the 3 PM one', { events, focusedEventIds: focus })
    expect(deletedByTime.operation).toBe('event.delete')
    expect(deletedByTime.selection?.eventIds).toEqual(['event:office-hours:afternoon'])
    expect(deletedByTime.selection?.query?.sourceSpan).toEqual({ start: 11, end: 19 })

    const reminders = [
      { ...reminder('reminder:morning', 'Pack bag'), dueAtUtc: '2026-08-24T14:00:00.000Z' },
      reminder('reminder:evening', 'Water plants')
    ]
    const completed = parse('Complete the evening one', {
      reminders,
      focusedReminderIds: reminders.map((candidate) => candidate.id)
    })
    expect(completed.operation).toBe('reminder.complete')
    expect(completed.selection?.reminderIds).toEqual(['reminder:evening'])

    const ambiguous = parse('Delete the one in Studio B', {
      events: [morning, afternoon, { ...morning, id: 'event:studio:second', location: 'Studio B' }],
      focusedEventIds: focus.concat('event:studio:second')
    })
    expect(ambiguous.operation).toBe('assistant.clarify')
    expect(ambiguous.ambiguities[0]).toMatchObject({ code: 'multiple-targets' })
  })

  it('clarifies a singular pronoun when several recent items remain in focus', () => {
    const events = [event('event:review', 'Design review'), event('event:sync', 'Project sync')]
    const draft = parse('Delete it', {
      events,
      focusedEventIds: events.map((candidate) => candidate.id)
    })
    expect(draft.operation).toBe('assistant.clarify')
    expect(draft.ambiguities[0]).toMatchObject({
      code: 'multiple-targets',
      options: ['Design review', 'Project sync']
    })
  })

  it('clarifies recurring scope and accepts an explicit whole-series request', () => {
    const weeklyYoga = {
      ...event('event:yoga', 'Yoga'),
      recurrence: {
        frequency: 'weekly' as const,
        interval: 1,
        byWeekday: ['friday' as const],
        byMonthDay: [],
        end: { kind: 'never' as const }
      }
    }
    const unclear = parse('Delete yoga', { events: [weeklyYoga] })
    const series = parse('Delete yoga the entire series', { events: [weeklyYoga] })
    expect(unclear.operation).toBe('assistant.clarify')
    expect(unclear.ambiguities[0]?.code).toBe('unclear-scope')
    expect(series.operation).toBe('event.delete')
    expect(series.scope).toBe('series')
  })

  it('parses polite and direct dated-label requests as all-day event creates', () => {
    const parseInDec = (text: string) =>
      parseCalendarText({
        requestId: 'request:dated-label',
        text,
        previousUserText: null,
        nowUtc: '2026-12-30T18:00:00.000Z',
        localDate: '2026-12-30',
        timezone: 'America/Chicago',
        locale: 'en-US',
        events: [],
        reminders: [],
        focusedEventIds: [],
        focusedReminderIds: []
      })

    const polite = parseInDec('can you mark january 19th as the first day of school at UIUC?')
    expect(polite.matchedPattern).toBe('event-create')
    expect(polite.draft.operation).toBe('event.create')
    expect(polite.draft.fields.title?.value).toBe('first day of school')
    expect(polite.draft.fields.location?.value).toBe('UIUC')
    expect(polite.draft.fields.when?.value).toEqual({
      start: { date: { kind: 'absolute', date: '2027-01-19' }, time: null },
      end: null,
      allDay: true,
      timezone: null
    })

    const direct = parseInDec('mark january 19th as the first day of school at UIUC')
    expect(direct.draft.operation).toBe('event.create')
    expect(direct.draft.fields.title?.value).toBe('first day of school')
    expect(direct.draft.fields.location?.value).toBe('UIUC')
    expect(direct.draft.fields.when?.value.allDay).toBe(true)
    expect(direct.draft.fields.when?.value.start.date).toEqual({
      kind: 'absolute',
      date: '2027-01-19'
    })

    const withLast = parseInDec('mark january 19th as the last day of break')
    expect(withLast.draft.operation).toBe('event.create')
    expect(withLast.draft.fields.title?.value).toBe('last day of break')
    expect(withLast.draft.fields.location).toBeNull()
    expect(withLast.draft.fields.when?.value.start.date).toEqual({
      kind: 'absolute',
      date: '2027-01-19'
    })
  })

  it.each([
    'save january 19th as first day of school',
    'put january 19th down as first day of school',
    'note january 19th as first day of school',
    'flag january 19th as first day of school',
    'label january 19th as first day of school',
    'block january 19th for first day of school',
    'set january 19th as first day of school'
  ])('parses dated-label verb variant: %s', (text) => {
    const result = parseCalendarText({
      requestId: 'request:dated-label-variant',
      text,
      previousUserText: null,
      nowUtc: '2026-12-30T18:00:00.000Z',
      localDate: '2026-12-30',
      timezone: 'America/Chicago',
      locale: 'en-US',
      events: [],
      reminders: [],
      focusedEventIds: [],
      focusedReminderIds: []
    })
    expect(result.matchedPattern).toBe('event-create')
    expect(result.draft.operation).toBe('event.create')
    expect(result.draft.fields.title?.value).toBe('first day of school')
    expect(result.draft.fields.when?.value).toEqual({
      start: { date: { kind: 'absolute', date: '2027-01-19' }, time: null },
      end: null,
      allDay: true,
      timezone: null
    })
  })

  it('extracts trailing locations and preserves existing dated-label edge cases', () => {
    const atPlace = parse('mark january 19th as first day of school at UIUC')
    expect(atPlace.fields.title?.value).toBe('first day of school')
    expect(atPlace.fields.location?.value).toBe('UIUC')

    const inPlace = parse('mark january 19th as spring conference in Chicago')
    expect(inPlace.fields.title?.value).toBe('spring conference')
    expect(inPlace.fields.location?.value).toBe('Chicago')

    const labeledPlace = parse('mark january 19th as orientation location: Illini Union')
    expect(labeledPlace.fields.title?.value).toBe('orientation')
    expect(labeledPlace.fields.location?.value).toBe('Illini Union')

    const noLocation = parse('mark january 19th as reading day')
    expect(noLocation.fields.title?.value).toBe('reading day')
    expect(noLocation.fields.location).toBeNull()

    const periodNotLocation = parse('mark january 19th as orientation in the morning')
    expect(periodNotLocation.fields.title?.value).toBe('orientation in the morning')
    expect(periodNotLocation.fields.location).toBeNull()

    const ranged = parse('block on january 19th through january 21st all day as winter retreat')
    expect(ranged.operation).toBe('event.create')
    expect(ranged.fields.title?.value).toBe('winter retreat')
    expect(ranged.fields.when?.value).toEqual({
      start: { date: { kind: 'absolute', date: '2027-01-19' }, time: null },
      end: { date: { kind: 'absolute', date: '2027-01-21' }, time: null },
      allDay: true,
      timezone: null
    })

    const repeatedWord = parse('save may 1st as may day')
    expect(repeatedWord.fields.title?.value).toBe('may day')
    expect(
      'save may 1st as may day'.slice(
        repeatedWord.fields.title!.sourceSpan!.start,
        repeatedWord.fields.title!.sourceSpan!.end
      )
    ).toBe('may day')

    const doneReminder = parse('mark buy milk as done', {
      reminders: [reminder('reminder:milk', 'buy milk')]
    })
    expect(doneReminder.operation).toBe('reminder.complete')
    expect(doneReminder.selection?.reminderIds).toEqual(['reminder:milk'])

    expect(parse('Add dinner tomorrow').operation).toBe('assistant.clarify')
    expect(parse('Add dinner tomorrow').ambiguities[0]?.code).toBe('missing-time')

    const createdReminder = parse('set a reminder to call Mom tomorrow at 5 PM')
    expect(createdReminder.operation).toBe('reminder.create')
    expect(createdReminder.fields.title?.value).toBe('call Mom')

    const timedLabel = parse('mark january 19th as dinner at 5 PM')
    expect(timedLabel.operation).not.toBe('event.create')
    expect(parse('block tomorrow for 2 hours').fields.when?.value.allDay).not.toBe(true)
  })

  it('rejects requests outside the local calendar domain', () => {
    expect(parse('Write me a poem about summer').operation).toBe('assistant.unsupported')
  })
})
