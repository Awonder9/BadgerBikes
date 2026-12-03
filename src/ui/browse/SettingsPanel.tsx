// Settings, in groups (riding, places, display, privacy and about), and the About page.
import { useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { APP, POLL, RIDE } from '../../config'
import { useMeta, useStationsSnapshot, useSystemDetails } from '../../data/hooks'
import { SYSTEMS } from '../../data/systems'
import { LANG_NAMES, LANGS, type LanguageSetting } from '../../i18n/lang'
import { useI18n } from '../../i18n/useT'
import { fleetComposition } from '../../lib/stationState'
import { useAppStore } from '../../store/appStore'
import type { SavedPlace, Settings } from '../../store/types'
import { isNativeApp } from '../platform'
import { IconButton, TextButton } from '../primitives/Button'
import { Select, Switch } from '../primitives/Field'
import { Icon } from '../primitives/Icon'
import { AlertsSettings } from '../ride/AlertsHelp'
import { changeCity } from '../ride/rideActions'
import { PanelHeader } from './PanelHeader'
import { PassSelect } from './PassSelect'
import { SearchBox } from './SearchBox'

// Labels may wrap and selects are capped, so no row is ever wider than the screen.
const ROW = 'flex min-h-14 min-w-0 items-center justify-between gap-4 px-4 py-1.5'
const VALUE = 'max-w-[58%] shrink'

function Group({ title, children, label }: { title: string; children: ReactNode; label?: string }) {
  return (
    <section aria-label={label ?? title} className="space-y-2">
      <h3 className="px-1 text-sm font-semibold text-muted">{title}</h3>
      <div className="divide-y divide-line overflow-hidden rounded-2xl bg-card">{children}</div>
    </section>
  )
}

/** A row that opens something. */
function LinkRow({ icon, onClick, children }: { icon: 'history' | 'info'; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`${ROW} w-full text-left transition-colors active:bg-field`} onClick={onClick}>
      <span className="flex min-w-0 items-center gap-3">
        <Icon name={icon} size={20} className="shrink-0 text-muted" /> {children}
      </span>
      <Icon name="chevronRight" size={20} className="shrink-0 text-muted" />
    </button>
  )
}

