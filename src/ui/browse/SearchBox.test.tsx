import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createQueryClient, qk } from '../../data/hooks'
import { setFetchImpl } from '../../lib/http'
import { initialAppState, useAppStore } from '../../store/appStore'
import { MADISON, makeStation } from '../../test/factories'
import type { Place } from '../../types'
import { goBack } from '../layout/backButton'
import { INLINE_SEARCH } from '../layout/layoutQueries'
import { SearchBox } from './SearchBox'

const RECENT: Place = { kind: 'search', name: 'Memorial Union', coord: MADISON.memorialUnion, detail: '800 Langdon St' }

let restore = () => {}
beforeEach(() => {
  restore = setFetchImpl(() => Promise.reject(new Error('no network in tests')))
  useAppStore.setState({ ...initialAppState, systemId: 'bcycle_madison', panel: 'browse', sheet: 'peek' })
})
afterEach(() => {
  cleanup()
  restore()
  useAppStore.setState({ ...initialAppState })
})

/** A panel with a search field in it. */
function show(props: Partial<Parameters<typeof SearchBox>[0]> = {}) {
  const client = createQueryClient()
  client.setQueryData(qk.stations('bcycle_madison'), { systemId: 'bcycle_madison', lastUpdatedMs: Date.now(), fetchedAtMs: Date.now(), stations: [makeStation({ id: 'a', name: 'Alpha & Main' }), makeStation({ id: 'b', name: 'Bravo Park' })] })
  const onSelect = vi.fn<(p: Place) => void>()
  const onCancel = vi.fn<() => void>()
  const { container } = render(
    <QueryClientProvider client={client}>
      <SearchBox label="Destination" placeholder="Where to?" onSelect={onSelect} onCancel={onCancel} {...props} />
    </QueryClientProvider>,
  )
  return { onSelect, onCancel, container }
}
const field = () => screen.getByRole('combobox', { name: 'Destination' })
const open = () => fireEvent.click(screen.getByRole('button', { name: /^Destination/ }))

describe('searching on a phone', () => {
  it('opens a screen of its own with the field ready to type in, outside the panel, and leaves the sheet alone', () => {
    const { container } = show()
    expect(screen.queryByRole('combobox')).toBeNull()
    open()
    expect(document.activeElement).toBe(field())
    // Inside the panel, a finger on the results would drag the sheet.
    expect(container.contains(screen.getByRole('dialog', { name: 'Destination' }))).toBe(false)
    expect(useAppStore.getState().sheet).toBe('peek')
  })

  it('finds docks by name as they are typed; the one chosen closes the screen and is remembered', () => {
    const { onSelect } = show()
    open()
    fireEvent.change(field(), { target: { value: 'brav' } })
    fireEvent.click(screen.getByRole('option', { name: /Bravo Park/ }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ kind: 'station', stationId: 'b' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(useAppStore.getState().recentPlaces[0]?.name).toBe('Bravo Park')
  })

  it('offers recent places before anything is typed, and takes the keyboard’s search key only once something is', () => {
    useAppStore.setState({ recentPlaces: [RECENT] })
    const { onSelect } = show()
    open()
    expect(screen.getByRole('option', { name: /Memorial Union/ })).toBeTruthy()
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(onSelect).not.toHaveBeenCalled()
    fireEvent.change(field(), { target: { value: 'alpha' } })
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ stationId: 'a' }))
  })

  it('says what can be searched when there is nothing to offer yet', () => {
    show()
    open()
    expect(screen.getByRole('status').textContent).toBe('Search a place, address or dock')
  })

  it('closes with Back — also Android’s, before the panel under it — and Escape, as giving up', () => {
    const { onCancel, onSelect } = show()
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    open()
    act(() => void goBack(useAppStore.getState()))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(useAppStore.getState().panel).toBe('browse')
    open()
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onCancel).toHaveBeenCalledTimes(3)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('keeps the keyboard up when the text is cleared, and puts it away when the results are scrolled', () => {
    useAppStore.setState({ recentPlaces: [RECENT] })
    show()
    open()
    fireEvent.change(field(), { target: { value: 'alpha' } })
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(field()).toHaveValue('')
    expect(document.activeElement).toBe(field())
    const row = screen.getByRole('option', { name: /Memorial Union/ })
    fireEvent.touchStart(row, { touches: [{ clientY: 300 }] })
    fireEvent.touchMove(row, { touches: [{ clientY: 296 }] }) // a tap that wobbles
    expect(document.activeElement).toBe(field())
    fireEvent.touchMove(row, { touches: [{ clientY: 260 }] })
    expect(document.activeElement).not.toBe(field())
  })

  it('opens by itself where the rider already asked to search (“Set” in Settings), and shows what is set otherwise', () => {
    show({ autoFocus: true })
    expect(document.activeElement).toBe(field())
    cleanup()
    show({ initialValue: 'Union South' })
    expect(screen.getByRole('button', { name: /^Destination:\s*Union South$/ })).toBeTruthy()
  })
})

describe('searching where there is room', () => {
  it('shows the results under the field', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((media) => ({ media, matches: media === INLINE_SEARCH, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList)
    const { onSelect, container } = show()
    expect(screen.queryByRole('button', { name: /^Destination/ })).toBeNull()
    fireEvent.focus(field())
    fireEvent.change(field(), { target: { value: 'brav' } })
    const row = screen.getByRole('option', { name: /Bravo Park/ })
    expect(container.contains(row)).toBe(true)
    fireEvent.click(row)
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ stationId: 'b' }))
    expect(field()).toHaveValue('Bravo Park')
  })
})
