import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { initialAppState, useAppStore } from '../store/appStore'
import { currentMessages, loadMessages, useI18n } from './useT'

function Probe() {
  const { t, lang } = useI18n()
  return (
    <p>
      {lang}: {t.rideHere}
    </p>
  )
}

afterEach(() => {
  cleanup()
  useAppStore.setState({ ...initialAppState })
})

describe('the rider’s language', () => {
  it('English is built in; another language is loaded when chosen, with English (and its formatting) meanwhile', async () => {
    useAppStore.getState().updateSettings({ language: 'zh-Hant' })
    render(<Probe />)
    expect(screen.getByText('en: Ride here')).toBeTruthy()
    expect(await screen.findByText('zh-Hant: 騎到這裡')).toBeTruthy()
    expect(currentMessages().rideHere).toBe('騎到這裡')
  })

  it('is loaded before the first render when it is the rider’s (main.tsx), and once', async () => {
    useAppStore.getState().updateSettings({ language: 'zh-Hans' })
    const first = loadMessages('zh-Hans')
    expect(loadMessages('zh-Hans')).toBe(first)
    await first
    render(<Probe />)
    expect(screen.getByText('zh-Hans: 骑到这里')).toBeTruthy()
    expect((await loadMessages('en')).rideHere).toBe('Ride here')
  })
})
