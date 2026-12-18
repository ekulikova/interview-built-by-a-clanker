# S-02: Cart and favorite removal blocked (DELETE)

Branch: `fix/s02-delete-cors` (based on `da30088`, the unmerged BUG-001 fix).
Red test commit: `ffb7e74`. Fix: `dbd5325`. Corner cases: `caa5a78`. Review follow-up (client header and this doc): next commit on the branch.
Test: `apps/api/test/cart-and-favorites-removal-cors.test.ts`. Review: `docs/reviews/s02-delete-cors.md` in the main checkout.

## Problem

In the browser, removing a cart item or a favorite does nothing. The console shows:
`Access to fetch at 'http://localhost:3001/cart/cart-2' from origin 'http://localhost:5173' has been blocked by CORS policy: Method DELETE is not allowed by Access-Control-Allow-Methods in preflight response.`
It also shows `DELETE ... net::ERR_FAILED (CORS: MethodDisallowedByPreflightResponse)`. The item or favorite stays in `GET /cart` / `GET /favorites`. Reproduced in Chromium (Playwright) and with curl. The preflight returned `access-control-allow-methods: GET, POST, PUT, OPTIONS`.

## Root cause

The API sets an explicit CORS method allowlist in `apps/api/src/index.ts` that leaves out `DELETE`. The web app's cross-origin, `Authorization`-bearing `DELETE /cart/:itemId` and `DELETE /favorites/:personaId` calls are therefore refused at the preflight and never reach the server. Behind that was a second blocker: the web client sends `Content-Type: application/json` on every request, including bodiless DELETEs, and Fastify's default JSON parser rejects that with `400 FST_ERR_CTP_EMPTY_JSON_BODY`. So removal still failed even after the preflight passed.

## What the code did before the change

- `@fastify/cors` was registered with `methods: ["GET", "POST", "PUT", "OPTIONS"]`. This replaces the plugin's default list, which includes DELETE, even though `cart.ts` and `favorites.ts` register `app.delete` routes.
- The `application/json` content-type parser was Fastify's default. It throws on an empty body. `apps/web/src/lib/api.ts` `request()` always sets `Content-Type: application/json`, and `api.delete()` never sends a body.

## Solution

1. **Root cause (API):** add `"DELETE"` to the CORS `methods` allowlist.
2. **Root cause (client):** `apps/web/src/lib/api.ts` now sets `Content-Type: application/json` only when the request has a body. The web app no longer sends a bodiless DELETE that claims to carry JSON. This fixes the bad header where it is created.
3. **Compatibility policy (API):** the `application/json` parser is wrapped. An empty body on a `DELETE` request is treated as "no body", and every other request goes to `app.getDefaultJsonParser("error", "error")`, Fastify's own parser with its default prototype/constructor-poisoning protection. This exists for clients that still send the header on bodiless DELETEs: already-loaded older web bundles, and other HTTP clients. It is not the primary fix. The independent review found it safe and narrow:
   - body limits still return 413;
   - malformed and poisoning JSON still return 400;
   - `application/json; charset=utf-8` still works;
   - `+json` types still return 415.

   The committed regression test sends the old client's headers, so it now covers this compatibility path. Removing the wrapper would require changing that test's headers.

## Risks

- CORS: DELETE is now allowed only for the single configured origin `http://localhost:5173`, with credentials. The DELETE routes still require JWT auth via the `authenticate` preHandler. Ownership on cart DELETE is tracked separately as S-03 and is not changed here.
- JSON parser: the parser is replaced for the whole app. Non-empty bodies, and empty bodies on POST/PUT, behave exactly as before because they go through the default parser with the same poisoning settings. Only the `DELETE` + empty-body case changes, from 400 to "no body".
- Client header: GET and DELETE requests no longer send `Content-Type`. They are bodiless, so the API never parses a body for them. Every POST/PUT call site passes a body, so they still send `application/json`.

## Why this is not a symptom patch

The wrong value is the preflight's `Access-Control-Allow-Methods` header. It comes from the literal `methods` array passed to `@fastify/cors`, and the fix corrects that array. The follow-on 400 comes from the API parser refusing a legitimate bodiless DELETE that the real client sends. The fix narrows that refusal to exactly that case rather than catching errors or retrying in the UI.

The client change removes the wrong header where it is produced. The parser wrapper is kept only as a narrow compatibility policy for older or third-party callers.

## Files changed

| File | Change | Why |
|------|--------|-----|
| `apps/api/src/index.ts` | Added `"DELETE"` to CORS `methods` | The browser preflight must allow DELETE, otherwise the cart and favorite removal requests are blocked before reaching the API |
| `apps/api/src/index.ts` | `application/json` parser wrapper: empty body on DELETE becomes `undefined`, everything else goes to Fastify's default parser | Compatibility for clients that still send `Content-Type: application/json` on bodiless DELETEs (old bundles, other clients) |
| `apps/web/src/lib/api.ts` | Sets `Content-Type: application/json` only when a body is present | Fixes the bad header where it is created: bodiless DELETEs no longer claim a JSON body |

## Validation

Historical (at fix commit `dbd5325`):
- Red (`ffb7e74`): both new tests failed with `Access-Control-Allow-Methods was "GET, POST, PUT, OPTIONS"`.
- Green: API suite 7/7 pass. `git diff --name-only ffb7e74` (before committing) showed only `apps/api/src/index.ts` and this doc. No test file changed.

Final (branch HEAD): see the bug-fixer report. The suite command is `node --import ./apps/api/node_modules/tsx/dist/loader.mjs --test "apps/api/test/*.test.ts"`.
