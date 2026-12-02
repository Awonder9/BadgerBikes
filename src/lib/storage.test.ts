import { describe, expect, it, vi } from 'vitest'
import { requestPersistentStorage } from './storage'

describe('requestPersistentStorage', () => {
  it('is false where the browser has no StorageManager', async () => {
    expect(await requestPersistentStorage(undefined)).toBe(false)
    expect(await requestPersistentStorage({})).toBe(false)
  })

  it("doesn't ask again when the storage is already persistent", async () => {
    const persist = vi.fn<() => Promise<boolean>>(async () => true)
    expect(await requestPersistentStorage({ persisted: async () => true, persist })).toBe(true)
    expect(persist).not.toHaveBeenCalled()
  })

  it("asks when it isn't, and reports the browser's answer", async () => {
    expect(await requestPersistentStorage({ persisted: async () => false, persist: async () => true })).toBe(true)
    expect(await requestPersistentStorage({ persisted: async () => false, persist: async () => false })).toBe(false)
  })

  it('is false when the browser throws', async () => {
    expect(await requestPersistentStorage({ persist: () => Promise.reject(new Error('denied')) })).toBe(false)
  })
})
