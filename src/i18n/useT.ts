// React side of i18n: the rider's language from Settings ('auto' = the system/browser language).
//
// English is part of the app's startup code; each other language is a chunk of its own, loaded only for the riders who
// read it: before the first render when it is theirs (main.tsx), or when they pick it in Settings (English shows for the
// moment it takes). Its ~60 kB never delay anyone else's first screen. The Worker uses the full table (src/i18n/index.ts);
// the app must not import that, or every language is back in its startup code.
import { useSyncExternalStore } from 'react'
import { useAppStore } from '../store/appStore'
import { en, type Messages } from './en'
import { resolveLang, type Lang } from './lang'

const loaded: Partial<Record<Lang, Messages>> = { en }
const loading = new Map<Lang, Promise<Messages>>()
const listeners = new Set<() => void>()
/** Bumped whenever a language arrives, so the components showing English meanwhile render again. */
let version = 0

const importers: Record<Exclude<Lang, 'en'>, () => Promise<Messages>> = {
  'zh-Hans': () => import('./zhHans').then((m) => m.zhHans),
  'zh-Hant': () => import('./zhHant').then((m) => m.zhHant),
}

/**
 * A language's messages, loading them once (English is always here). Rejects only when the download fails (offline before
 * the app was cached): English is used then, and the next call tries again.
 */
export function loadMessages(lang: Lang): Promise<Messages> {
  const have = loaded[lang]
  if (have) return Promise.resolve(have)
  let pending = loading.get(lang)
  if (!pending) {
    pending = importers[lang as Exclude<Lang, 'en'>]().then((m) => {
      loaded[lang] = m
      version++
      for (const listener of listeners) listener()
      return m
    })
    pending.catch(() => loading.delete(lang))
    loading.set(lang, pending)
  }
  return pending
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const getVersion = () => version

/** `lang`'s messages once they are here; until then English (and English formatting), while they load. */
function useMessages(lang: Lang): { t: Messages; lang: Lang } {
  useSyncExternalStore(subscribe, getVersion, getVersion)
  const t = loaded[lang]
  if (t) return { t, lang }
  void loadMessages(lang).catch(() => {})
  return { t: en, lang: 'en' }
}

function systemLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return []
  return navigator.languages?.length ? navigator.languages : navigator.language ? [navigator.language] : []
}

/** Current language outside React (notifications, places created in event handlers). */
export function currentLang(): Lang {
  return resolveLang(useAppStore.getState().settings.language, systemLanguages())
}

/** Current messages outside React: the rider's language once loaded (main.tsx loads it before the first render). */
export function currentMessages(): Messages {
  return loaded[currentLang()] ?? en
}

export function useLang(): Lang {
  const setting = useAppStore((s) => s.settings.language)
  return resolveLang(setting, systemLanguages())
}

/** UI text in the rider's language. */
export function useT(): Messages {
  return useMessages(useLang()).t
}

/** Text plus the language code, for components that also format numbers, durations or distances. */
export function useI18n(): { t: Messages; lang: Lang } {
  return useMessages(useLang())
}
