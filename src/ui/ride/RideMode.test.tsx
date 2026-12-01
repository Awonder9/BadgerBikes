import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RIDE, UI } from '../../config'
import { createQueryClient } from '../../data/hooks'
import { setFetchImpl } from '../../lib/http'
import { useRideStore } from '../../ride/rideStore'
import { initialAppState, useAppStore } from '../../store/appStore'
import { RideMode } from './RideMode'
import { useRideUi } from './rideUi'
import { useRidePlan } from './useRidePlan'

const START = Date.parse('2026-10-03T17:00:00Z')

function Screen() {
  return <RideMode plan={useRidePlan()} />
}

let restore = () => {}
beforeEach(() => {
  restore = setFetchImpl(() => Promise.reject(new Error('no network in tests')))
  vi.useFakeTimers()
  vi.setSystemTime(START + 12 * 60_000)
  useAppStore.setState({ ...initialAppState, panel: 'ride' })
  useRideStore.getState().reset()
  useRideStore.setState({ openedParts: [0], rideStartedAtMs: START })
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Screen />
    </QueryClientProvider>,
  )
})
afterEach(() => {
  cleanup()
  restore()
  vi.useRealTimers()
  useRideStore.getState().reset()
  useRideUi.setState({ fullPlan: false })
})

describe('the ride screen', () => {
  it('ends the ride only on a second tap, and forgets a first tap nobody followed up', () => {
    fireEvent.click(screen.getByRole('button', { name: 'End ride' }))
    expect(useRideStore.getState().rideStartedAtMs).toBe(START)
    act(() => vi.advanceTimersByTime(UI.endRideConfirmMs + 100))
    // Back to the first tap.
    fireEvent.click(screen.getByRole('button', { name: 'End ride' }))
    expect(useRideStore.getState().rideStartedAtMs).toBe(START)
    fireEvent.click(screen.getByRole('button', { name: 'Tap again to end' }))
    expect(useRideStore.getState()).toMatchObject({ rideStartedAtMs: null, openedParts: [] })
  })

  it('restarts only the timer on “I re-docked”, with a moment to undo it', () => {
    fireEvent.click(screen.getByRole('button', { name: /re-docked|Docked along the way/i }))
    expect(useRideStore.getState()).toMatchObject({ rideStartedAtMs: START + 12 * 60_000, openedParts: [0] })
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(useRideStore.getState().rideStartedAtMs).toBe(START)
    fireEvent.click(screen.getByRole('button', { name: /re-docked|Docked along the way/i }))
    act(() => vi.advanceTimersByTime(RIDE.redockUndoSeconds * 1000 + 1000))
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('shows the time ridden to the eye and to a screen reader, and opens the full plan', () => {
    expect(screen.getByText('12:00')).toBeTruthy()
    expect(screen.getByText(/^Riding 12:00/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Full plan' }))
    expect(useRideUi.getState().fullPlan).toBe(true)
  })
})
