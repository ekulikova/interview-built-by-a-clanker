# S-03 — Cart DELETE lacks ownership validation

Source: `docs/bug-suspects-merged.md` (S-03, High, security/data). Branch `fix/s03-cart-ownership` (based on `da30088`, the BUG-001 auth fix).

## Problem
Any signed-in user can delete another user's cart line. Reproduced against an isolated API (port 3031) with two disposable users:
- User A adds `p-001`, which becomes item `cart-2`.
- User B sends `PUT /cart/cart-2`. It correctly returns 404.
- User B sends `DELETE /cart/cart-2`. It returns **200** `{"items":[],"total":0}`.
- User A's cart is now empty.

Expected: the DELETE returns 404 `{"error":"Cart item not found"}` and A's cart is unchanged.

## Root cause
The `DELETE /cart/:itemId` handler checks only that the item exists. It never compares `item.userId` with the authenticated `request.user.id`. It then calls `db.cart.remove(itemId)`, which deletes by global id. Cart ids are sequential (`cart-N`), so they are easy to guess, and any user's item can be removed.

## Before the change
`apps/api/src/routes/cart.ts`, DELETE handler:
```ts
const item = db.cart.getById(request.params.itemId);
if (!item) {
  return reply.status(404).send({ error: "Cart item not found" });
}
db.cart.remove(request.params.itemId);
return enrichCartItems(userId);
```
The PUT handler in the same file already used `if (!item || item.userId !== userId)`.

## Solution
Apply the same ownership rule PUT uses: `if (!item || item.userId !== userId) return 404 "Cart item not found"`. The item is deleted only when it belongs to the caller. The response is the same for another user's item and a missing item, so the endpoint does not reveal that another user's id exists.

## Risks
- Low. This is a one-condition change in a single handler, and the owner's own deletes behave exactly as before.
- The behavior change is intended: a request that used to delete another user's item now gets a 404. The web client only deletes items from the caller's own cart, so legitimate flows are unaffected.
- Not addressed (out of scope): the `db.cart.remove(id)` signature still allows deletion by id alone if a future caller skips the check. S-02 (CORS does not allow DELETE) is a separate bug, fixed by another agent.

## Why this is not a symptom patch
The defect is a missing authorization decision. That decision belongs in the route handler, the only place that knows the authenticated user. The fix adds the missing check at that point and mirrors the existing PUT guard. It does not special-case the test data or hide the response.

## Files changed
| File | Change | Why |
|---|---|---|
| `apps/api/src/routes/cart.ts` | DELETE guard changed from `!item` to `!item \|\| item.userId !== userId`, with a comment | Enforces ownership before `db.cart.remove`, the same as PUT |
| `apps/api/test/remove-cart-item-ownership.test.ts` (red-test commit `38fff7c`) | New regression test | Shows that user B's DELETE of A's item returns 404 and A's cart is unchanged |
| `apps/api/test/remove-cart-item-ownership.test.ts` (corner cases, `a6301d9`) | Three tests appended; the original regression test is unchanged | Covers: owner deletes one line and other lines stay; repeat DELETE returns 404; foreign and nonexistent ids return the same 404 and the caller's own cart is preserved; owner can still delete after the rejected attempt; unauthenticated DELETE returns 401 |

## Commits
- `38fff7c`: red regression test
- `538c2e0`: fix and this document
- `a6301d9`: corner-case tests
- This document update (final)

## Review
Independent reviewer: no actionable findings, verdict "ready". The review is saved in the main checkout at `docs/reviews/s03.md`. No second round was needed.

## Validation
- The red test failed before the fix with DELETE returning 200 and the owner's cart `[]`. It passes after the fix.
- Full API suite (`node --import ./apps/api/node_modules/tsx/dist/loader.mjs --test "apps/api/test/*.test.ts"`): 5/5 pass after the fix and 8/8 with the corner cases. `pnpm --filter @acme/api typecheck` is clean.
- `git diff --name-only 38fff7c` lists only `apps/api/src/routes/cart.ts`, so no test file changed.
