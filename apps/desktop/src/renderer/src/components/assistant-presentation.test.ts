import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PersistentAssistantService, SqliteCalendarRepository } from '@remind-me/storage'
import { agendaReply } from './assistant-agenda'
import { proposalDetails } from './proposal-details'

const range = {
  rangeStartUtc: '2026-08-01T00:00:00.000Z',
  rangeEndUtc: '2026-09-01T00:00:00.000Z'
}

describe('assistant calendar presentation', () => {
  let repository: SqliteCalendarRepository

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-23T17:00:00.000Z'))
    repository = new SqliteCalendarRepository(':memory:')
  })

  afterEach(() => {
    repository.close()
    vi.useRealTimers()
  })

  it('renders a review and only adds agenda times when the saved occurrences match', async () => {
    const assistant = new PersistentAssistantService(repository)
    const preview = await assistant.send({
      conversationId: null,
      text: 'Schedule team sync tomorrow at 11:30 AM at Studio B for 45 minutes',
      range
    })
    const proposal = preview.conversation.activeProposal!
    expect(proposalDetails(proposal, 'en-US')).toEqual({
      action: 'Create event',
      title: 'team sync',
      rows: [
        ['When', 'Mon, Aug 24, 2026\n11:30 AM – 12:15 PM'],
        ['Where', 'Studio B'],
        ['Time zone', 'America/Chicago']
      ]
    })
    assistant.confirm({ proposalId: proposal.id, range })
    const { conversation, snapshot } = await assistant.send({
      conversationId: null,
      text: 'What do I have tomorrow?',
      range
    })
    expect(agendaReply(conversation, snapshot)?.rows).toMatchObject([
      { day: 'Mon, Aug 24, 2026', time: '11:30 AM', title: 'team sync', reminder: false }
    ])
    expect(agendaReply(conversation, { ...snapshot, occurrences: [] })).toBeNull()
    const renamed = snapshot.occurrences.map((event) => ({ ...event, title: 'Different title' }))
    expect(agendaReply(conversation, { ...snapshot, occurrences: renamed })).toBeNull()
    const namesOnly = await assistant.send({
      conversationId: null,
      text: 'What do I have tomorrow? Names only',
      range
    })
    expect(agendaReply(namesOnly.conversation, namesOnly.snapshot)).toBeNull()
  })

  it('shows both dates for overnight proposals and the limits on a recurring reminder', async () => {
    const assistant = new PersistentAssistantService(repository)
    const overnight = await assistant.send({
      conversationId: null,
      text: 'Schedule lab tomorrow at 11:45 PM for 30 minutes',
      range
    })
    const proposal = overnight.conversation.activeProposal!
    expect(proposalDetails(proposal, 'en-US').rows.slice(0, 2)).toEqual([
      ['Starts', 'Mon, Aug 24, 2026 · 11:45 PM'],
      ['Ends', 'Tue, Aug 25, 2026 · 12:15 AM']
    ])
    assistant.reject({ proposalId: proposal.id, mode: 'cancel', range })
    const daily = await assistant.send({
      conversationId: null,
      text: 'Remind me to stretch daily at 8 AM for five occurrences',
      range
    })
    expect(proposalDetails(daily.conversation.activeProposal!, 'en-US').rows).toContainEqual([
      'Repeats',
      'Every day · 5 occurrences'
    ])
  })
})
