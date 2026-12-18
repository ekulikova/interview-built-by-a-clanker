# S-09: POST /favorites has no body validation and crashes on missing body

Status: fixed and committed on branch `fix/s09` (approved). Red tests in `e034fa9`, fix in `4b56c4a`, corner cases in `e94e4d7`.

## Problem

An authenticated `POST /favorites` with no body, or with a JSON `null` body, returns
**500 Internal Server Error** ("Cannot destructure property 'personaId' of 'request.body' as it is undefined/null").
A non-string `personaId` (for example `123` or `{ "id": "p-001" }`) is not rejected. It goes to the
persona lookup and returns 404 "Persona not found" instead of a 400 validation error. Valid requests work (200).
Only API clients can reach this; the web UI always sends `{ personaId }`.

## Root cause

`apps/api/src/routes/favorites.ts` reads the body with a TypeScript cast,
`request.body as { personaId: string }`. A cast does not check anything at runtime, so the route
destructures whatever Fastify parsed (`undefined`, `null`, or any JSON). Destructuring `undefined`/`null`
throws a TypeError, which Fastify turns into a 500. Unlike its sibling `/cart` routes, this route never used a shared zod schema.

## What the code did before

```ts
const { personaId } = request.body as { personaId: string }; // throws if body is undefined/null
if (!personaId) return 400;                                   // only catches falsy values, not wrong types
const persona = db.personas.getById(personaId);              // any JSON value reaches the DB lookup
```

## Solution

Use the same pattern as `POST /cart`. A shared zod schema (`addFavoriteSchema = { personaId: non-empty string }`) is
`safeParse`d against `request.body`. On failure, the route returns 400 before using the body. Only `parsed.data` is
used after that. The error is a **string** (`"personaId is required and must be a non-empty string"`)
and not `parsed.error.flatten()`. The web client shows `body.error` as text (`apps/web/src/lib/api.ts`), and
an object there produces "[object Object]" (tracked separately as S-19).

## Risks

- Clients that sent a non-string `personaId` now get 400, not 404. That input was never valid.
- The 400 message text changed from "personaId is required" to the more precise wording. No client checks the text.
- Extra fields in the body are ignored, as zod strips them by default. This matches `/cart`.
- `@acme/shared` must be rebuilt (`pnpm --filter @acme/shared build`) for the new export, as with any shared change.

## Why this is not a symptom patch

The bug comes from trusting an unchecked type cast at the API boundary. The fix replaces the cast with runtime
validation at that boundary, the one place the body enters the handler, using the project's existing shared-schema
pattern. It covers every bad shape (absent, null, wrong type, empty), not just the reported missing-body crash.

## Validation

- Red: `node --import tsx --test test/add-favorite-body-validation.test.ts` (in `apps/api`): before the fix, failed with `500 !== 400` on a missing body.
- Green: same test passes. Full API suite `node --import tsx --test test/*.test.ts` (in `apps/api`) passes 20/20, including `cart-and-favorites-removal-cors.test.ts` against the real server on port 3001. This was re-run after the port was freed; the first attempt was blocked with EADDRINUSE.
- Typecheck: shared and api clean. Web has one TS4023 error in `routeTree.gen.ts`, and it also happens on base without this change.
- `git diff --name-only e034fa9`: no test files changed.

## Corner cases (committed `e94e4d7`, appended to the same test file)

An empty object, an empty-string, null or array `personaId`, and an array or bare-string body all return 400 with a **string** error.
Unauthenticated requests get 401 before body validation. Extra fields are ignored, and adding the same favorite twice leaves one entry. All pass; no new bugs found.

## Review (direct, findings and dispositions)

- Fixed: the 400 line was too long; wrapped it.
- Fixed: the test file had no trailing newline.
- Dismissed: a whitespace-only `personaId` returns 404, not 400. Ids are opaque, and an unknown id is correctly "not found".
- Dismissed: `@acme/shared` must be rebuilt. `turbo build` builds dependencies first, as it does for every shared schema.
- Dismissed: `Content-Type: application/json` with an empty body never reaches the handler. Fastify's parser rejects it with 400 first.

## Files changed

| File | Change | Why needed |
|---|---|---|
| `packages/shared/src/schemas/favorite.ts` (new) | `addFavoriteSchema` = `{ personaId: z.string().min(1) }` + `AddFavoriteInput` type | Single source of truth for the request shape, like `addToCartSchema` |
| `packages/shared/src/index.ts` | Export `addFavoriteSchema`, `AddFavoriteInput` | Makes the schema importable as `@acme/shared` by the API (and the web if needed) |
| `apps/api/src/routes/favorites.ts` | Replace cast + falsy check with `addFavoriteSchema.safeParse(request.body)`; 400 with a string error on failure; use `parsed.data.personaId` | Removes the crash and rejects wrong types at the boundary |
