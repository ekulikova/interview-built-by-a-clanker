# S-11 Investigation: hard-coded JWT secret, 32-bit password hash, JWTs without expiry

- Suspect: S-11 (Medium) from `docs/bug-suspects-merged.md`, area Accounts
- Branch: `fix/s11` (based on `479c1a0`, `main`)
- Red tests: `apps/api/test/auth-token-and-password-security.test.ts` + `apps/api/test/helpers/listen-port-override.mjs` (commit `0175aa2`)
- Fix: commit `691c082`. Corner cases: commit `7afdd13`, appended to the same test file. Review fixes: commit `5e514b7`.
- Review: `docs/reviews/s11.md` in the main checkout. Verdict "ready". 2 nits fixed (unknown-user hash precomputed at startup, `JWT_SECRET` documented in the README) and 3 informational items dismissed.

## Problem

Reproduced against the real entrypoint (`src/index.ts`) on port 3121:

1. Tokens from `/auth/register` and `/auth/login` carried only `id, email, iat`. They had no `exp`, so they were valid forever.
2. An account registered with password `AaAaAa` accepted the login password `BBBBBB` (HTTP 200). This is a 32-bit hash collision.
3. A token signed with the secret literal committed in `src/index.ts` was accepted by `/auth/me` (HTTP 200). Anyone who reads the repo could impersonate any user.

## Root cause

The API registered `@fastify/jwt` with a string literal, and both token issuers (`/auth/register` and `/auth/login`) signed without `expiresIn`, while the `authenticate` middleware verified without requiring `exp`. Passwords were stored as `simpleHash()`, an unsalted 31-based fold into one signed 32-bit integer compared with `!==`, so many different passwords map to the same stored value.

## What the code did before the change

- `index.ts`: `app.register(jwt, { secret: "<literal>" })`. No environment lookup existed, and production and development behaved the same way.
- `routes/auth.ts` register: `passwordHash: simpleHash(password)` followed by `app.jwt.sign({ id, email })`.
- `routes/auth.ts` login: `user.passwordHash !== simpleHash(password)` returned 401, otherwise `app.jwt.sign({ id, email })`.
- `middleware/auth.ts`: `request.jwtVerify()` with default options. Any validly signed token was accepted, with or without an expiry.

## Solution

- **Secret** (`src/config.ts` and `index.ts`): `resolveJwtSecret()` reads `JWT_SECRET`, which must be at least 32 characters. When it is unset and `NODE_ENV=production`, the API logs `Configuration error: JWT_SECRET must be set ...` and exits 1. When it is unset in other environments, the API generates a random 32-byte secret per process and logs a warning. The secret value is never logged.
- **Password hashing** (`src/auth/password.ts`): the API now uses salted scrypt from `node:crypto` (N=16384, r=8, p=1, 16-byte salt, 64-byte key). The stored format is `scrypt$N$r$p$salt$key`. Verification uses `timingSafeEqual` and returns `false` for malformed hashes. Login for an unknown email still runs a scrypt check against a placeholder hash, which is computed once when the routes register. Response time therefore does not reveal whether an account exists, including on the first attempt.
- **Expiry** (`src/auth/token.ts`, `routes/auth.ts`, and `middleware/auth.ts`): one shared policy. `signAccessToken()` issues tokens with `expiresIn` = 1h. `authenticate` verifies with `requiredClaims: ["exp", "iat"]` and `maxAge` = 1h, so tokens without `exp` and tokens older than the TTL are rejected.
- Register re-checks for a duplicate email after the async hash. Hashing yields to the event loop, so this re-check stops two concurrent registrations from creating the same email twice.

## Risks

- **Restarts end sessions in development.** Without `JWT_SECRET`, each restart (including `tsx watch` reloads) invalidates existing tokens. Users live in memory and are lost on restart anyway, so nothing more is lost. The web client already clears the token on a 401 from `/auth/me` (`apps/web/src/lib/auth.tsx:41`), so the user is shown as logged out. Set `JWT_SECRET` to keep tokens across restarts.
- **`pnpm start` without `NODE_ENV=production`** uses the random development secret instead of failing. This is still secure (the secret is random, not public). Deployments should set both variables.
- **1h sessions.** After one hour, protected calls return 401 and the user has to log in again. There is no refresh-token flow, which is out of scope for this fix.
- **Latency.** scrypt adds about 50-100 ms to register and login. That cost is intentional.
- **Seeded accounts.** The code seeds no users (`db.ts` seeds personas only). The documented dev account `tester01@example.com` / `secret123` is created through registration, and that flow still works end to end (live check below). In-memory users never held old `hashed_*` values across a restart, so no migration is needed.
- Out of scope and unchanged: the S-02 CORS test is flaky under parallel test files because it uses the fixed port 3001 (see Validation). S-05 (username in the login response) came from `main` in merge `87586b8`.

