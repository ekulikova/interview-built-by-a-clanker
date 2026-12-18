# S-02: Cart and favorite removal blocked (DELETE)

Branch: `fix/s02-delete-cors` (based on `da30088`, the unmerged BUG-001 fix).
Red test commit: `dd9491e`. Test: `apps/api/test/cart-and-favorites-removal-cors.test.ts`.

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

1. Add `"DELETE"` to the CORS `methods` allowlist.
2. Override the `application/json` parser with a thin wrapper. It treats an empty body on a `DELETE` request as "no body" and passes every other request to `app.getDefaultJsonParser("error", "error")`. That is Fastify's own parser with its default prototype/constructor-poisoning protection.

Alternative considered: stop setting `Content-Type` on bodiless requests in `apps/web/src/lib/api.ts`. That fixes the header where it is created. But the committed regression test sends the same headers the real client sends, so it would also require changing the test, which this workflow forbids without approval. Both changes can be made together if wanted.

## Risks

- CORS: DELETE is now allowed only for the single configured origin `http://localhost:5173`, with credentials. The DELETE routes still require JWT auth via the `authenticate` preHandler. Ownership on cart DELETE is tracked separately as S-03 and is not changed here.
- JSON parser: the parser is replaced for the whole app. Non-empty bodies, and empty bodies on POST/PUT, behave exactly as before because they go through the default parser with the same poisoning settings. Only the `DELETE` + empty-body case changes, from 400 to "no body".

## Why this is not a symptom patch

The wrong value is the preflight's `Access-Control-Allow-Methods` header. It comes from the literal `methods` array passed to `@fastify/cors`, and the fix corrects that array. The follow-on 400 comes from the API parser refusing a legitimate bodiless DELETE that the real client sends. The fix narrows that refusal to exactly that case rather than catching errors or retrying in the UI.

## Files changed

| File | Change | Why |
|------|--------|-----|
| `apps/api/src/index.ts` | Added `"DELETE"` to CORS `methods` | The browser preflight must allow DELETE, otherwise the cart and favorite removal requests are blocked before reaching the API |
| `apps/api/src/index.ts` | `application/json` parser wrapper: empty body on DELETE becomes `undefined`, everything else goes to Fastify's default parser | The web client sends `Content-Type: application/json` on bodiless DELETEs. Without this, removal fails with 400 even after the CORS fix |

## Validation

- Red: both new tests failed with `Access-Control-Allow-Methods was "GET, POST, PUT, OPTIONS"`.
- Green: full API suite 7/7 pass (`node --import ./apps/api/node_modules/tsx/dist/loader.mjs --test "apps/api/test/*.test.ts"`). `pnpm --filter @acme/api typecheck` is clean.
- `git diff --name-only dd9491e` shows only `apps/api/src/index.ts`, so no test files changed.
