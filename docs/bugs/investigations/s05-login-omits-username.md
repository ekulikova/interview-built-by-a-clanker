# S-05 Investigation: login response omits `username`, so the navbar name is blank

- Suspect: S-05 (Medium) from `docs/bug-suspects-merged.md`, scenario S4 step 1
- Branch: `fix/s05` (based on `479c1a0`, `main`)
- Red test: `apps/api/test/login-returns-username.test.ts` (commit `46a091c`)
- Fix: uncommitted, waiting for approval

## Problem

`POST /auth/login` returns `{ token, user: { id, email } }`. `POST /auth/register` and `GET /auth/me` both return `user: { id, username, email }`. The web app stores `response.user` directly (`apps/web/src/lib/auth.tsx`, `login()`), and the navbar renders `user.username` (`apps/web/src/routes/__root.tsx`). So right after sign-in, the name is blank. It fills in only if the follow-up `/auth/me` request succeeds. If the token does not change (signing in again within the same second gives an identical JWT) or `/auth/me` fails with a non-401 error, the name stays blank.

Live repro (isolated auth-only server on port 3115):

```
REGISTER: {"token":"…","user":{"id":"user-1","username":"navname","email":"nav@example.com"}}
LOGIN:    {"token":"…","user":{"id":"user-1","email":"nav@example.com"}}
ME:       {"id":"user-1","username":"navname","email":"nav@example.com"}
```

## Root cause

The login handler in `apps/api/src/routes/auth.ts` builds its reply as an untyped object literal that leaves out `user.username`. Register annotates its reply as `AuthResponse`, but login does not, so the compiler never compared login's reply with the shared `User` contract that requires `username`.

## What the code did before the change

1. Validate the body with `loginSchema`. Look up the user by email and compare the password hash. Return 401 on a mismatch.
2. Sign a JWT with `{ id, email }`.
3. Return `{ token, user: { id: user.id, email: user.email } }`. The object had no type annotation, and `username` was missing.

## Solution

Annotate the login reply as `AuthResponse`, the same as register, and add `username: user.username`. Login, register, and `/auth/me` now return the same `User` shape. The type annotation makes the compiler reject any future change that drops a required field.

## Risks

- The response gains one field. Clients that ignore unknown fields are not affected. The web client already expects `username` (`AuthResponse` type).
- No security impact. `username` is already returned by register and `/auth/me` to the same authenticated user. `passwordHash` is still not exposed.
- The JWT payload is unchanged (`{ id, email }`), so existing tokens stay valid.

## Why this is not a symptom patch

The blank name comes from the API response itself, where `username` never leaves the server. The fix restores the field where the response is built and ties that response to the shared contract type. It does not add a fallback in the navbar or depend on the extra `/auth/me` round trip to hide the gap. Every consumer of `/auth/login` now gets a complete `User`.

## Files changed

| File | Change | Why |
|---|---|---|
| `apps/api/src/routes/auth.ts` | Login reply typed as `AuthResponse` and now includes `user.username` | Login is where the incomplete user object is created. The type annotation lets the compiler enforce the shared contract. |
| `docs/bugs/investigations/s05-login-omits-username.md` | This document | Records the root cause, the fix, and the risks for the reviewer. |

## Validation

- Red test failed before the fix: `actual: undefined, expected: 'navbar-shopper'` on `body.user.username`. It passes after the fix.
- `git diff --name-only 46a091c` lists only `apps/api/src/routes/auth.ts` (plus this doc). No test file changed.
- `pnpm --filter @acme/api typecheck`: clean.
- Full API suite (`node --import ./apps/api/node_modules/tsx/dist/loader.mjs --test "apps/api/test/*.test.ts"`): 19/19 pass, 0 fail. The first run had 4 environmental `EADDRINUSE` failures in `cart-and-favorites-removal-cors.test.ts` because another process held port 3001. The re-run after the port was freed passed.
