import { create } from 'zustand'
import type {
  VoiceProgressEvent,
  VoiceRuntimeInfo,
  VoiceTranscriptionResult
} from '@remind-me/contracts'
import { VoiceRecorder } from '../voice-recorder'
import { useAssistantStore } from './assistant-store'

export type VoiceState = 'idle' | 'requesting' | 'recording' | 'transcribing' | 'ready' | 'error'

interface VoiceStore {
  state: VoiceState
  runtime: VoiceRuntimeInfo | null
  progress: VoiceProgressEvent | null
  level: number
  durationMs: number
  liveTranscript: string
  result: VoiceTranscriptionResult | null
  error: string | null
  warming: boolean
  initialize: () => Promise<void>
  start: () => Promise<void>
  stop: () => Promise<void>
  cancel: () => Promise<void>
  warm: () => Promise<void>
  clearReady: () => void
}

let recorder: VoiceRecorder | null = null
let activeJobId: string | null = null
let appendChain: Promise<void> = Promise.resolve()
let appendError: unknown = null

function friendlyVoiceError(error: unknown): string {
  if (!(error instanceof Error)) return 'Voice input ran into a local problem.'
  if (error.name === 'NotAllowedError' || /permission|denied/iu.test(error.message)) {
    return 'Microphone access was not allowed. Enable it for Remind Me in system privacy settings, then try again.'
  }
  if (error.name === 'NotFoundError' || /not found|no device/iu.test(error.message)) {
    return 'No microphone was found. Connect one and try again.'
  }
  return error.message.replace(/^Error invoking remote method '[^']+': Error: /u, '')
}

function makeJobId(): string {
  return `voice:${crypto.randomUUID()}`
}

