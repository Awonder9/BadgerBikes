// Coming back from Google's sign-in page (its redirect to ACCOUNT.callbackPath?code=…): at launch (App). Opens "Your
// rides", where the outcome is shown once. A code is used once.
import { parseGoogleCallback } from '../../account/googleCallback'
import { useAccountStore } from '../../account/accountStore'
import { useAppStore } from '../../store/appStore'

const handled = new Set<string>()

/** True when the page is Google's redirect (handled here; the caller puts the address back to the front page). */
export function openGoogleReturn(pathname: string, search: string, origin: string): boolean {
  const cb = parseGoogleCallback(pathname, search)
  if (!cb) return false
  useAppStore.getState().setPanel('rides')
  const once = cb.code ?? cb.error ?? ''
  if (handled.has(once)) return true
  handled.add(once)
  // The rest of signing in loads only now (it isn't part of the app's startup code).
  void import('../../account/google')
    .then(({ finishGoogleSignIn }) => finishGoogleSignIn(cb, origin))
    .then((notice) => useAccountStore.setState({ notice }))
    .catch(() => useAccountStore.setState({ notice: 'failed' })) // the code couldn't load (offline)
  return true
}