export function SettingsPanel() {
  const { settings, systemId } = useAppStore(useShallow((s) => ({ settings: s.settings, systemId: s.systemId })))
  const { details } = useSystemDetails(systemId)
  const { snapshot } = useStationsSnapshot(systemId)
  // "Prefer e-bikes" only means something where there are both kinds.
  const mixedFleet = !!snapshot && fleetComposition(snapshot.stations) === 'mixed'
  const update = (patch: Partial<Settings>) => useAppStore.getState().updateSettings(patch)
  // This server offers the ride backup (the storage note says where the rides go then).
  const backup = !!useMeta()?.googleClientId
  const { t } = useI18n()
  return (
    <section aria-label={t.settings} className="space-y-5 px-4 pb-6">
      <PanelHeader title={t.settings} onBack={() => useAppStore.getState().setPanel('browse')} />

      <Group title={t.settingsRiding}>
        <label className={ROW}>
          <span>{t.city}</span>
          <Select className={VALUE} value={systemId ?? ''} onChange={(e) => changeCity(e.target.value)}>
            {[...SYSTEMS]
              .sort((a, b) => a.city.localeCompare(b.city) || a.name.localeCompare(b.name))
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.city || s.name}
                  {s.active ? '' : t.closedForSeason}
                </option>
              ))}
          </Select>
        </label>
        {systemId && details && details.passes.length > 0 && (
          <label className={ROW}>
            <span>{t.myPass}</span>
            <PassSelect systemId={systemId} details={details} className={VALUE} />
          </label>
        )}
        <label className={ROW}>
          <span>{t.maxRideBetweenDocks}</span>
          <Select className={VALUE} value={settings.maxRideMinutes} onChange={(e) => update({ maxRideMinutes: Number(e.target.value) })}>
            {[...new Set([...RIDE.maxRideChoices, settings.maxRideMinutes])]
              .sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b))
              .map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? t.unlimited : t.minutes(m)}
                </option>
              ))}
          </Select>
        </label>
        <label className={ROW}>
          <span>{t.riders}</span>
          <Select className={VALUE} value={settings.partySize} onChange={(e) => update({ partySize: Number(e.target.value) })}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </label>
        {mixedFleet && (
          <label className={ROW}>
            <span className="min-w-0">
              {t.preferEbikes}
              <span className="block text-sm text-muted">{t.preferEbikesHelp}</span>
            </span>
            <Switch checked={settings.preferEbikes} onChange={(e) => update({ preferEbikes: e.target.checked })} />
          </label>
        )}
        <LinkRow icon="history" onClick={() => useAppStore.getState().setPanel('rides')}>
          {t.rides.settingsRow}
        </LinkRow>
      </Group>

      <AlertsSettings />

      {systemId && <SavedPlacesSettings systemId={systemId} />}

      <Group title={t.settingsDisplay}>
        <label className={ROW}>
          <span>{t.language}</span>
          <Select className={VALUE} value={settings.language} onChange={(e) => update({ language: e.target.value as LanguageSetting })}>
            <option value="auto">{t.languageAuto}</option>
            {LANGS.map((l) => (
              <option key={l} value={l} lang={l}>
                {LANG_NAMES[l]}
              </option>
            ))}
          </Select>
        </label>
        <label className={ROW}>
          <span>{t.units}</span>
          <Select className={VALUE} value={settings.units} onChange={(e) => update({ units: e.target.value === 'metric' ? 'metric' : 'imperial' })}>
            <option value="imperial">{t.unitsImperial}</option>
            <option value="metric">{t.unitsMetric}</option>
          </Select>
        </label>
        <label className={ROW}>
          <span>{t.mapStyle}</span>
          <Select className={VALUE} value={settings.mapStyle} onChange={(e) => update({ mapStyle: e.target.value === 'dark' ? 'dark' : e.target.value === 'light' ? 'light' : 'auto' })}>
            <option value="auto">{t.styleAuto}</option>
            <option value="light">{t.styleLight}</option>
            <option value="dark">{t.styleDark}</option>
          </Select>
        </label>
      </Group>

      <Group title={t.settingsMore}>
        <LinkRow icon="info" onClick={() => useAppStore.getState().setPanel('about')}>
          {t.aboutLink}
        </LinkRow>
        {APP.instagram && (
          <a className={`${ROW} w-full`} href={APP.instagram.url} target="_blank" rel="noopener noreferrer">
            <span className="flex min-w-0 items-center gap-3">
              <Icon name="instagram" size={20} className="shrink-0 text-muted" /> {t.followInstagram}
            </span>
            <span className="text-sm text-muted">{APP.instagram.handle}</span>
          </a>
        )}
        <p className="px-4 py-3 text-sm text-muted">
          {isNativeApp() ? t.storageNoteNative : t.storageNote}
          {backup && !isNativeApp() && ` ${t.storageNoteBackup}`}
        </p>
      </Group>
    </section>
  )
}

