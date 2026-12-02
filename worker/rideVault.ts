// RideVault Durable Object: one per account (idFromName of its account key, worker/auth.ts) keeps that account's ride
// backup and its signed-in devices. The rules live in worker/rideVaultCore.ts; this class only gives them its storage.
//
// Stored: the rides as the devices recorded them (docks, times, the route as planned), markers of deleted rides, and one
// record per signed-in device (when it signed in and was last used) — no email address, name or Google id.
import { DurableObject } from 'cloudflare:workers'
import type { RideChange, RidesSyncResponse } from '../src/api/contract'
import { newSessionId } from './auth'
import { RideVaultCore, type VaultStorage } from './rideVaultCore'

export class RideVault extends DurableObject<Env> {
  private core(): RideVaultCore {
    return new RideVaultCore({ storage: this.ctx.storage as unknown as VaultStorage, now: () => Date.now(), newSessionId })
  }

  createSession(): Promise<string> {
    return this.core().createSession()
  }

  signOut(session: string): Promise<void> {
    return this.core().signOut(session)
  }

  deleteAccount(session: string): Promise<boolean> {
    return this.core().deleteAccount(session)
  }

  sync(session: string, cursor: number, changes: RideChange[]): Promise<RidesSyncResponse | null> {
    return this.core().sync(session, cursor, changes)
  }
}
