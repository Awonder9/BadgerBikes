import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRideStore } from '../../ride/rideStore'
import { initialAppState, useAppStore } from '../../store/appStore'
import { MADISON, makeSnapshot, makeStation } from '../../test/factories'
import type { LngLat } from '../../types'

const device = vi.hoisted(() => ({ allowed: true, here: null as [number, number] | null, asked: 0 }))
vi.mock('../../location/geoSource', async (real) => ({ ...(await real<object>()), locationAllowed: () => Promise.resolve(device.allowed) }))
vi.mock('../../location/locationStore', async (real) => ({
  ...(await real<object>()),
  waitForFix: () => {
    device.asked++
    return Promise.resolve(device.here)
  },
}))
vi.mock('../../data/hooks', async (real) => ({ ...(await real<object>()), latestSnapshot: () => makeSnapshot([makeStation({ coord: MADISON.wisconsinMifflin })]) }))

const { useStartAtRider } = await import('./useStartAtRider')

beforeEach(() => {
  Object.assign(device, { allowed: true, here: MADISON.capitol, asked: 0 })
  useAppStore.setState({ ...initialAppState, systemId: 'bcycle_madison' })
  useRideStore.getState().reset()
})
afterEach(() => {
  cleanup()
  useRideStore.getState().reset()
})
const settle = () => new Promise((r) => setTimeout(r, 20))
const origin = () => useRideStore.getState().origin

describe('a plan with no start', () => {
  it('begins at the rider when location is already allowed', async () => {
    renderHook(() => useStartAtRider())
    await waitFor(() => expect(origin()).toMatchObject({ kind: 'myLocation', coord: MADISON.capitol }))
  })

  it('never asks for the location', async () => {
    device.allowed = false
    renderHook(() => useStartAtRider())
    await settle()
    expect([device.asked, origin()]).toEqual([0, null])
  })

  it('isn’t started from far away', async () => {
    device.here = [-87.65, 41.85] satisfies LngLat // Chicago
    renderHook(() => useStartAtRider())
    await settle()
    expect([device.asked, origin()]).toEqual([1, null])
  })

  it('keeps a start the rider chose', async () => {
    useRideStore.getState().setOrigin({ kind: 'search', name: 'Library Mall', coord: MADISON.libraryMall })
    renderHook(() => useStartAtRider())
    await settle()
    expect([device.asked, origin()?.name]).toEqual([0, 'Library Mall'])
  })
})