/** Home, Work and favorite places for this city: set or change them by search, or remove them. And the recent ones. */
function SavedPlacesSettings({ systemId }: { systemId: string }) {
  const all = useAppStore((s) => s.savedPlaces)
  const { t } = useI18n()
  const [editing, setEditing] = useState<SavedPlace['icon'] | null>(null)
  const saved = all.filter((p) => p.systemId === systemId)
  const home = saved.find((p) => p.icon === 'home')
  const work = saved.find((p) => p.icon === 'work')
  const favorites = saved.filter((p) => p.icon === 'star')
  const remove = (p: SavedPlace, name: string) => <IconButton icon="close" label={t.remove(name)} className="-mr-2" onClick={() => useAppStore.getState().removeSavedPlace(p.id)} />
  const searchFor = (icon: SavedPlace['icon']) =>
    editing === icon && (
      <div className="flex items-center gap-1 px-4 pb-3">
        <div className="min-w-0 flex-1">
          <SearchBox
            key={icon}
            autoFocus
            label={t.searchToSave}
            placeholder={t.searchToSave}
            onCancel={() => setEditing(null)}
            onSelect={(p) => {
              useAppStore.getState().savePlace({ systemId, icon, label: icon === 'home' ? t.home : icon === 'work' ? t.work : p.name, place: { ...p, kind: 'saved' } })
              setEditing(null)
            }}
          />
        </div>
        <TextButton onClick={() => setEditing(null)}>{t.cancel}</TextButton>
      </div>
    )
  const homeWork = (icon: 'home' | 'work', p: SavedPlace | undefined) => {
    const name = icon === 'home' ? t.home : t.work
    return (
      <div key={icon}>
        <div className="flex min-h-14 items-center gap-3 px-4 py-1.5">
          <Icon name={icon} size={20} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1">
            <span className="block">{name}</span>
            <span className="block truncate text-sm text-muted">{p ? p.place.name : t.notSet}</span>
          </span>
          <TextButton className="min-w-11 justify-center" onClick={() => setEditing(icon)}>
            {p ? t.change : t.set}
          </TextButton>
          {p && remove(p, name)}
        </div>
        {searchFor(icon)}
      </div>
    )
  }
  return (
    <Group title={t.settingsPlaces} label={t.savedPlaces}>
      {homeWork('home', home)}
      {homeWork('work', work)}
      {favorites.map((p) => (
        <div key={p.id} className="flex min-h-14 items-center gap-3 px-4 py-1">
          <Icon name="star" size={20} className="shrink-0 text-amber-500" />
          <span className="min-w-0 flex-1 truncate">{p.place.name}</span>
          {remove(p, p.place.name)}
        </div>
      ))}
      {editing === 'star' ? (
        <div className="pt-3">{searchFor('star')}</div>
      ) : (
        <button type="button" className="flex min-h-14 w-full items-center gap-3 px-4 text-left font-medium text-accent transition-colors active:bg-field" onClick={() => setEditing('star')}>
          <Icon name="plus" size={20} className="shrink-0" /> {t.addFavorite}
        </button>
      )}
      <RecentPlacesSetting />
    </Group>
  )
}

/**
 * The recent places offered in search and as quick destinations (kept for every city; each offers its own): how many, and
 * a way to clear them all.
 */
function RecentPlacesSetting() {
  const count = useAppStore((s) => s.recentPlaces.length)
  const { t } = useI18n()
  return (
    <div className="flex min-h-14 items-center gap-3 px-4 py-1.5">
      <Icon name="clock" size={20} className="shrink-0 text-muted" />
      <span className="min-w-0 flex-1">
        <span className="block">{t.recentPlaces}</span>
        <span className="block text-sm text-muted">{t.recentCount(count)}</span>
      </span>
      <TextButton disabled={count === 0} aria-label={t.clearRecentAria} onClick={() => useAppStore.getState().clearRecent()}>
        {t.clear}
      </TextButton>
    </div>
  )
}

export function AboutPanel() {
  const meta = useMeta()
  const systemId = useAppStore((s) => s.systemId)
  const { details } = useSystemDetails(systemId)
  const { t } = useI18n()
  const link = 'font-medium text-accent underline underline-offset-2'
  return (
    <section aria-label={t.about} className="space-y-3 px-4 pb-6">
      <PanelHeader title={t.about} onBack={() => useAppStore.getState().setPanel('settings')} />
      <p>{t.aboutIntro}</p>
      {APP.instagram && (
        <a className={`inline-flex min-h-11 items-center gap-2 ${link}`} href={APP.instagram.url} target="_blank" rel="noopener noreferrer">
          <Icon name="instagram" size={20} className="shrink-0" /> {t.followInstagram} ({APP.instagram.handle})
        </a>
      )}
      <ul className="list-disc space-y-1.5 rounded-2xl bg-card py-3.5 pl-8 pr-4 text-sm text-muted">
        <li>{t.creditStations(Math.round(POLL.statusAfterFeedMs / 60_000))}</li>
        <li>{t.creditMap}</li>
        <li>{t.creditRouting}</li>
        <li>{t.creditSearch}</li>
        <li>{t.creditWeather}</li>
      </ul>
      <p>
        <a className={link} href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener noreferrer">
          {t.reportMapProblem}
        </a>
      </p>
      {meta?.contactEmail && (
        <p>
          {t.operatorContact}{' '}
          <a className={link} href={`mailto:${meta.contactEmail}`}>
            {meta.contactEmail}
          </a>
        </p>
      )}
      {details?.phone && <p>{t.support(details.name, details.phone)}</p>}
      {meta && <p className="text-sm text-muted">{t.version(meta.version)}</p>}
    </section>
  )
}
