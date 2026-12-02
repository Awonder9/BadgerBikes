#!/usr/bin/env node
// Prints a new AUTH_SECRET for accounts and the ride backup (worker/auth.ts): it signs sessions and names every account.
//
//   npm run auth-secret
//
// Production: `npx wrangler secret put AUTH_SECRET` (paste the value). Local development: copy the line into .dev.vars
// (a different value from production's is fine there). Set it ONCE per deployment: accounts are filed under it, so
// changing it later makes every backup unreachable and signs every device out. Keep it secret.
const bytes = crypto.getRandomValues(new Uint8Array(32))
console.log(`AUTH_SECRET=${Buffer.from(bytes).toString('base64url')}`)
