import { describe, expect, it } from 'vitest'
import { normalizeVoiceTranscript } from '@remind-me/model-runtime'
import { parseCalendarCleanup } from './calendar-cleanup'

describe('calendar cleanup', () => {
  const parse = (text: string) =>
    parseCalendarCleanup(text, '2026-12-16', 'America/Chicago', 'monday')
  it.each([
    ['Clear tomorrow', 'events', '2026-12-17', '2026-12-17'],
    ['Please clear all past events', 'events', null, '2026-12-15'],
    ['Delete all future reminders', 'reminders', '2026-12-17', null],
    [
      'Clear events and reminders from 2026-12-30 through 2027-01-02',
      'both',
      '2026-12-30',
      '2027-01-02'
    ],
    ['Can you clear my schedule next week?', 'events', '2026-12-21', '2026-12-27'],
    ['Remove reminders before December 28th', 'reminders', null, '2026-12-27']
  ])('limits %s to local dates', (text, scope, start, end) => {
    expect(parse(text!)).toMatchObject({ scope, window: { start, end } })
  })
  it('only selects completed reminders when explicitly requested', () => {
    expect(parse(normalizeVoiceTranscript('CLEAR ALL FUTURE EVENTS'))).toEqual(
      parse('Clear future events')
    )
    expect(parse('Clear completed reminders')).toMatchObject({
      scope: 'reminders',
      window: { completedOnly: true }
    })
  })
  it.each([
    'Clear all events except work',
    'Do not clear tomorrow',
    'Clear events on 2026-02-30',
    'Clear events from tomorrow through yesterday',
    'delete all future events tagged school'
  ])('rejects %s', (text) => {
    expect(parse(text)).toBeNull()
    expect(parseBulkClearIntent(text)).toBeNull()
  })
})
import {
  parseBulkClearIntent,
  parseScopedBulkClearRequest,
  type BulkClearScope
} from './bulk-clear-intent'

describe('whole-calendar clear intent parsing', () => {
  it.each<[string, BulkClearScope]>([
    ['Can you clear my entire schedule?', 'events'],
    ['Can you reset my calendar and schedule?', 'events'],
    ['I want you to remove all dates/events', 'events'],
    ['Erase every appointment and class', 'events'],
    ['Wipe my calendar', 'events'],
    ['Start my calendar over', 'events'],
    ['Clear all reminders', 'reminders'],
    ['Remove every task from my calendar', 'reminders'],
    ['Delete all events and reminders', 'both'],
    ['Reset my calendar and reminders', 'both'],
    ['Clear everything from my calendar', 'both']
  ])('maps %s to the %s scope', (text, scope) => {
    expect(parseBulkClearIntent(text)).toEqual({ scope })
  })

  it.each([
    'Do not clear all events',
    "Don't reset my calendar",
    'Clear my schedule for Tuesday',
    'Remove all events tomorrow',
    'Delete past events',
    'Am I clear all day?',
    'Clear this conversation',
    'Delete the dentist appointment',
    'Reset the event time'
  ])('does not promote a narrower or negated request: %s', (text) => {
    expect(parseBulkClearIntent(text)).toBeNull()
  })
})

describe('scoped bulk clear guard', () => {
  it('captures date-limited destructive language without promoting it globally', () => {
    expect(parseScopedBulkClearRequest('clear everything tomorrow')).toMatchObject({
      scope: 'unclear',
      temporalText: 'tomorrow'
    })
    expect(parseScopedBulkClearRequest('delete all reminders next week')).toMatchObject({
      scope: 'reminders',
      temporalText: 'next week'
    })
    expect(parseBulkClearIntent('clear everything tomorrow')).toBeNull()
  })

  it('ignores non-destructive and whole-calendar requests', () => {
    expect(parseScopedBulkClearRequest('what is tomorrow')).toBeNull()
    expect(parseScopedBulkClearRequest('clear my entire schedule')).toBeNull()
  })
})
