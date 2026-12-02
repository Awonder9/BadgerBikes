// While the device is signed in, keeps the ride backup in step (src/account/sync.ts, loaded only then).
import { useEffect } from 'react'
import { useAccountStore } from '../../account/accountStore'

export function useRideSync(): void {
  const token = useAccountStore((s) => s.session?.token ?? null)
  useEffect(() => {
    if (!token) return
    let stop: (() => void) | null = null
    let cancelled = false
    void import('../../account/sync')
      .then(({ startSync }) => {
        if (!cancelled) stop = startSync()
      })
      .catch(() => {}) // offline before the code loaded: the next launch syncs
    return () => {
      cancelled = true
      stop?.()
    }
  }, [token])
}
