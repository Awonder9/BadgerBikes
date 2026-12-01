// Is the bike share closed? Read from the live feed, never from the calendar alone: a date can only explain it.
import { SEASON } from '../config'
import type { Station } from '../types'

/**
 * No dock in the city lets a bike be taken: none is in service (or listed at all), none is renting, or the bikes are
 * gone. False while the feed says nothing about any dock: that is missing data, not a closed service.
 */
export function serviceClosed(stations: readonly Station[]): boolean {
  if (stations.length > 0 && stations.every((s) => s.status === null)) return false
  const inService = stations.filter((s) => s.status?.isInstalled)
  if (!inService.some((s) => s.status?.isRenting)) return true
  return inService.length >= SEASON.minDocksForNoBikes && inService.every((s) => s.status?.bikes === 0)
}

/** The time of year this city usually closes for winter (in its own time zone). */
export function winterBreak(systemId: string | null, nowMs: number, timeZone: string | undefined): boolean {
  if (!systemId || !(SEASON.closesForWinter as readonly string[]).includes(systemId)) return false
  const month = Number(new Intl.DateTimeFormat('en-US', { month: 'numeric', timeZone }).format(nowMs))
  return month >= SEASON.winterFromMonth || month <= SEASON.winterToMonth
}
