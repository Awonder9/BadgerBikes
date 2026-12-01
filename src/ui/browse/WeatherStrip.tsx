// The city's weather now: temperature and conditions, wind (riders feel it most), and today's sunrise/sunset
// (riding home after dark). Data: GET /api/weather (Open-Meteo, the city's center); hidden until it loads. The chip is
// the home panel's one-glance version; tapping it shows the rest.
import { useShallow } from 'zustand/react/shallow'
import { WEATHER } from '../../config'
import { useWeather } from '../../data/weather'
import { getSystem } from '../../data/systems'
import { useI18n } from '../../i18n/useT'
import { formatClockTime, formatSpeed, formatTemperature } from '../../lib/format'
import { useAppStore } from '../../store/appStore'
import { compassIndex, weatherKind } from '../../weather/openMeteo'
import { Icon, type IconName } from '../primitives/Icon'

const skyIcon = (clear: boolean, isDay: boolean): IconName => (clear ? (isDay ? 'sun' : 'moon') : 'cloud')

export function WeatherChip({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { systemId, units } = useAppStore(useShallow((s) => ({ systemId: s.systemId, units: s.settings.units })))
  const w = useWeather(systemId)
  const { t } = useI18n()
  if (!w) return null
  const kind = weatherKind(w.code)
  const temp = formatTemperature(w.tempC, units)
  return (
    <button type="button" aria-expanded={open} aria-label={t.weatherChip(temp, t.weatherKind[kind])} onClick={onToggle} className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-field px-3 text-sm font-semibold tabular-nums active:bg-field-press">
      <Icon name={skyIcon(kind === 'clear', w.isDay)} size={18} className="text-muted" />
      {temp.replace(/[FC]$/, '')}
    </button>
  )
}

export function WeatherStrip() {
  const { systemId, units } = useAppStore(useShallow((s) => ({ systemId: s.systemId, units: s.settings.units })))
  const w = useWeather(systemId)
  const { t, lang } = useI18n()
  if (!w) return null
  const kind = weatherKind(w.code)
  const timeZone = getSystem(systemId)?.timezone
  const gust = w.gustKph !== null && w.gustKph - w.windKph >= WEATHER.gustShowDeltaKph ? formatSpeed(w.gustKph, units) : null
  return (
    <section aria-label={t.weatherNow} className="space-y-1.5 rounded-2xl bg-card p-3.5 text-sm">
      <p className="flex items-center gap-2">
        <Icon name={skyIcon(kind === 'clear', w.isDay)} size={18} className="shrink-0 text-muted" />
        <span className="font-semibold">{formatTemperature(w.tempC, units)}</span>
        <span>{t.weatherKind[kind]}</span>
        <span className="text-muted">· {t.feelsLike(formatTemperature(w.feelsLikeC, units))}</span>
      </p>
      <p className="flex items-center gap-2 text-muted">
        <Icon name="wind" size={18} className="shrink-0" />
        {t.windLine(formatSpeed(w.windKph, units), t.compass[compassIndex(w.windFromDeg)] ?? '', gust)}
      </p>
      {w.sunriseMs !== null && w.sunsetMs !== null && (
        <p className="flex items-center gap-2 text-muted">
          <Icon name="sun" size={18} className="shrink-0" />
          {t.sunriseSunset(formatClockTime(w.sunriseMs, timeZone, lang), formatClockTime(w.sunsetMs, timeZone, lang))}
        </p>
      )}
      <a className="inline-block text-xs text-muted underline" href={WEATHER.creditUrl} target="_blank" rel="noopener noreferrer">
        {t.weatherCredit}
      </a>
    </section>
  )
}
