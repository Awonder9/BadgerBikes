// "Back up your rides" in Your rides (docs/ARCHITECTURE.md §8d): signing in with Google, then which account the rides go
// to, how the backup is doing, signing out (keeping the rides here or not) and deleting the backup. Website only: Google
// refuses sign-in inside the iOS/Android apps' web view, and those apps have no way back from its page yet.
import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAccountStore } from '../../account/accountStore'
import { googleSignInUrl } from '../../account/google'
import { deleteAccount, signOut } from '../../account/sync'
import { useMeta } from '../../data/hooks'
import { LANG_TAGS } from '../../i18n/lang'
import { useI18n } from '../../i18n/useT'
import { toAppError } from '../../lib/errors'
import { Button, TextButton } from '../primitives/Button'
import { Icon } from '../primitives/Icon'
import { Spinner } from '../primitives/Spinner'
import { isNativeApp } from '../platform'

/** Google's "G" (its branding rules: the four-color mark, unaltered, on the sign-in button). */
function GoogleLogo() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48" className="shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

/** The privacy and terms pages (public/privacy.html, public/terms.html), beside the app. */
function PolicyLinks() {
  const { t } = useI18n()
  return (
    <span className="inline-flex flex-wrap gap-x-1">
      {(
        [
          ['/privacy.html', t.account.privacy],
          ['/terms.html', t.account.terms],
        ] as const
      ).map(([href, label]) => (
        <a key={href} href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center px-2 text-sm text-accent underline first:-ml-2">
          {label}
        </a>
      ))}
    </span>
  )
}

/** How the last sign-in went, or why the device was signed out — once. */
export function AccountNotice() {
  const notice = useAccountStore((s) => s.notice)
  const { t } = useI18n()
  if (!notice) return null
  return (
    <p role="status" className={`flex items-start gap-2 rounded-2xl p-3.5 text-sm ${notice === 'signedIn' ? 'bg-tint' : 'bg-warn-bg text-warn'}`}>
      <span className="flex-1">{t.account.result[notice]}</span>
      <button type="button" aria-label={t.dismiss} className="min-h-6 shrink-0" onClick={() => useAccountStore.setState({ notice: null })}>
        <Icon name="close" size={16} />
      </button>
    </p>
  )
}

type Asking = null | 'signOut' | 'delete'
type Message = null | 'deleted' | 'deleteFailed' | 'deleteSignedOut'

export function BackupCard() {
  const clientId = useMeta()?.googleClientId ?? null
  const { session, status, lastSyncMs } = useAccountStore(useShallow((s) => ({ session: s.session, status: s.status, lastSyncMs: s.lastSyncMs })))
  const { t, lang } = useI18n()
  const [asking, setAsking] = useState<Asking>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Message>(null)
  if (!clientId || isNativeApp()) return null

  const signIn = async () => {
    setBusy(true)
    try {
      window.location.assign(await googleSignInUrl(clientId, window.location.origin))
    } catch {
      setBusy(false)
    }
  }
  const remove = async () => {
    setBusy(true)
    try {
      await deleteAccount()
      setMessage('deleted')
    } catch (e) {
      setMessage(toAppError(e).code === 'unauthorized' ? 'deleteSignedOut' : 'deleteFailed')
    } finally {
      setBusy(false)
      setAsking(null)
    }
  }
  const when = (ms: number) => new Intl.DateTimeFormat(LANG_TAGS[lang], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms)

  return (
    <section aria-label={t.account.title} className="space-y-3 rounded-2xl bg-card p-4">
      <h3 className="flex items-center gap-2 font-semibold">
        <Icon name="cloud" size={20} className="shrink-0 text-accent" />
        {t.account.title}
      </h3>
      {message && (
        <p role={message === 'deleted' ? 'status' : 'alert'} className={`text-sm ${message === 'deleted' ? '' : 'text-danger'}`}>
          {t.account[message]}
        </p>
      )}
      {!session ? (
        <>
          <p className="text-sm text-muted">{t.account.pitch}</p>
          <Button block variant="google" disabled={busy} onClick={() => void signIn()}>
            {busy ? <Spinner /> : <GoogleLogo />}
            {t.account.signIn}
          </Button>
          <PolicyLinks />
        </>
      ) : (
        <>
          <div className="text-sm">
            <p className="break-all font-medium">{t.account.backedUpTo(session.email)}</p>
            <p className={`flex items-center gap-1.5 ${status === 'error' ? 'text-warn' : 'text-muted'}`} aria-live="polite">
              {status === 'syncing' && <Spinner />}
              {status === 'syncing' ? t.account.syncing : status === 'error' ? t.account.syncError : lastSyncMs ? t.account.lastBackup(when(lastSyncMs)) : t.account.notYet}
            </p>
          </div>
          {asking === 'signOut' ? (
            <div role="group" aria-label={t.account.signOut} className="space-y-2">
              <p className="text-sm">{t.account.signOutAsk}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" onClick={() => void signOut(false).then(() => setAsking(null))}>
                  {t.account.keepRides}
                </Button>
                <Button size="sm" variant="dangerQuiet" onClick={() => void signOut(true).then(() => setAsking(null))}>
                  {t.account.removeRides}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setAsking(null)}>
                  {t.cancel}
                </Button>
              </div>
            </div>
          ) : asking === 'delete' ? (
            <div role="group" aria-label={t.account.deleteBackup} className="space-y-2">
              <p className="text-sm">{t.account.deleteBackupConfirm}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove()}>
                  {busy && <Spinner />}
                  {t.account.deleteBackup}
                </Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => setAsking(null)}>
                  {t.cancel}
                </Button>
              </div>
            </div>
          ) : (
            <div className="-ml-2 flex flex-wrap gap-x-2">
              <TextButton
                onClick={() => {
                  setMessage(null)
                  setAsking('signOut')
                }}
              >
                {t.account.signOut}
              </TextButton>
              <TextButton
                tone="danger"
                onClick={() => {
                  setMessage(null)
                  setAsking('delete')
                }}
              >
                {t.account.deleteBackup}
              </TextButton>
              <PolicyLinks />
            </div>
          )}
        </>
      )}
    </section>
  )
}
