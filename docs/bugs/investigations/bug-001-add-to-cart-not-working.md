# BUG-001 investigation: Add to Cart does not add the selected persona

Branch: `fix/bug-001` (base `main` @ 325f5e5). Red test commit: `832b066`.

## Problem
After signing in, clicking **Add to Cart** on a persona detail page sends
`POST /cart {"personaId":"p-001","quantity":1}` with a valid `Authorization: Bearer` header,
but the API answers **500** `Cannot destructure property 'id' of 'request.user' as it is null.`
Nothing is added, `GET /cart` also returns 500, and the UI shows no feedback.

## Root cause
The shared `authenticate` preHandler (`apps/api/src/middleware/auth.ts`) returned immediately unless
the env var `ENFORCE_AUTH` was `"true"`, so `request.jwtVerify()` never ran and `request.user` stayed `null`.
Every protected handler (cart, favorites, checkout, `/auth/me`) reads the user id from `request.user`, so with
the default environment they all crash with 500 even for a correctly signed-in user.

## What the code did before the change
```ts
const ENFORCE_AUTH = process.env.ENFORCE_AUTH === "true";
export async function authenticate(request, reply) {
  if (!ENFORCE_AUTH) return;          // skips token verification -> request.user stays null
  try { await request.jwtVerify(); }
  catch { reply.status(401).send({ error: "Unauthorized" }); }   // no `return reply`
}
```

## Solution
Always verify the JWT in `authenticate`; on failure respond 401 and `return reply` so the route handler
does not run. The `ENFORCE_AUTH` switch is removed: it had no working "off" mode, because no protected
handler can function without `request.user`.

## Risks
- Requests without a valid token to protected routes now get **401** instead of **500**. Nothing that worked
  before stops working (those requests already failed), but any client that relied on the error code changes.
- Anyone setting `ENFORCE_AUTH` will see no effect; the variable is no longer read. It is not referenced in any
  script, config or docs in the repo.
- Side effect (intended, same root cause): `/auth/me`, `/favorites` and `/checkout` start working for signed-in
  users too, which may surface other, previously hidden bugs on those flows (see `docs/bug-suspects-merged.md`).

## Why this is not a symptom patch
The wrong value (`request.user === null`) originates in the auth preHandler, not in the cart route. The fix
restores the step that populates `request.user` for every protected route, instead of guarding `cart.ts`
against a null user or special-casing Add to Cart.

## Files changed
| File | Change | Why |
|---|---|---|
| `apps/api/src/middleware/auth.ts` | Removed the `ENFORCE_AUTH` early return; always call `request.jwtVerify()`; `return reply` after sending 401. | `request.user` is only set by `jwtVerify()`; skipping it made every protected route crash. Returning the reply stops the handler from running after a 401. |
| `apps/api/test/add-selected-persona-to-cart.test.ts` | Red commit `832b066`: regression test (register, open p-001, `POST /cart`, `GET /cart` via Fastify inject). Commit `c178ccf`: three corner-case tests appended (no Authorization header, malformed Bearer token, token signed with another secret → 401 and cart stays empty). Original regression body/assertions unchanged. | Pins the reported scenario (failed with the 500 before the fix, passes after) and guards that the now-mandatory auth rejects bad credentials with 401 instead of 500. |
| `docs/bugs/investigations/bug-001-add-to-cart-not-working.md` | This document. | Required investigation record. |

## Validation
- Regression test: fail (500) before the fix → pass after.
- Full suite (`node --import ./apps/api/node_modules/tsx/dist/loader.mjs --test "apps/api/test/*.test.ts"`): 4/4 pass
  (1 regression + 3 corner cases).
- `pnpm --filter @acme/api typecheck`: pass. (`@acme/web` typecheck fails with a pre-existing TS4023 in
  `routeTree.gen.ts`; no web file is touched by this fix.)
- At fix time, `git diff --name-only 832b066` listed only `apps/api/src/middleware/auth.ts` (plus this doc):
  the red test was not modified by the fix. The test file changed afterwards only by appending corner cases (`c178ccf`).
- Independent review (`docs/reviews/bug-001.md` in the main checkout): verdict *ready*, one minor doc finding (fixed).
  The reviewer also probed `/auth/me`, cart add/update/remove, favorites and checkout with a valid token (all OK)
  and confirmed 401 for missing/malformed credentials on protected routes.
