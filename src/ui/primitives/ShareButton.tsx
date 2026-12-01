// "Share": the phone's share sheet when there is one, else the clipboard ("Copied"), else a prompt to copy.
import { useState } from 'react'
import { useI18n } from '../../i18n/useT'
import { shareLink } from '../../native/share'
import { isNativeApp } from '../platform'
import { countUse } from '../usage'
import { ActionTile, TextButton } from './Button'

/** `tile`: one of a row of small actions (a dock's card); otherwise a quiet text button (the planner's header). */
export function ShareButton({ title, url, tile = false, className = '' }: { title: string; url: () => string; tile?: boolean; className?: string }) {
  const [copied, setCopied] = useState(false)
  const { t } = useI18n()
  const share = async () => {
    countUse('share')
    const link = url()
    try {
      if (typeof navigator.share === 'function') return await navigator.share({ title, url: link })
      // Android's web view (our Android app) has no Web Share: the phone's own share sheet.
      if (isNativeApp()) return void (await shareLink(title, link))
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
    }
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      window.prompt(t.copyLink, link)
    }
  }
  const label = copied ? t.copied : t.share
  return tile ? (
    <ActionTile icon="share" className={className} onClick={() => void share()} aria-live="polite">
      {label}
    </ActionTile>
  ) : (
    <TextButton icon="share" className={className} onClick={() => void share()} aria-live="polite">
      {label}
    </TextButton>
  )
}
