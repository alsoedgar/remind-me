import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import {
  maximumVoiceDurationSeconds,
  type AssistantProposalPayload,
  type CalendarSnapshot
} from '@remind-me/contracts'
import { useAssistantStore } from '../store/assistant-store'
import { useCalendarStore } from '../store/calendar-store'
import { useVoiceStore } from '../store/voice-store'
import type { EditorRequest } from './editors'
import { shouldSubmitComposerKey } from './composer-keyboard'
import { focusComposerAtEnd } from './composer-focus'
import { assistantSuggestions } from './assistant-prompts'
import { ModelSelector } from './assistant-models'
import { proposalDetails } from './proposal-details'
import { agendaReply } from './assistant-agenda'

type EditableProposalPayload = Extract<
  AssistantProposalPayload,
  { kind: 'event-save' | 'reminder-save' }
>

function canEdit(payload: AssistantProposalPayload): payload is EditableProposalPayload {
  return payload.kind === 'event-save' || payload.kind === 'reminder-save'
}

function bulkDeletePreview(
  payload: Extract<AssistantProposalPayload, { kind: 'bulk-delete' }>,
  snapshot: CalendarSnapshot | null
): string[] {
  if (!snapshot) return []
  const eventIds = new Set(payload.eventIds)
  const reminderIds = new Set(payload.reminderIds)
  const date = (iso: string, timezone: string) =>
    new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: timezone }).format(
      new Date(iso)
    )
  return [
    ...snapshot.events
      .filter((event) => eventIds.has(event.id))
      .map(
        (event) =>
          `${date(event.startUtc, event.allDay ? event.timezone : (payload.window?.timezone ?? event.timezone))} · ${event.title}${event.recurrence ? ' (series)' : ''}`
      ),
    ...snapshot.reminders
      .filter((reminder) => reminderIds.has(reminder.id))
      .map(
        (reminder) =>
          `Reminder · ${reminder.title}${reminder.dueAtUtc ? ' · ' + date(reminder.dueAtUtc, payload.window?.timezone ?? reminder.timezone) : ''}${reminder.recurrence ? ' (series)' : ''}`
      )
  ]
}

function compactClarificationLabel(option: string): string {
  if (option.toLocaleLowerCase() === 'create calendar events') return 'Create event'
  return option
}

function isRetryableAssistantTurn(text: string): boolean {
  return /took too long to answer|could not finish that response with the local language model|local calendar planner timed out|local calendar planner is unavailable|could not resolve that calendar question because|left out the local response because/iu.test(
    text
  )
}

function precedingUserMessage(
  turns: Array<{ id: string; role: string; text: string }>,
  turnId: string
): string | null {
  const index = turns.findIndex((item) => item.id === turnId)
  if (index <= 0) return null
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const candidate = turns[cursor]
    if (candidate?.role === 'user' && candidate.text.trim()) return candidate.text
  }
  return null
}

function WaitingTime(): ReactNode {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const started = performance.now()
    const timer = window.setInterval(() => {
      setSeconds(Math.floor((performance.now() - started) / 1000))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])
  // Don't announce a ticking timer over the activity status for assistive technology.
  return seconds >= 1 ? <small aria-hidden="true">{seconds}s</small> : null
}

