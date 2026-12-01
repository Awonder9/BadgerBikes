// How to add the app to the home screen (iOS Safari / Android Chrome), offered once (settings.installTipSeen): after the
// rider has used the app for something (a dock's card, a planned ride) and is back on the map, never as the first thing
// they see, mid-ride, or inside the installed app. The steps are this phone's; on a computer it asks which phone.
import { useEffect, useRef, useState } from 'react'
import { APP } from '../../config'
import { useStationsSnapshot } from '../../data/hooks'
import { rideUnderWay, useRideStore } from '../../ride/rideStore'
import { useAppStore } from '../../store/appStore'
import { useI18n } from '../../i18n/useT'
import { isStandalone, platform } from '../platform'
import { Button, IconButton, TextButton } from '../primitives/Button'

type Os = 'ios' | 'android'

/** Opened a dock's card or planned a route in this visit. */
function useHasUsedApp(): boolean {
  const [used, setUsed] = useState(false)
  useEffect(() => {
    const check = () => {
      if (useAppStore.getState().panel === 'station' || useRideStore.getState().status === 'ready') setUsed(true)
    }
    check()
    const stops = [useAppStore.subscribe(check), useRideStore.subscribe(check)]
    return () => stops.forEach((stop) => stop())
  }, [])
  return used
}

export function InstallTip() {
  const seen = useAppStore((s) => s.settings.installTipSeen)
  // Off entirely once seen: nothing here keeps watching the stores.
  return seen || isStandalone() ? null : <InstallTipOffer />
}

function InstallTipOffer() {
  const used = useHasUsedApp()
  const onMap = useAppStore((s) => s.panel === 'browse')
  const riding = useRideStore(rideUnderWay)
  const systemId = useAppStore((s) => s.systemId)
  const { snapshot } = useStationsSnapshot(systemId)
  const detected = platform()
  const [os, setOs] = useState<Os | null>(detected === 'desktop' ? null : detected)
  const ref = useRef<HTMLDialogElement>(null)
  const { t } = useI18n()
  const show = used && onMap && !riding && !!snapshot

  useEffect(() => {
    const d = ref.current
    if (show && d && !d.open) d.showModal?.()
  }, [show])

  if (!show) return null
  const close = () => {
    ref.current?.close?.()
    useAppStore.getState().updateSettings({ installTipSeen: true })
  }
  const info = os ? { ...t.install[os], steps: t.install[os].steps(APP.name) } : null
  const other: Os = os === 'ios' ? 'android' : 'ios'

  return (
    <dialog ref={ref} aria-labelledby="install-tip-title" onCancel={close} className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-3xl bg-raised p-0 text-ink shadow-2xl backdrop:bg-black/50">
      <div className="space-y-4 p-5">
        <div className="flex items-start gap-2">
          <h2 id="install-tip-title" className="flex-1 pt-1.5 text-lg font-semibold">
            {info ? info.title : t.getOnPhone(APP.name)}
          </h2>
          <IconButton icon="close" label={t.close} className="-mr-2" onClick={close} />
        </div>
        <p className="text-muted">{t.installIntro}</p>
        {info ? (
          <>
            <ol className="list-decimal space-y-2 pl-5">
              {info.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <p className="text-sm text-muted">{info.note}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TextButton className="-ml-2" onClick={() => setOs(other)}>
                {t.otherPhone(other === 'ios' ? t.iphone : t.android)}
              </TextButton>
              {/* oxlint-disable-next-line jsx-a11y/no-autofocus -- a modal should focus its main choice, not Close */}
              <Button autoFocus onClick={close}>
                {t.gotIt}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              {(['ios', 'android'] as const).map((o) => (
                // oxlint-disable-next-line jsx-a11y/no-autofocus -- a modal should focus its main choice, not Close
                <Button key={o} size="nav" variant="tonal" autoFocus={o === 'ios'} onClick={() => setOs(o)}>
                  {o === 'ios' ? t.iphone : t.android}
                </Button>
              ))}
            </div>
            <Button variant="ghost" block onClick={close}>
              {t.maybeLater}
            </Button>
          </>
        )}
      </div>
    </dialog>
  )
}
