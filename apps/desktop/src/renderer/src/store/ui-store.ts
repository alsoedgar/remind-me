import { create } from 'zustand'

export type AppRoute = 'today' | 'calendar' | 'reminders' | 'settings'

interface UiState {
  route: AppRoute
  assistantOpen: boolean
  assistantWide: boolean
  setRoute: (route: AppRoute) => void
  setAssistantOpen: (open: boolean) => void
  toggleAssistantWide: () => void
}

export const useUiStore = create<UiState>((set) => ({
  route: 'today',
  assistantOpen: localStorage.getItem('remind-me:assistant-open') === 'true',
  assistantWide: localStorage.getItem('remind-me:assistant-wide') === 'true',
  setRoute: (route) => set({ route }),
  setAssistantOpen: (assistantOpen) => {
    localStorage.setItem('remind-me:assistant-open', String(assistantOpen))
    set({ assistantOpen })
  },
  toggleAssistantWide: () =>
    set((state) => {
      const assistantWide = !state.assistantWide
      localStorage.setItem('remind-me:assistant-wide', String(assistantWide))
      return { assistantWide }
    })
}))
