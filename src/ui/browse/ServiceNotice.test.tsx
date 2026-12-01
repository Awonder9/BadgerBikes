import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createQueryClient, qk } from '../../data/hooks'
import { mergeStations, normalizeStationInformation, normalizeStationStatus } from '../../data/gbfs'
import { setFetchImpl } from '../../lib/http'
import { initialAppState, useAppStore } from '../../store/appStore'
import madisonInfo from '../../test/fixtures/gbfs/madison_station_information.json'
import madisonStatus from '../../test/fixtures/gbfs/madison_station_status.json'
import madisonWinter from '../../test/fixtures/gbfs/madison_station_status_winter.json'
import { BrowsePanel } from './HomePanel'
import { ServiceNotice } from './ServiceNotice'

let restore = () => {}
beforeEach(() => {
  restore = setFetchImpl(() => Promise.reject(new Error('no network in tests')))
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  cleanup()
  restore()
  vi.useRealTimers()
  useAppStore.setState({ ...initialAppState })
})

/** `status`: a captured station_status feed. */
function show(status: unknown, atIso: string, systemId = 'bcycle_madison', what = <ServiceNotice />) {
  vi.setSystemTime(atIso)
  const client = createQueryClient()
  const stations = mergeStations(normalizeStationInformation(madisonInfo), normalizeStationStatus(status).statuses)
  client.setQueryData(qk.stations(systemId), { systemId, lastUpdatedMs: Date.now(), fetchedAtMs: Date.now(), stations })
  useAppStore.setState({ systemId })
  render(<QueryClientProvider client={client}>{what}</QueryClientProvider>)
}

describe('a closed bike share', () => {
  it('says BCycle has likely closed for the season, on Madison’s real winter feed', () => {
    show(madisonWinter, '2026-12-15T18:00:00Z')
    expect(screen.getByRole('status').textContent).toMatch(/No stations are available right now.*likely closed for the season.*December until sometime in March/)
  })

  it('doesn’t blame the winter in summer, or in a city not known to close for it', () => {
    show(madisonWinter, '2026-07-15T18:00:00Z')
    expect(screen.getByRole('status').textContent).toMatch(/No stations are available right now.*may have closed/)
    cleanup()
    show(madisonWinter, '2026-12-15T18:00:00Z', 'bcycle_santabarbara')
    expect(screen.getByRole('status').textContent).not.toContain('March')
  })

  it('says nothing while docks are renting, whatever the date', () => {
    show(madisonStatus, '2026-12-20T18:00:00Z')
    expect(screen.queryByText('No stations are available right now')).toBeNull()
  })

  it('takes the place of search and planning on the home panel', () => {
    show(madisonWinter, '2026-12-15T18:00:00Z', 'bcycle_madison', <BrowsePanel />)
    expect(screen.getByText('No stations are available right now')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Plan a ride' })).toBeNull()
    expect(screen.getByRole('button', { name: 'All stations' })).toBeTruthy()
    cleanup()
    show(madisonStatus, '2026-12-10T18:00:00Z', 'bcycle_madison', <BrowsePanel />)
    expect(screen.getByRole('button', { name: 'Plan a ride' })).toBeTruthy()
  })
})
