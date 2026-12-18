# S-04 Investigation: checkout creates an order but never clears the cart

- Suspect: S-04 (High) from `docs/bug-suspects-merged.md`, scenario S2 step 6
- Branch: `fix/s04-checkout-cart` (based on `da30088`, `fix/bug-001`)
- Red test: `apps/api/test/checkout-clears-cart.test.ts` (commit `6a3544c`)
- Fix: commit `bffb3f9`. Corner cases: commit `f786fe8`, appended to the same test file.
- Review: `docs/reviews/s04.md` in the main checkout. Verdict "ready"; one nit (stale doc evidence), fixed here.

## Problem

After a successful order (`POST /checkout` returns 201 and the UI shows "Order Confirmed!"), the purchased items stay in the user's cart. The repro agent confirmed this in the browser: `/cart` still showed "Refactor Rex, Qty 1" and `GET /cart` still returned `cart-1`. A user can then check out the same cart again and get charged twice.

## Root cause

`POST /checkout` (`apps/api/src/routes/checkout.ts`) reads the user's entries from the in-memory `cartItems` store and saves an order, but it never removes those entries, even though `db.cart.clearForUser` exists for this job and is never called. `GET /cart` reads the same store, so the web app's post-checkout refetch (`invalidateQueries(["cart"])` in `apps/web/src/routes/checkout.tsx`) gets the old items back.

## What the code did before the change

1. Validate the body with `checkoutSchema`.
2. Filter `cartItems` by `userId` and return 400 if empty.
3. Build `items` and `total` from the entries, create the `Order`, and call `db.orders.create(order)`.
4. Return 201 with the order. The cart store was left unchanged.

## Solution

After the order is stored, call `db.cart.clearForUser(userId)` before returning 201. The cart is cleared only on the success path. Validation failures (400) and empty-cart responses (400) return before this point, so the cart stays as it was.

## Risks

- `clearForUser` removes all of the user's entries. That includes an entry whose persona no longer exists, which the order skips. Personas are static seed data, so this cannot happen today. Removing such an orphan entry is also the better outcome than leaving it in the cart.
- The handler is synchronous between reading the cart and clearing it (in-memory store, no `await`). No other request can add an item in between, so nothing unpurchased can be lost.
- Other users' carts are untouched because `clearForUser` filters by `userId`.
- Web: no change needed. The checkout page already invalidates `["cart"]`. The navbar badge uses a separate key that is never invalidated (S-15, out of scope), so it may stay stale until it refetches.

## Why this is not a symptom patch

The wrong value (purchased items still in the cart) comes from the API's single source of truth, the `cartItems` store. The fix changes that store at the point where the purchase completes. It does not hide items in the UI or filter them in `GET /cart`. Every client sees an empty cart because the data itself is now correct.

## Files changed

| File | Change | Why |
|---|---|---|
| `apps/api/src/routes/checkout.ts` | Call `db.cart.clearForUser(userId)` right after `db.orders.create(order)` | The checkout handler is where the purchase completes. The cart must be emptied there so `GET /cart` stops returning purchased items. |
| `docs/bugs/investigations/s04-checkout-does-not-clear-cart.md` | This document | Records the root cause, the fix, and the risks for the reviewer. |
| `apps/api/test/checkout-clears-cart.test.ts` | Corner cases appended in `f786fe8`; the original regression test is unchanged | Covers multiple personas with quantity > 1, failed checkout (400) keeping the cart, empty-cart and repeat checkout returning 400, other users' carts being untouched, and adding items again after a purchase. |

## Validation

- Red test failed before the fix: the cart still held `cart-1` after a 201 checkout. It passes after the fix.
- Full API suite (`pnpm exec tsx --test test/*.test.ts` in `apps/api`): 8/8 pass (4 BUG-001 tests and 4 S-04 tests).
- At fix time, `git diff --name-only 6a3544c` listed only `apps/api/src/routes/checkout.ts` and this doc, so no test file changed with the fix. Later diffs also include the corner-case additions to the test file, which only add lines.
- API `tsc --noEmit`: clean. The `@acme/web` typecheck error (TS4023 in the generated `routeTree.gen.ts`) was already present before this change and is unrelated.
- Live check on the isolated server (port 3404): cart had 1 entry, checkout returned 201 (`total 99.98`), and the cart then had 0 entries.
