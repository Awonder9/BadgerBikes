// The ride screen's own state: whether the rider opened the full plan under it. Not saved: every ride opens on its timer.
import { create } from 'zustand'

export const useRideUi = create<{ fullPlan: boolean; setFullPlan: (on: boolean) => void }>()((set) => ({
  fullPlan: false,
  setFullPlan: (fullPlan) => set({ fullPlan }),
}))