## Why this is not a symptom patch

Each wrong value is fixed where it is created. Token lifetime is set where tokens are signed and enforced where they are verified, and those two places share one policy module. Password equality is replaced with a collision-resistant, salted KDF. The secret no longer exists in source code. The fix does not block the specific colliding password or the leaked literal. Any colliding pair and any guessed or committed secret now fail for the same structural reason.

## Files changed

| File | Change | Why |
|---|---|---|
| `apps/api/src/config.ts` | New `resolveJwtSecret()` and `ConfigError` | Moves the signing secret out of source code into configuration. Fails closed in production and uses a random per-process secret elsewhere. |
| `apps/api/src/index.ts` | Registers JWT with the resolved secret and exits 1 with a clear message on `ConfigError` | The entrypoint is where the secret was hard-coded. |
| `apps/api/src/auth/password.ts` | New salted scrypt `hashPassword` / `verifyPassword` | Replaces the 32-bit `simpleHash`, which produced collisions and had no salt. |
| `apps/api/src/auth/token.ts` | New access-token policy: 1h TTL, `signAccessToken`, verify options | One source of truth for how tokens are issued and accepted. |
| `apps/api/src/routes/auth.ts` | Uses `hashPassword`/`verifyPassword` and `signAccessToken`; adds a placeholder verify for unknown emails and a duplicate-email re-check after hashing | The routes are where passwords are stored and compared and where tokens are issued. |
| `apps/api/src/middleware/auth.ts` | `jwtVerify(ACCESS_TOKEN_VERIFY_OPTIONS)` | Rejects tokens without `exp`/`iat` or older than the TTL. |
| `README.md` | New "API auth configuration" section | Deployers must know that `JWT_SECRET` is required in production and that tokens expire after 1h. |
| `apps/api/test/auth-token-and-password-security.test.ts` | Regression tests (`0175aa2`) plus appended corner cases | Covers the three weaknesses at the HTTP seam and through the real entrypoint. |
| `apps/api/test/helpers/listen-port-override.mjs` | Test-only preload that redirects the entrypoint's fixed port to a free port | Lets tests start the real `src/index.ts` without touching the developer's port 3001. |

## Validation

- Red at `0175aa2`: all 5 tests failed for the bug's reason (200 for the collision password, no `exp`, a no-`exp` token accepted, a forged token accepted, production started without `JWT_SECRET`). All 5 pass after the fix.
- `git diff --name-only 0175aa2` at fix time listed only `apps/api/src/index.ts`, `apps/api/src/middleware/auth.ts`, and `apps/api/src/routes/auth.ts`, plus the new untracked `src/auth/*` and `src/config.ts`. No test file changed.
- Full API suite: `node --import tsx --test --test-concurrency=1 test/*.test.ts` in `apps/api`. Default parallel runs intermittently fail 2-4 S-02 CORS tests with `Port 3001 must be free`. The same failure reproduces on the baseline with the fix stashed (16/18), so it predates this change.
- Corner cases (`7afdd13`, 10 tests, 0 lines removed) all pass. They cover: an expired token, a token without `iat`, a token issued 48h ago (past the 1h `maxAge`) with a far-future `exp`, fresh tokens being accepted, exact password matching (case, whitespace, prefix, empty, non-ASCII), two accounts sharing a password, identical 401s for an unknown email and a wrong password, concurrent duplicate registration, a configured production `JWT_SECRET`, a too-short secret refusing to start without being printed, and per-process development secrets. The serial full suite passed 33/33 at `7afdd13`.
- After the review fixes (`5e514b7`): 27/27 excluding the S-02 file, which could not run because port 3001 is held by the user's bug-002 API process.
- `pnpm exec tsc --noEmit` (apps/api): clean.
- After merging `main` (`c98395d`) into `fix/s11` (merge `87586b8`): the only conflict was the login response in `routes/auth.ts`, resolved by keeping S-05's `username` together with S-11's `signAccessToken`. Result: 39/39 serial, including S-05's `login-returns-username` and S-06's `persona-price-filter` tests, excluding the S-02 file because port 3001 is occupied. `tsc` is clean.
- Live check on port 3121 (`NODE_ENV=development`, no `JWT_SECRET`): register `tester01` returned 201 with `exp - iat = 3600`. Login returned 200, `/auth/me` returned 200, and `POST /cart` returned 200. Login with the collision password `BBBBBB` returned 401. Wrong password and unknown email each returned 401. A token forged with the old literal secret returned 401.
