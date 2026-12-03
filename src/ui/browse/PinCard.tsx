// A spot on the map: a dropped pin, or a saved place's marker. Ride there, start there, or save it.
import { useReverseGeocode } from '../../geocode/hooks'
import { useI18n } from '../../i18n/useT'
import { directionsFromHereUrl } from '../../ride/googleMaps'
import { rideUnderWay, useRideStore } from '../../ride/rideStore'
import { findSavedPlace, useAppStore } from '../../store/appStore'
import type { Place } from '../../types'
import { ActionTile, Button, ButtonLink, IconButton } from '../primitives/Button'
import { rideTo, startRideFrom } from '../ride/rideActions'

export function PinCard() {
  const pin = useAppStore((s) => s.pin)
  const systemId = useAppStore((s) => s.systemId)
  const saved = useAppStore((s) => s.savedPlaces)
  // Mid-ride (a long press, or a saved place's marker tapped on the map) the pin must not re-plan the ride.
  const riding = useRideStore(rideUnderWay)
  // A saved place (its marker tapped) already has its name: its spot — Home, Work — isn't sent out to look it up.
  const savedHere = pin ? findSavedPlace(saved, systemId, null, pin) : undefined
  const { place, loading } = useReverseGeocode(savedHere ? null : pin)
  const { t } = useI18n()
  if (!pin) return null
  const p: Place = savedHere?.place ?? place ?? { kind: 'mapPick', name: t.droppedPin, coord: pin }
  const asPlace: Place = { ...p, coord: pin }
  return (
    <section aria-label={t.droppedPin} className="space-y-3 px-4 pb-4">
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold leading-tight">{loading ? t.lookingUp : p.name}</h2>
          {p.detail && <p className="text-sm text-muted">{p.detail}</p>}
        </div>
        <IconButton
          icon="close"
          label={t.close}
          className="-mr-2 -mt-1.5"
          onClick={() => {
            useAppStore.getState().dropPin(null)
            useAppStore.getState().setPanel('browse')
          }}
        />
      </header>
      <div className="grid grid-cols-2 gap-2">
        {riding ? (
          // Bike directions from where the rider is, keeping the ride's plan, timer and alerts (see StationCard).
          <ButtonLink size="lg" icon="bike" href={directionsFromHereUrl(pin, 'bicycling')} aria-label={t.bikeDirectionsAria(p.name)}>
            {t.rideHere}
          </ButtonLink>
        ) : (
          <Button size="lg" icon="bike" onClick={() => rideTo(asPlace)}>
            {t.rideHere}
          </Button>
        )}
        {/* Not mid-ride: a new start would clear the ride's timer and alerts (said below). */}
        <Button size="lg" variant="tonal" disabled={riding} onClick={() => startRideFrom(asPlace)}>
          {t.startFromHere}
        </Button>
      </div>
      {riding && <p className="text-sm text-muted">{t.planLockedMidRide}</p>}
      {systemId && (
        <div className="flex gap-2">
          {(['home', 'work', 'star'] as const).map((icon) => {
            const existing = findSavedPlace(saved, systemId, icon, pin)
            const label = icon === 'home' ? (existing ? t.savedAsHome : t.saveAsHome) : icon === 'work' ? (existing ? t.savedAsWork : t.saveAsWork) : existing ? t.placeSaved : t.savePlace
            return (
              <ActionTile
                key={icon}
                icon={existing ? 'check' : icon}
                pressed={!!existing}
                disabled={loading}
                onClick={() => {
                  const store = useAppStore.getState()
                  if (existing) store.removeSavedPlace(existing.id)
                  else store.savePlace({ systemId, icon, label: icon === 'home' ? t.home : icon === 'work' ? t.work : p.name, place: { ...asPlace, kind: 'saved' } })
                }}
              >
                {label}
              </ActionTile>
            )
          })}
        </div>
      )}
    </section>
  )
}
