// The planner's start, when the rider hasn't chosen one.
import { useEffect, useState } from 'react'
import { RIDE } from '../../config'
import { latestSnapshot } from '../../data/hooks'
import { currentMessages } from '../../i18n/useT'
import { haversine } from '../../lib/geo'
import { locationAllowed } from '../../location/geoSource'
import { waitForFix } from '../../location/locationStore'
import { rideUnderWay, useRideStore } from '../../ride/rideStore'
import { useAppStore } from '../../store/appStore'

/**
 * A plan with no start yet begins at the rider, when their location is already allowed (never asks) and a dock is near.
 * Once per opening of the planner: a start they clear stays cleared.
 */
export function useStartAtRider(): boolean {
  const [finding, setFinding] = useState(false)
  useEffect(() => {
    const empty = () => {
      const r = useRideStore.getState()
      return !r.origin && !r.startId && !r.bikeAt && !rideUnderWay(r)
    }
    if (!empty()) return
    let left = false
    void locationAllowed().then(async (allowed) => {
      if (!allowed || left) return
      setFinding(true)
      const here = await waitForFix()
      if (left) return
      setFinding(false)
      const near = here ? latestSnapshot(useAppStore.getState().systemId)?.stations.some((s) => haversine(here, s.coord) <= RIDE.autoStartMeters) : false
      if (here && near && empty()) useRideStore.getState().setOrigin({ kind: 'myLocation', name: currentMessages().myLocation, coord: here })
    })
    return () => {
      left = true
    }
  }, [])
  return finding
}
