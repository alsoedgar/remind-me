import { useState, type ReactNode } from 'react'
import { defaultAssistantModels, type AssistantModels } from '@remind-me/contracts'
import { useCalendarStore } from '../store/calendar-store'
import { useAssistantStore } from '../store/assistant-store'

const modes = {
  auto: [
    'Auto',
    'Use online assistance when enabled, or the installed language pack. Simple requests stay on this device.'
  ],
  local: [
    'Local',
    'Keep assistant requests on this device. Use the installed language pack for harder questions.'
  ],
  fast: [
    'Fast',
    'Skip the optional language pack and online service. Use quick calendar commands and built-in answers.'
  ]
} as const

function useControls() {
  const models = useCalendarStore(
    (s) => s.snapshot?.preferences.assistantModels ?? defaultAssistantModels
  )
  const save = useCalendarStore((s) => s.updatePreferences)
  const saving = useCalendarStore((s) => s.busy)
  const working = useAssistantStore((s) => s.busy)
  return {
    models,
    busy: saving || working,
    update: (patch: Partial<AssistantModels>) => save({ assistantModels: { ...models, ...patch } })
  }
}

export function ModelSelector(): ReactNode {
  const { models, busy, update } = useControls()
  return (
    <select
      className="model-selector"
      aria-label="Assistant mode"
      title={modes[models.mode][1]}
      value={models.mode}
      disabled={busy}
      name="assistant-mode"
      onChange={(event) => void update({ mode: event.target.value as AssistantModels['mode'] })}
    >
      {Object.entries(modes).map(([value, [name]]) => (
        <option key={value} value={value}>
          {name}
        </option>
      ))}
    </select>
  )
}

export function RemindSpeakToggle(): ReactNode {
  const { models, busy, update } = useControls()
  return (
    <label className="check-label">
      <input
        type="checkbox"
        name="remindSpeak"
        disabled={busy}
        checked={models.remindSpeak}
        onChange={(event) => void update({ remindSpeak: event.target.checked })}
      />
      RemindSpeak · Vary reply wording
    </label>
  )
}

export function RemindCoreControls(): ReactNode {
  const { models, busy, update } = useControls()
  return (
    <div className="remindcore-controls">
      <label className="check-label">
        <input
          type="checkbox"
          name="remindCore"
          disabled={busy}
          checked={models.remindCore}
          onChange={(event) => void update({ remindCore: event.target.checked })}
        />
        RemindCore · Recognize paraphrases
      </label>
      {models.remindCore ? (
        <label className="model-threshold">
          RemindCore confidence
          <select
            className="model-selector"
            name="core-floor"
            disabled={busy}
            value={models.coreFloor ?? 0}
            onChange={(event) =>
              void update({
                coreFloor:
                  event.target.value === '0.9' ? 0.9 : event.target.value === '0.75' ? 0.75 : 0
              })
            }
          >
            <option value={0}>Model default</option>
            <option value={0.75}>At least 0.75</option>
            <option value={0.9}>At least 0.90</option>
          </select>
        </label>
      ) : null}
      <small className="muted-copy">
        {models.remindCore
          ? 'Higher scores filter out more routing and action suggestions. Calendar rules always apply.'
          : 'Using calendar rules without RemindCore suggestions.'}
      </small>
    </div>
  )
}

export function ModelSettings({ installed }: { installed: boolean }): ReactNode {
  const { models, busy, update } = useControls()
  const [label, setLabel] = useState('')
  const [prompt, setPrompt] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const duplicate = models.shortcuts.some(
    (s, i) => i !== editing && s.label.toLowerCase() === label.trim().toLowerCase()
  )
  function reset() {
    setLabel('')
    setPrompt('')
    setEditing(null)
  }
  async function save() {
    if (!label.trim() || !prompt.trim() || duplicate || busy) return
    const shortcuts = [...models.shortcuts]
    shortcuts[editing ?? shortcuts.length] = { label: label.trim(), prompt: prompt.trim() }
    if (await update({ shortcuts })) reset()
  }
  return (
    <section className="paper-card settings-section model-settings">
      <p className="eyebrow">Assistant</p>
      <h2>Assistant mode</h2>
      <fieldset className="model-options" disabled={busy}>
        <legend className="visually-hidden">Assistant mode</legend>
        {Object.entries(modes).map(([value, [name]]) => (
          <label key={value}>
            <input
              type="radio"
              name="model-mode"
              value={value}
              checked={models.mode === value}
              onChange={() => void update({ mode: value as AssistantModels['mode'] })}
            />
            {name}
          </label>
        ))}
      </fieldset>
      <p className="muted-copy" aria-live="polite">
        {modes[models.mode][1]}{' '}
        {models.mode === 'local' && !installed
          ? 'Enable the language pack to use general chat.'
          : ''}
      </p>
      <small className="muted-copy">
        Auto can share recent chat history when online assistance is enabled. Document sharing is
        separate.
      </small>
      <h3>Saved prompts</h3>
      <p className="muted-copy">
        Pin up to 6 shortcuts above the chat. Each one opens an editable draft.
      </p>
      {models.shortcuts.map((item, i) => (
        <div className="saved-prompt" key={item.label}>
          <div>
            <strong>{item.label}</strong>
            <small>{item.prompt}</small>
          </div>
          <button
            type="button"
            disabled={busy || editing !== null}
            aria-label={`Edit ${item.label}`}
            onClick={() => {
              setEditing(i)
              setPrompt(item.prompt)
              setLabel(item.label)
            }}
          >
            Edit
          </button>
        </div>
      ))}
      {editing !== null || models.shortcuts.length < 6 ? (
        <form
          className="shortcut-form"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <label>
            Shortcut name
            <input
              name="shortcut-label"
              autoComplete="off"
              required
              maxLength={28}
              value={label}
              disabled={busy}
              placeholder="Focus block…"
              onChange={(event) => setLabel(event.target.value)}
            />
          </label>
          <label>
            Message
            <textarea
              name="shortcut-prompt"
              autoComplete="off"
              required
              maxLength={500}
              value={prompt}
              rows={2}
              disabled={busy}
              placeholder="Block focus time tomorrow at 9 AM for 45 minutes…"
              onChange={(event) => setPrompt(event.target.value)}
            />
          </label>
          {duplicate ? <small role="alert">Choose a different shortcut name.</small> : null}
          <div>
            <button
              className="retro-button"
              disabled={busy || duplicate || !label.trim() || !prompt.trim()}
              type="submit"
            >
              {editing === null ? 'Add shortcut' : 'Save shortcut'}
            </button>
            {editing !== null ? (
              <>
                <button type="button" disabled={busy} onClick={reset}>
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await update({ shortcuts: models.shortcuts.filter((_, i) => i !== editing) })
                    )
                      setEditing(null)
                  }}
                >
                  Unpin
                </button>
              </>
            ) : null}
          </div>
        </form>
      ) : null}
    </section>
  )
}
