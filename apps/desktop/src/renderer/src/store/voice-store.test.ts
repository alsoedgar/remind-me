import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceProgressEvent } from '@remind-me/contracts'
import { VoiceRecorder } from '../voice-recorder'
import { useAssistantStore } from './assistant-store'
import type { useVoiceStore } from './voice-store'

let voice: typeof useVoiceStore
let onProgress: (event: VoiceProgressEvent) => void

const startStream = vi.fn(async ({ jobId }: { jobId: string }) => ({ jobId, started: true }))
const cancel = vi.fn(async () => ({ cancelled: true }))
const live = vi.fn(async (jobId: string) => ({ jobId, text: 'Live result' }))
const final = vi.fn(async ({ jobId }: { jobId: string }) => ({ jobId, text: 'Final result' }))

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal('window', {
    remindMe: {
      onVoiceProgress: (callback: typeof onProgress) => {
        onProgress = callback
      },
      startVoiceStream: startStream,
      cancelVoiceTranscription: cancel,
      finishVoiceStream: live,
      transcribeVoice: final,
      getVoiceInfo: async () => {
        throw new Error('Optional runtime status unavailable')
      }
    }
  })
  vi.spyOn(VoiceRecorder.prototype, 'start').mockResolvedValue()
  vi.spyOn(VoiceRecorder.prototype, 'stop').mockResolvedValue({
    samples: new Float32Array(16_000),
    durationMs: 1000
  })
  if (!voice) voice = (await import('./voice-store')).useVoiceStore
  useAssistantStore.getState().setComposer('Draft')
})

afterEach(async () => {
  await voice.getState().cancel()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('offline voice input', () => {
  it('keeps live text separate and preserves a typed draft through cancellation', async () => {
    await voice.getState().start()
    const jobId = startStream.mock.calls[0]![0].jobId
    const partial = {
      jobId,
      partialText: 'partial',
      stage: 'transcribing',
      message: 'Working',
      progress: 0.5
    } as const
    onProgress(partial)
    expect(voice.getState().liveTranscript).toBe('partial')
    expect(useAssistantStore.getState().composer).toBe('Draft')
    await voice.getState().cancel()
    onProgress(partial)
    expect(voice.getState().liveTranscript).toBe('')
    expect(useAssistantStore.getState().composer).toBe('Draft')
  })

  it('appends a final transcript only once, even on double stop or failed status refresh', async () => {
    await voice.getState().start()
    const stopping = voice.getState().stop()
    useAssistantStore.getState().setComposer('New draft')
    await voice.getState().stop()
    await stopping
    expect(final).toHaveBeenCalledTimes(1)
    expect(voice.getState().state).toBe('ready')
    expect(useAssistantStore.getState().composer).toBe('New draft Final result')
  })

  it('retains the completed live result if the second decode fails', async () => {
    final.mockRejectedValueOnce(new Error('Decode failed'))
    await voice.getState().start()
    await voice.getState().stop()
    expect(useAssistantStore.getState().composer).toBe('Draft Live result')
    expect(voice.getState().state).toBe('ready')
  })

  it('does not open the microphone when cancelled during worker startup', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    startStream.mockImplementationOnce(async ({ jobId }) => {
      await gate
      return { jobId, started: true }
    })
    const opening = voice.getState().start()
    await voice.getState().cancel()
    release()
    await opening
    expect(VoiceRecorder.prototype.start).not.toHaveBeenCalled()
    expect(voice.getState().state).toBe('idle')
  })

  it('does not start a second decode after cancelling during live finalization', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    live.mockImplementationOnce(async (jobId) => {
      await gate
      return { jobId, text: 'Old result' }
    })
    await voice.getState().start()
    const stopping = voice.getState().stop()
    await vi.waitFor(() => expect(live).toHaveBeenCalled())
    await voice.getState().cancel()
    await voice.getState().start()
    release()
    await stopping
    expect(final).not.toHaveBeenCalled()
    expect(voice.getState().state).toBe('recording')
    expect(useAssistantStore.getState().composer).toBe('Draft')
  })
})
