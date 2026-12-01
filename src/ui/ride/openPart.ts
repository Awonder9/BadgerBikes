// Opening one of the ride's Google Maps links, from the planner's footer or the ride screen.
import { useRideStore } from '../../ride/rideStore'
import type { RidePlan } from './useRidePlan'

export function openPart(plan: Pick<RidePlan, 'rideParts' | 'walkToDock' | 'walkLink'>, i: number): void {
  const ride = useRideStore.getState()
  const part = plan.rideParts[i]
  if (!part) return
  // Walking to the dock first: the timer waits for "I've unlocked a bike".
  ride.markPartOpened(i, part.fromDock, !(i === 0 && plan.walkToDock))
  // The last link of the trip: stop saving the plan on the device.
  if (!plan.walkLink && i === plan.rideParts.length - 1) ride.finishPlan()
}