export const useVoiceStore = create<VoiceStore>((set, get) => ({
  state: 'idle',
  runtime: null,
  progress: null,
  level: 0,
  durationMs: 0,
  liveTranscript: '',
  result: null,
  error: null,
  warming: false,

  initialize: async () => {
    if (get().runtime) return
    try {
      set({ runtime: await window.remindMe.getVoiceInfo() })
    } catch (error) {
      set({ error: friendlyVoiceError(error) })
    }
  },

  start: async () => {
    if (get().warming || ['requesting', 'recording', 'transcribing'].includes(get().state)) return
    const jobId = makeJobId()
    activeJobId = jobId
    const nextRecorder = new VoiceRecorder()
    recorder = nextRecorder
    set({
      state: 'requesting',
      progress: null,
      level: 0,
      durationMs: 0,
      result: null,
      liveTranscript: '',
      error: null
    })
    try {
      await window.remindMe.startVoiceStream({ jobId, sampleRate: 16_000 })
      if (activeJobId !== jobId) {
        await window.remindMe.cancelVoiceTranscription(jobId).catch(() => undefined)
        return
      }
      appendChain = Promise.resolve()
      appendError = null
      await nextRecorder.start({
        onLevel: (level) => {
          if (activeJobId === jobId) set({ level })
        },
        onDuration: (durationMs) => {
          if (activeJobId === jobId) set({ durationMs })
        },
        onMaximumDuration: () => {
          if (activeJobId === jobId) void get().stop()
        },
        onChunk: (samples) => {
          if (activeJobId !== jobId || appendError) return
          const buffer = samples.buffer.slice(
            samples.byteOffset,
            samples.byteOffset + samples.byteLength
          ) as ArrayBuffer
          appendChain = appendChain
            .then(async () => {
              if (activeJobId !== jobId || appendError) return
              await window.remindMe.appendVoiceStream({ jobId, samples: buffer })
            })
            .catch((error) => {
              if (activeJobId === jobId) appendError = error
            })
        }
      })
      if (activeJobId !== jobId) {
        nextRecorder.cancel()
        if (recorder === nextRecorder) recorder = null
        return
      }
      set({ state: 'recording' })
    } catch (error) {
      nextRecorder.cancel()
      if (recorder === nextRecorder) recorder = null
      if (activeJobId !== jobId) return
      void window.remindMe.cancelVoiceTranscription(jobId).catch(() => undefined)
      activeJobId = null
      set({ state: 'error', error: friendlyVoiceError(error), level: 0 })
    }
  },

  stop: async () => {
    if (get().state !== 'recording' || !recorder || !activeJobId) return
    const jobId = activeJobId
    const currentRecorder = recorder
    set({ state: 'transcribing', level: 0, progress: null })
    try {
      const recording = await currentRecorder.stop()
      if (recorder === currentRecorder) recorder = null
      if (activeJobId !== jobId) return
      if (recording.samples.length < 4_000) {
        throw new Error('That recording was too short. Hold for a moment and speak naturally.')
      }
      set({ durationMs: recording.durationMs })
      await appendChain
      if (activeJobId !== jobId) return
      let liveResult: VoiceTranscriptionResult | null = null
      if (appendError) {
        await window.remindMe.cancelVoiceTranscription(jobId).catch(() => undefined)
      } else {
        liveResult = await window.remindMe.finishVoiceStream(jobId).catch(() => null)
      }
      if (activeJobId !== jobId) return
      // The live stream favors low latency. Re-run the complete, cleaned recording for the
      // editable final transcript so punctuation and calendar terms get the full context.
      const result = await window.remindMe
        .transcribeVoice({
          jobId,
          sampleRate: 16_000,
          samples: recording.samples.buffer as ArrayBuffer
        })
        .catch((error: unknown) => {
          if (liveResult) return liveResult
          throw error
        })
      if (activeJobId !== jobId) return
      const { composer, setComposer } = useAssistantStore.getState()
      const separator = composer && !/\s$/u.test(composer) ? ' ' : ''
      setComposer(composer + separator + result.text)
      activeJobId = null
      set({
        state: 'ready',
        result,
        progress: null,
        liveTranscript: result.text,
        error: null
      })
      void window.remindMe
        .getVoiceInfo()
        .then((runtime) => {
          if (get().result?.jobId === jobId) set({ runtime })
        })
        .catch(() => undefined)
    } catch (error) {
      if (activeJobId !== jobId) return
      await window.remindMe.cancelVoiceTranscription(jobId).catch(() => undefined)
      if (activeJobId !== jobId) return
      activeJobId = null
      set({ state: 'error', error: friendlyVoiceError(error), progress: null, level: 0 })
    }
  },

  cancel: async () => {
    const jobId = activeJobId
    activeJobId = null
    recorder?.cancel()
    recorder = null
    appendChain = Promise.resolve()
    appendError = null
    set({
      state: 'idle',
      progress: null,
      level: 0,
      durationMs: 0,
      liveTranscript: '',
      result: null,
      error: null
    })
    if (jobId) {
      try {
        await window.remindMe.cancelVoiceTranscription(jobId)
      } catch {
        // The worker may already have finished between the click and this cancellation request.
      }
    }
  },

  warm: async () => {
    if (
      get().warming ||
      activeJobId ||
      ['requesting', 'recording', 'transcribing'].includes(get().state)
    )
      return
    const jobId = makeJobId()
    activeJobId = jobId
    set({ warming: true, error: null })
    try {
      const runtime = await window.remindMe.warmVoiceModel(jobId)
      if (activeJobId === jobId) activeJobId = null
      set({ runtime, warming: false })
    } catch (error) {
      if (activeJobId === jobId) activeJobId = null
      set({ warming: false, error: friendlyVoiceError(error) })
    }
  },

  clearReady: () => {
    if (get().state === 'ready' || get().state === 'error') {
      set({
        state: 'idle',
        progress: null,
        result: null,
        liveTranscript: '',
        error: null,
        durationMs: 0
      })
    }
  }
}))

window.remindMe.onVoiceProgress((progress) => {
  if (progress.jobId !== activeJobId) return
  if (progress.partialText) {
    useVoiceStore.setState({ progress, liveTranscript: progress.partialText })
  } else {
    useVoiceStore.setState({ progress })
  }
})
