import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createQueryClient, qk } from '../../data/hooks'
import { setFetchImpl } from '../../lib/http'
import { useRideStore } from '../../ride/rideStore'
import { initialAppState, useAppStore } from '../../store/appStore'
import { makeStation } from '../../test/factories'

const device = vi.hoisted(() => ({ platform: 'ios' as 'ios' | 'android' | 'desktop', standalone: false }))
vi.mock('../platform', () => ({ platform: () => device.platform, isStandalone: () => device.standalone }))

const { InstallTip } = await import('./InstallTip')

let restore = () => {}
beforeEach(() => {
  restore = setFetchImpl(() => Promise.reject(new Error('no network in tests')))
  device.platform = 'ios'
  device.standalone = false
  useAppStore.setState({ ...initialAppState, systemId: 'bcycle_madison' })
  useRideStore.getState().reset()
})
afterEach(() => {
  cleanup()
  restore()
  useAppStore.setState({ ...initialAppState })
  useRideStore.getState().reset()
})

function open() {
  const client = createQueryClient()
  client.setQueryData(qk.stations('bcycle_madison'), { systemId: 'bcycle_madison', lastUpdatedMs: Date.now(), fetchedAtMs: Date.now(), stations: [makeStation({ id: 'a' })] })
  render(
    <QueryClientProvider client={client}>
      <InstallTip />
    </QueryClientProvider>,
  )
}
/** A dock's card opened and closed again. */
const useTheApp = () =>
  act(() => {
    useAppStore.getState().selectStation('a')
    useAppStore.getState().setPanel('browse')
  })
const title = () => screen.queryByText('Add to your iPhone home screen')

describe('the install tip', () => {
  it('comes after the rider has used the app, with this phone’s steps, once', () => {
    open()
    expect(title()).toBeNull() // never the first thing they see
    useTheApp()
    expect(title()).toBeTruthy()
    fireEvent.click(screen.getByText('Got it'))
    expect(useAppStore.getState().settings.installTipSeen).toBe(true)
    expect(title()).toBeNull()
  })

  it('waits while a ride is under way', () => {
    open()
    useTheApp()
    act(() => useRideStore.setState({ openedParts: [0], rideStartedAtMs: Date.now() }))
    expect(title()).toBeNull()
    act(() => useRideStore.getState().reset())
    expect(title()).toBeTruthy()
  })

  it('asks which phone on a computer, and stays away in the installed app', () => {
    device.platform = 'desktop'
    open()
    useTheApp()
    expect(title()).toBeNull()
    fireEvent.click(screen.getByText('iPhone (iOS)'))
    expect(title()).toBeTruthy()
    cleanup()
    device.platform = 'ios'
    device.standalone = true
    open()
    useTheApp()
    expect(title()).toBeNull()
  })
})
