import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createQueryClient, qk } from '../../data/hooks'
import { setFetchImpl } from '../../lib/http'
import { useLocationStore } from '../../location/locationStore'
import { initialAppState, useAppStore } from '../../store/appStore'
import { MADISON, makeStation } from '../../test/factories'
import type { Station } from '../../types'
import { StationList } from './StationList'

let restore = () => {}
beforeEach(() => {
  restore = setFetchImpl(() => Promise.reject(new Error('no network in tests')))
})
afterEach(() => {
  cleanup()
  restore()
  useAppStore.setState({ ...initialAppState })
  useLocationStore.setState({ fix: null })
})

function list(stations: Station[]) {
  const client = createQueryClient()
  const now = Date.now()
  client.setQueryData(qk.stations('bcycle_madison'), { systemId: 'bcycle_madison', lastUpdatedMs: now, fetchedAtMs: now, stations })
  useAppStore.setState({ systemId: 'bcycle_madison', panel: 'list' })
  return render(
    <QueryClientProvider client={client}>
      <StationList />
    </QueryClientProvider>,
  )
}

const STATIONS = () => [
  makeStation({ id: 'far', name: 'Café Corner', coord: MADISON.memorialUnion, bikes: 0, docks: 9 }),
  makeStation({ id: 'near', name: 'Wisconsin & E. Mifflin', coord: MADISON.wisconsinMifflin, bikes: 4, docks: 0 }),
  makeStation({ id: 'mid', name: 'Library Mall', coord: MADISON.libraryMall, bikes: 3, docks: 3 }),
]
/** The docks on screen, in order. */
const names = () => screen.getAllByRole('listitem').map((li) => STATIONS().find((s) => li.textContent?.includes(s.name))?.name)

describe('the station list', () => {
  it('lists by name until the rider’s position is known, then nearest first', () => {
    list(STATIONS())
    expect(names()).toEqual(['Café Corner', 'Library Mall', 'Wisconsin & E. Mifflin'])
    cleanup()
    useLocationStore.setState({ fix: { coord: MADISON.capitol, accuracy: 10, heading: null, speed: null, timestampMs: Date.now() } })
    list(STATIONS())
    expect(names()).toEqual(['Wisconsin & E. Mifflin', 'Library Mall', 'Café Corner'])
  })

  it('finds by name without accents, and filters by bikes and docks together', () => {
    list(STATIONS())
    const field = screen.getByRole('searchbox', { name: 'Find a station by name' })
    fireEvent.change(field, { target: { value: 'cafe' } })
    expect(names()).toEqual(['Café Corner'])
    fireEvent.click(screen.getByRole('button', { name: 'Has bikes' }))
    expect(screen.getByText('No stations match.')).toBeTruthy()
    fireEvent.change(field, { target: { value: '' } })
    expect(names()).toEqual(['Library Mall', 'Wisconsin & E. Mifflin'])
    fireEvent.click(screen.getByRole('button', { name: 'Has docks' }))
    expect(names()).toEqual(['Library Mall'])
  })

  it('offers “Starred” only where the rider starred a dock of this city', () => {
    list(STATIONS())
    expect(screen.queryByRole('button', { name: 'Starred' })).toBeNull()
    cleanup()
    useAppStore.setState({ starredStations: ['bcycle_madison:mid', 'bcycle_houston:other'] })
    list(STATIONS())
    fireEvent.click(screen.getByRole('button', { name: 'Starred' }))
    expect(names()).toEqual(['Library Mall'])
  })
})
