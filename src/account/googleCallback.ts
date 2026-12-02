// Google's redirect back to this site after "Sign in with Google" (ACCOUNT.callbackPath?code&state, or ?error): reading it.
// Tiny on purpose: the app checks every launch for it, while the rest of signing in (src/account/google.ts) loads only
// when needed. Pure: no DOM, no storage.
import { ACCOUNT } from '../config'

export interface GoogleCallback {
  code: string | null
  state: string | null
  error: string | null
}

/** Where Google sends the rider back: this site's callback page (a path, so it can't clash with share-link parameters). */
export const redirectUri = (origin: string): string => `${origin}${ACCOUNT.callbackPath}`

/** The redirect back from Google, or null when this page isn't one. */
export function parseGoogleCallback(pathname: string, search: string): GoogleCallback | null {
  if (pathname !== ACCOUNT.callbackPath) return null
  const q = new URLSearchParams(search)
  return { code: q.get('code'), state: q.get('state'), error: q.get('error') }
}