export function AssistantPanel({
  onOpen,
  mode = 'workspace',
  compactVariant = 'mini',
  wide = false,
  onClose,
  onToggleWide,
  onOpenDocument
}: {
  onOpen: (request: EditorRequest) => void
  mode?: 'workspace' | 'sidebar' | 'compact'
  compactVariant?: 'mini' | 'tiny'
  wide?: boolean
  onClose?: () => void
  onToggleWide?: () => void
  onOpenDocument: () => void
}): ReactNode {
  const conversation = useAssistantStore((state) => state.conversation)
  const composer = useAssistantStore((state) => state.composer)
  const loading = useAssistantStore((state) => state.loading)
  const busy = useAssistantStore((state) => state.busy)
  const pendingMessage = useAssistantStore((state) => state.pendingMessage)
  const activity = useAssistantStore((state) => state.activity)
  const activityMessage = useAssistantStore((state) => state.activityMessage)
  const streamId = useAssistantStore((state) => state.streamId)
  const cancelRequested = useAssistantStore((state) => state.cancelRequested)
  const streamingReply = useAssistantStore((state) => state.streamingReply)
  const error = useAssistantStore((state) => state.error)
  const initialize = useAssistantStore((state) => state.initialize)
  const setComposer = useAssistantStore((state) => state.setComposer)
  const send = useAssistantStore((state) => state.send)
  const cancel = useAssistantStore((state) => state.cancel)
  const confirm = useAssistantStore((state) => state.confirm)
  const reject = useAssistantStore((state) => state.reject)
  const clearConversation = useAssistantStore((state) => state.clearConversation)
  const feedbackEligibleRequestIds = useAssistantStore((state) => state.feedbackEligibleRequestIds)
  const replyRatings = useAssistantStore((state) => state.replyRatings)
  const rateReply = useAssistantStore((state) => state.rateReply)
  const clearError = useAssistantStore((state) => state.clearError)
  const snapshot = useCalendarStore((state) => state.snapshot)
  const lastProcessing = useAssistantStore((s) => s.lastProcessing)
  const info =
    lastProcessing?.turnId === conversation?.turns.at(-1)?.id ? lastProcessing?.info : null
  const models = snapshot?.preferences.assistantModels
  const shortcuts = models?.shortcuts ?? []
  const agenda = useMemo(() => agendaReply(conversation, snapshot), [conversation, snapshot])
  const timelineRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const focusRequestRef = useRef(0)
  const [clearArmed, setClearArmed] = useState(false)
  const [earlierTurns, setEarlierTurns] = useState(0)
  const [connected, setOnlineEnabled] = useState(false)
  const onlineEnabled = connected && (models?.mode ?? 'auto') === 'auto'
  const voiceState = useVoiceStore((state) => state.state)
  const voiceRuntime = useVoiceStore((state) => state.runtime)
  const voiceProgress = useVoiceStore((state) => state.progress)
  const voiceLevel = useVoiceStore((state) => state.level)
  const voiceDurationMs = useVoiceStore((state) => state.durationMs)
  const liveTranscript = useVoiceStore((state) => state.liveTranscript)
  const voiceResult = useVoiceStore((state) => state.result)
  const voiceError = useVoiceStore((state) => state.error)
  const initializeVoice = useVoiceStore((state) => state.initialize)
  const startVoice = useVoiceStore((state) => state.start)
  const stopVoice = useVoiceStore((state) => state.stop)
  const cancelVoice = useVoiceStore((state) => state.cancel)
  const clearVoiceReady = useVoiceStore((state) => state.clearReady)
  const voiceActive = ['requesting', 'recording', 'transcribing'].includes(voiceState)
  const calendarBusy = useCalendarStore((s) => s.busy)
  const actionPending = busy || voiceActive || loading || calendarBusy

  const requestComposerFocus = useCallback((): void => {
    const request = ++focusRequestRef.current
    const focus = (): void => {
      if (request !== focusRequestRef.current) return
      focusComposerAtEnd(inputRef.current)
    }
    queueMicrotask(focus)
    requestAnimationFrame(() => {
      focus()
      requestAnimationFrame(focus)
    })
  }, [])

  useEffect(() => {
    void initialize()
    void initializeVoice()
  }, [initialize, initializeVoice])

  useEffect(() => {
    let active = true
    const refresh = (): void => {
      void window.remindMe
        .getOnlineAiStatus()
        .then((status) => {
          if (active) setOnlineEnabled(status.configured && status.useForAssistant)
        })
        .catch(() => undefined)
    }
    refresh()
    window.addEventListener('remind-me:online-ai-changed', refresh)
    return () => {
      active = false
      window.removeEventListener('remind-me:online-ai-changed', refresh)
    }
  }, [snapshot?.generatedAt])

  useLayoutEffect(() => {
    requestComposerFocus()
  }, [requestComposerFocus])

  useLayoutEffect(() => {
    if (!busy) requestComposerFocus()
  }, [busy, requestComposerFocus])

  useLayoutEffect(() => {
    if (voiceState === 'ready') requestComposerFocus()
  }, [requestComposerFocus, voiceState])

  useEffect(() => {
    if (!clearArmed) return
    const timeout = window.setTimeout(() => setClearArmed(false), 6_000)
    return () => window.clearTimeout(timeout)
  }, [clearArmed])

  useEffect(
    () => () => {
      focusRequestRef.current += 1
      const currentVoiceState = useVoiceStore.getState().state
      if (['requesting', 'recording', 'transcribing'].includes(currentVoiceState)) {
        void useVoiceStore.getState().cancel()
      }
    },
    []
  )

  useEffect(() => {
    timelineRef.current?.scrollTo({
      top: timelineRef.current.scrollHeight,
      behavior: streamingReply ? 'auto' : 'smooth'
    })
  }, [
    activity,
    conversation?.turns.length,
    conversation?.activeProposal?.id,
    pendingMessage,
    streamingReply
  ])

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (actionPending) return
    void send().then((sent) => {
      if (sent) clearVoiceReady()
    })
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (
      !shouldSubmitComposerKey({
        key: event.key,
        shiftKey: event.shiftKey,
        isComposing: event.nativeEvent.isComposing
      })
    ) {
      return
    }
    event.preventDefault()
    if (actionPending) return
    event.currentTarget.form?.requestSubmit()
  }

  function toggleVoice(): void {
    if (voiceState === 'recording') void stopVoice()
    else void startVoice()
  }

  async function handleClearConversation(): Promise<void> {
    if (!clearArmed) {
      setClearArmed(true)
      requestComposerFocus()
      return
    }
    setClearArmed(false)
    try {
      const currentVoiceState = useVoiceStore.getState().state
      if (['requesting', 'recording', 'transcribing'].includes(currentVoiceState)) {
        await cancelVoice()
      } else {
        clearVoiceReady()
      }
      await clearConversation()
      setEarlierTurns(0)
    } finally {
      requestComposerFocus()
    }
  }

  async function editProposal(): Promise<void> {
    const proposal = conversation?.activeProposal
    if (!proposal || !canEdit(proposal.payload)) return
    const payload: EditableProposalPayload = proposal.payload
    if (!(await reject(proposal.id, 'edit'))) return
    if (payload.kind === 'event-save') {
      onOpen({
        kind: 'event',
        event: payload.form.id
          ? (snapshot?.events.find((event) => event.id === payload.form.id) ?? null)
          : null,
        date: null,
        title: null,
        draft: payload.form
      })
    } else {
      onOpen({
        kind: 'reminder',
        reminder: payload.form.id
          ? (snapshot?.reminders.find((reminder) => reminder.id === payload.form.id) ?? null)
          : null,
        date: null,
        title: null,
        draft: payload.form
      })
    }
  }

  const proposal = conversation?.activeProposal
  const [bulkPreviewExpanded, setBulkPreviewExpanded] = useState(false)
  useEffect(() => {
    setBulkPreviewExpanded(false)
  }, [proposal?.id])
  const details = proposal
    ? proposalDetails(proposal, snapshot?.preferences.locale ?? 'en-US')
    : null
  const bulkClearPayload = proposal?.payload.kind === 'bulk-delete' ? proposal.payload : null
  const bulkClearCount = bulkClearPayload
    ? bulkClearPayload.eventIds.length + bulkClearPayload.reminderIds.length
    : 0
  const bulkClearPreview = bulkClearPayload ? bulkDeletePreview(bulkClearPayload, snapshot) : []
  const visibleBulkPreview =
    bulkPreviewExpanded || bulkClearPreview.length <= 8
      ? bulkClearPreview
      : bulkClearPreview.slice(0, 8)
  const compact = mode === 'compact'
  const tiny = compact && compactVariant === 'tiny'
  const pendingClarification = conversation?.dialogueState.pendingClarification ?? null
  const visibleCount = (tiny ? 1 : compact ? 8 : mode === 'sidebar' ? 16 : 24) + earlierTurns
  const visibleTurns =
    conversation?.turns
      .slice(-visibleCount)
      .filter(
        (turn) =>
          !(
            proposal &&
            turn.role === 'assistant' &&
            turn.requestId === proposal.requestId &&
            turn.text.includes(proposal.summary)
          )
      ) ?? []
  const headingId = `assistant-heading-${mode}`
  const inputId = `assistant-input-${mode}`
  const activityLabel =
    activityMessage ??
    (activity === 'applying'
      ? 'Checking and saving that locally…'
      : activity === 'updating'
        ? 'Updating the conversation…'
        : 'Reading request…')
  return (
    <>
      <section
        className={`assistant-card assistant-workspace assistant-${mode}-panel`}
        aria-labelledby={headingId}
        aria-busy={busy}
        data-testid={compact ? 'compact-assistant' : undefined}
        data-compact-variant={compact ? compactVariant : undefined}
      >
        <header className="assistant-intro">
          <span className="assistant-spark" aria-hidden="true">
            ✦
          </span>
          <div>
            <p className="eyebrow">
              {onlineEnabled
                ? 'Connected assistant'
                : compact
                  ? 'Private assistant'
                  : 'Local assistant'}
            </p>
            <h2 id={headingId}>
              {compact
                ? 'Ask from right here'
                : mode === 'sidebar'
                  ? 'Ask your calendar'
                  : 'Talk through your time'}
            </h2>
            <p>
              {onlineEnabled
                ? 'Complex requests may use OpenAI with relevant conversation and calendar context. Changes wait for your review.'
                : compact
                  ? tiny
                    ? 'Ask, add, move, or remove plans.'
                    : 'Ask a question or make a reviewed calendar change without opening the full app.'
                  : mode === 'sidebar'
                    ? 'Check a day, set a reminder, or move a plan.'
                    : 'Ask about your schedule or describe a change. Review the details before saving.'}
            </p>
          </div>
          <div className="assistant-header-actions">
            <span className="local-pill">
              {onlineEnabled ? 'OpenAI connected' : compact ? 'local' : 'offline · private'}
            </span>
            {mode === 'sidebar' ? (
              <>
                <button
                  className="assistant-window-button"
                  type="button"
                  aria-label={wide ? 'Use standard assistant width' : 'Expand assistant width'}
                  title={wide ? 'Standard width' : 'Expand assistant'}
                  onClick={onToggleWide}
                >
                  {wide ? '↦' : '↔'}
                </button>
                <button
                  className="assistant-window-button"
                  type="button"
                  aria-label="Close assistant sidebar"
                  title="Close assistant"
                  onClick={onClose}
                >
                  ×
                </button>
              </>
            ) : null}
          </div>
        </header>

        <div className="prompt-suggestions" aria-label="Things to try">
          {[
            ...shortcuts,
            ...assistantSuggestions
              .slice(0, mode === 'workspace' ? assistantSuggestions.length : 2)
              .map((prompt) => ({ label: prompt, prompt }))
          ].map(({ label, prompt }, index) => (
            <button
              key={index}
              title={prompt}
              data-pinned={index < shortcuts.length}
              type="button"
              disabled={actionPending || Boolean(composer.trim())}
              onClick={() => {
                setClearArmed(false)
                setComposer(prompt)
                requestComposerFocus()
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {!compact ? (
          <div className="assistant-context-strip" aria-label="Assistant privacy and safety">
            <ModelSelector />
            <span>
              <i aria-hidden="true" /> {onlineEnabled ? 'Online enabled' : 'On device'}
            </span>
            <span>
              {info && !busy ? (
                <>
                  {info.workload === 'none'
                    ? info.parser
                      ? {
                          rules: 'Calendar rules',
                          assisted: 'RemindCore',
                          agreement: 'Rules + RemindCore',
                          filtered: 'Rules · score filtered'
                        }[info.parser]
                      : info.route === 'calendar'
                        ? 'Calendar'
                        : 'Built-in'
                    : info.accepted
                      ? info.workload === 'plan'
                        ? 'Language planner'
                        : 'Chat model'
                      : 'No model result'}
                  {' · '}
                  {new Intl.NumberFormat(snapshot?.preferences.locale, {
                    style: 'unit',
                    unit: info.durationMs < 1000 ? 'millisecond' : 'second',
                    maximumFractionDigits: 1
                  }).format(info.durationMs < 1000 ? info.durationMs : info.durationMs / 1000)}
                </>
              ) : proposal ? (
                'Waiting for review'
              ) : (
                'Review before saving'
              )}
            </span>
          </div>
        ) : null}

        <div className="conversation-timeline" ref={timelineRef} aria-live="polite">
          {!tiny && (conversation?.turns.length ?? 0) > visibleCount ? (
            <button
              className="earlier-turns"
              type="button"
              onClick={() => {
                const timeline = timelineRef.current
                const previous = timeline?.scrollHeight ?? 0
                const top = timeline?.scrollTop ?? 0
                setEarlierTurns((count) => count + 24)
                requestAnimationFrame(() => {
                  if (timeline) timeline.scrollTop = top + timeline.scrollHeight - previous
                })
              }}
            >
              Show earlier messages
            </button>
          ) : null}
          {loading && visibleTurns.length === 0 ? (
            <article
              className="conversation-turn assistant-turn thinking-turn"
              role="status"
              data-testid="assistant-thinking"
            >
              <span className="turn-author">Remind Me</span>
              <div className="thinking-line">
                <span className="thinking-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span>Opening your private conversation…</span>
              </div>
            </article>
          ) : null}
          {!loading && visibleTurns.length === 0 && !pendingMessage && !busy && !proposal ? (
            <article className="conversation-turn assistant-turn assistant-welcome-turn">
              <span className="turn-author">Remind Me</span>
              <p>
                {compact
                  ? 'Ask what is next, check a day, or describe a change in your own words.'
                  : 'Hi. Say hello, ask what I can do, find a free pocket of time, or describe the calendar change you want in your own words.'}
              </p>
            </article>
          ) : null}
          {visibleTurns.map((turn) => (
            <article
              className={`conversation-turn ${turn.role === 'user' ? 'user-turn' : 'assistant-turn'}`}
              key={turn.id}
            >
              <span className="turn-author">{turn.role === 'user' ? 'You' : 'Remind Me'}</span>
              {agenda?.turnId === turn.id && !tiny ? (
                <ol className="assistant-agenda" aria-label="Your schedule">
                  {agenda.rows.map((row, index) => (
                    <li key={row.key}>
                      {agenda.rows[index - 1]?.day !== row.day ? <strong>{row.day}</strong> : null}
                      <span>{row.time}</span>
                      <div>
                        {row.title}
                        {row.reminder ? <small>Reminder</small> : null}
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p>{turn.text}</p>
              )}
              {!busy && turn.role === 'assistant' && isRetryableAssistantTurn(turn.text)
                ? (() => {
                    const retryText = precedingUserMessage(conversation?.turns ?? [], turn.id)
                    return retryText ? (
                      <div className="reply-feedback reply-retry" aria-label="Retry this request">
                        <button type="button" onClick={() => void send(retryText)}>
                          Retry
                        </button>
                      </div>
                    ) : null
                  })()
                : null}
              {!compact &&
              turn.role === 'assistant' &&
              turn.requestId &&
              feedbackEligibleRequestIds.includes(turn.requestId) ? (
                <div className="reply-feedback" aria-label="Rate this reply">
                  <span>
                    {replyRatings[turn.requestId] ? 'Saved locally' : 'Was this helpful?'}
                  </span>
                  <button
                    type="button"
                    aria-label="This reply was helpful"
                    aria-pressed={replyRatings[turn.requestId] === 'helpful'}
                    title="Helpful"
                    onClick={() => void rateReply(turn.requestId!, 'helpful')}
                  >
                    Helpful
                  </button>
                  <button
                    type="button"
                    aria-label="This reply was not helpful"
                    aria-pressed={replyRatings[turn.requestId] === 'unhelpful'}
                    title="Not quite"
                    onClick={() => void rateReply(turn.requestId!, 'unhelpful')}
                  >
                    Not quite
                  </button>
                </div>
              ) : null}
            </article>
          ))}

          {pendingMessage ? (
            <article className="conversation-turn user-turn pending-turn">
              <span className="turn-author">You</span>
              <p>{pendingMessage}</p>
            </article>
          ) : null}

          {busy && activity === 'responding' && streamingReply ? (
            <article
              className="conversation-turn assistant-turn streaming-turn"
              role="status"
              data-testid="assistant-streaming"
            >
              <span className="turn-author">Remind Me</span>
              <p>
                {streamingReply}
                <span className="streaming-caret" aria-hidden="true" />
              </p>
              {streamId ? (
                <button
                  className="assistant-stop-button"
                  type="button"
                  disabled={cancelRequested}
                  onClick={() => void cancel()}
                >
                  {cancelRequested ? 'Stopping…' : 'Stop'}
                </button>
              ) : null}
            </article>
          ) : busy && activity ? (
            <article
              className="conversation-turn assistant-turn thinking-turn"
              role="status"
              data-testid="assistant-thinking"
            >
              <span className="turn-author">Remind Me</span>
              <div className="thinking-line">
                <span className="thinking-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span>{activityLabel}</span>
                {streamId ? <WaitingTime key={streamId} /> : null}
              </div>
              {streamId ? (
                <button
                  className="assistant-stop-button"
                  type="button"
                  disabled={cancelRequested}
                  onClick={() => void cancel()}
                >
                  {cancelRequested ? 'Stopping…' : 'Stop'}
                </button>
              ) : null}
            </article>
          ) : null}

          {!actionPending && !proposal && pendingClarification?.options.length ? (
            <div className="clarification-actions" role="group" aria-label="Quick replies">
              {pendingClarification.options.map((option) => (
                <button type="button" key={option} onClick={() => void send(option)}>
                  {tiny ? compactClarificationLabel(option) : option}
                </button>
              ))}
              {pendingClarification.options.length === 1 ? (
                <button
                  className="clarification-decline"
                  type="button"
                  onClick={() => void send('no thanks')}
                >
                  Not now
                </button>
              ) : null}
            </div>
          ) : null}

          {proposal && details ? (
            <article className="proposal-card" aria-label="Calendar change awaiting review">
              <div className="proposal-heading">
                <span className="proposal-icon" aria-hidden="true">
                  {proposal.risk === 'destructive' ? '!' : '✎'}
                </span>
                <div>
                  <span className="turn-author">{details.action}</span>
                  <h3>{details.title}</h3>
                </div>
                <span className="risk-chip" data-risk={proposal.risk}>
                  {bulkClearPayload
                    ? 'bulk delete'
                    : proposal.risk === 'destructive'
                      ? 'destructive'
                      : 'Unsaved'}
                </span>
              </div>
              {details.rows.length ? (
                <dl className="proposal-details">
                  {details.rows.map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              <p className="proposal-note">
                {bulkClearPayload
                  ? `Nothing has changed yet. The exact ${bulkClearCount} ${bulkClearCount === 1 ? 'item' : 'items'} will be checked again and deleted as one undoable action.`
                  : proposal.payload.kind === 'batch'
                    ? 'Ask about a numbered item or revise it in chat before saving.'
                    : 'You can ask about conflicts or revise this in chat.'}
              </p>
              {proposal.payload.kind === 'batch' ? (
                <ol className="proposal-batch-list">
                  {proposal.payload.itemSummaries.map((summary, index) => (
                    <li key={`${index}-${summary}`}>{summary}</li>
                  ))}
                </ol>
              ) : null}
              {bulkClearPreview.length > 0 ? (
                <div className="proposal-batch-wrap">
                  <ol className="proposal-batch-list" aria-label="Items included in this clear">
                    {visibleBulkPreview.map((summary, index) => (
                      <li key={`${index}-${summary}`}>{summary}</li>
                    ))}
                  </ol>
                  {bulkClearPreview.length > 8 ? (
                    <button
                      className="text-button proposal-batch-toggle"
                      type="button"
                      aria-expanded={bulkPreviewExpanded}
                      onClick={() => setBulkPreviewExpanded((current) => !current)}
                    >
                      {bulkPreviewExpanded
                        ? 'Show fewer'
                        : `Show all ${bulkClearPreview.length} items`}
                    </button>
                  ) : null}
                </div>
              ) : null}
              <div className="proposal-actions">
                <button
                  className="secondary-button"
                  type="button"
                  disabled={actionPending}
                  onClick={() => void reject(proposal.id)}
                >
                  Cancel
                </button>
                {canEdit(proposal.payload) ? (
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={actionPending}
                    onClick={() => void editProposal()}
                  >
                    {tiny ? 'Edit' : 'Edit details'}
                  </button>
                ) : null}
                <button
                  className={proposal.risk === 'destructive' ? 'danger-button' : 'retro-button'}
                  type="button"
                  disabled={actionPending}
                  onClick={() => void confirm(proposal.id)}
                >
                  {activity === 'applying'
                    ? 'Applying…'
                    : bulkClearPayload
                      ? tiny
                        ? `Delete ${bulkClearCount}`
                        : `Delete ${bulkClearCount} ${bulkClearCount === 1 ? 'item' : 'items'}`
                      : proposal.risk === 'destructive'
                        ? tiny
                          ? 'Confirm'
                          : 'Confirm change'
                        : tiny
                          ? 'Save'
                          : 'Save locally'}
                </button>
              </div>
            </article>
          ) : null}
        </div>

        {error ? (
          <div className="assistant-error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={clearError} aria-label="Dismiss assistant error">
              ×
            </button>
          </div>
        ) : null}

        {voiceState !== 'idle' ? (
          <div className="voice-status" data-state={voiceState} role="status" aria-live="polite">
            {voiceState === 'requesting' ? (
              <>
                <span className="voice-pulse" aria-hidden="true" />
                <div>
                  <strong>Opening your microphone…</strong>
                  <small>Audio stays in memory and never leaves this device.</small>
                </div>
                <button type="button" className="voice-cancel" onClick={() => void cancelVoice()}>
                  Cancel
                </button>
              </>
            ) : null}
            {voiceState === 'recording' ? (
              <>
                <span className="recording-dot" aria-hidden="true" />
                <div>
                  <strong>
                    Listening ·{' '}
                    {Math.min(maximumVoiceDurationSeconds, Math.floor(voiceDurationMs / 1000))} /{' '}
                    {maximumVoiceDurationSeconds}s
                  </strong>
                  <small className="voice-live-transcript" aria-live="polite">
                    {liveTranscript || 'Tap stop to add your words to the draft.'}
                  </small>
                </div>
                <span className="voice-meter" aria-label="Microphone level">
                  {[0.12, 0.28, 0.46, 0.66, 0.84].map((threshold) => (
                    <span key={threshold} data-active={voiceLevel >= threshold} />
                  ))}
                </span>
                <button type="button" className="voice-cancel" onClick={() => void cancelVoice()}>
                  Cancel
                </button>
              </>
            ) : null}
            {voiceState === 'transcribing' ? (
              <>
                <span className="voice-pulse" aria-hidden="true" />
                <div className="voice-progress-copy">
                  <strong>{voiceProgress?.message ?? 'Starting private transcription…'}</strong>
                  <span className="voice-progress-track" aria-hidden="true">
                    <span
                      style={{ width: `${Math.round((voiceProgress?.progress ?? 0.02) * 100)}%` }}
                    />
                  </span>
                </div>
                <button type="button" className="voice-cancel" onClick={() => void cancelVoice()}>
                  Cancel
                </button>
              </>
            ) : null}
            {voiceState === 'ready' && voiceResult ? (
              <>
                <span className="transcript-check" aria-hidden="true">
                  ✓
                </span>
                <div>
                  <strong>Transcript ready to edit</strong>
                  <small>
                    {voiceResult.confidence !== null && voiceResult.confidence < 0.72
                      ? 'Some words were unclear. Check names and times before sending.'
                      : 'Check the wording, then send when ready.'}
                  </small>
                </div>
                <button type="button" className="voice-cancel" onClick={clearVoiceReady}>
                  Dismiss
                </button>
              </>
            ) : null}
            {voiceState === 'error' && voiceError ? (
              <>
                <span className="voice-error-mark" aria-hidden="true">
                  !
                </span>
                <div>
                  <strong>Voice input needs attention</strong>
                  <small>{voiceError}</small>
                </div>
                <button type="button" className="voice-cancel" onClick={clearVoiceReady}>
                  Dismiss
                </button>
              </>
            ) : null}
          </div>
        ) : null}

        <form
          className="composer assistant-composer"
          onSubmit={submit}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) requestComposerFocus()
          }}
        >
          <button
            className="composer-icon-button"
            type="button"
            disabled={actionPending}
            aria-label="Create plans from an image or PDF"
            title="Create plans from an image or PDF"
            onClick={onOpenDocument}
          >
            +
          </button>
          <label className="visually-hidden" htmlFor={inputId}>
            Message your calendar assistant
          </label>
          <textarea
            ref={inputRef}
            id={inputId}
            data-testid="assistant-composer-input"
            name="assistant-message"
            rows={1}
            value={composer}
            onChange={(event) => {
              setClearArmed(false)
              setComposer(event.target.value)
            }}
            onKeyDown={handleComposerKeyDown}
            placeholder={
              busy
                ? 'You can type your next message while I work…'
                : tiny
                  ? 'Ask or change a plan…'
                  : compact
                    ? 'Ask about your calendar…'
                    : 'Try “Am I free Friday afternoon?”'
            }
            autoComplete="off"
            enterKeyHint="send"
            spellCheck
            title="Enter to send · Shift+Enter for a new line"
          />
          <button
            className="composer-icon-button microphone"
            type="button"
            data-state={voiceState}
            disabled={
              busy ||
              voiceState === 'requesting' ||
              voiceState === 'transcribing' ||
              voiceRuntime?.available === false
            }
            aria-label={voiceState === 'recording' ? 'Stop and transcribe' : 'Start voice input'}
            aria-pressed={voiceState === 'recording'}
            title={
              voiceRuntime?.available === false
                ? (voiceRuntime.error ?? 'Offline voice is unavailable')
                : voiceState === 'recording'
                  ? 'Stop and transcribe'
                  : 'Tap to talk'
            }
            onClick={toggleVoice}
          >
            <span className="mic-glyph" aria-hidden="true">
              <svg viewBox="0 0 24 24" focusable="false">
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" />
              </svg>
            </span>
          </button>
          <button
            className="send-button"
            type="submit"
            disabled={actionPending || !composer.trim()}
            aria-label={compact ? 'Send message' : undefined}
          >
            {busy
              ? compact
                ? '…'
                : activity === 'responding'
                  ? 'Responding…'
                  : 'Thinking…'
              : compact
                ? '↑'
                : 'Send'}
          </button>
        </form>
        {!compact ? (
          <div className="assistant-footnote">
            <span>
              {voiceRuntime?.available === false
                ? 'Voice unavailable · Type or attach a file'
                : 'Enter to send · Shift+Enter for a new line'}
            </span>
            <button
              type="button"
              data-armed={clearArmed}
              disabled={busy || loading || !conversation}
              aria-label={
                clearArmed ? 'Confirm clearing this conversation' : 'Clear this local conversation'
              }
              onClick={() => void handleClearConversation()}
            >
              {clearArmed ? 'Click again to clear' : 'Clear conversation'}
            </button>
          </div>
        ) : null}
      </section>
    </>
  )
}
