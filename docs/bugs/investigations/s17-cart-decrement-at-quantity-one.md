# S-17: Cart "-" at quantity 1 sends quantity 0

Source: `docs/bug-suspects-merged.md` (S-17, Medium). Branch `fix/s17`, base `main` @ `479c1a0`.

## Problem

On the cart page, the "-" button next to an item at quantity 1 looks disabled (it has
`disabled:` Tailwind styles) but is clickable. Clicking it sends `PUT /cart/:id {"quantity":0}`,
which the API rejects with `400` (`Number must be greater than or equal to 1`). The user gets no
feedback and the quantity stays at 1.

Reproduced on `fix/s17` (web on :5227, API mocked with the same min-1 rule) and against the real API
route via Fastify `inject`: `PUT quantity 0 -> 400`, cart stays `[1]`.

## Root cause

`CartItem` computed the next quantity as `item.quantity - 1` with no lower bound, and never set the
button's `disabled` attribute, so the `disabled:` styles never applied. The component ignored the
cart's minimum quantity (`updateCartItemSchema`: `quantity >= 1`). The API is correct; the client
built a request that can never succeed.

## What the code did before

```tsx
<button onClick={() => onUpdateQuantity(item.quantity - 1)} className="... disabled:opacity-30 disabled:cursor-not-allowed ...">-</button>
```

The button was always enabled, and every click produced `quantity - 1`, including `0`.

## Solution

- Add `MIN_CART_ITEM_QUANTITY = 1` and derive `canDecrease = item.quantity > MIN_CART_ITEM_QUANTITY`.
- Set `disabled={!canDecrease}` on "-" so the browser blocks the click and the existing `disabled:`
  styles and accessibility state apply.
- `handleDecrease` also returns early when `!canDecrease`. This guards against non-click calls and
  stale renders, so the component never emits an invalid quantity.
- "+" and "Remove" are unchanged. Removing a line is still done with "Remove".

## Risks

- The minimum `1` is defined in the web component and also in the shared zod schema. I did not
  import it from `@acme/shared`: the web app imports only types from that package today, and a
  runtime import would pull zod into the web bundle. If the API minimum changes, update both places.
- There is still no error feedback for other failed cart updates. That is S-18 and out of scope here.
- Low regression risk: the change is limited to one component. The "+" and "Remove" paths have
  passing guard tests.

## Why this is not a symptom patch

The wrong value (`0`) was created in `CartItem`, the only place that computes a decremented quantity.
The fix gives that control a lower bound there, so an invalid request is never built. It does not
hide the API's 400, change the API to accept `0`, or turn `0` into a delete somewhere downstream.

## Tests

- `apps/web/e2e/cart-quantity-decrement.spec.ts` (Playwright, API mocked at the network boundary,
  and fails on any page or console error). Before the fix, the 3 regression tests fail for the
  bug's reason. The 2 guard tests (increment, remove) pass. After the fix, all pass. With the fix
  temporarily reverted, the same 3 fail again.
- Corner cases (appended to the same file, original tests untouched): with two lines, only the line at
  quantity 1 is disabled; stepping down from 3 stops at 1; "-" is enabled again after "+"; a
  double-click at 2 never sends a quantity below 1. 9/9 pass, and 27/27 pass with `--repeat-each=3`.
- Run: `cd apps/web; pnpm exec playwright install chromium` (once), then
  `$env:WEB_PORT="5227"; pnpm test:e2e`. No API server is needed.
- Full validation: the API suite (`cd apps/api; pnpm exec tsx --test --test-concurrency=1 test/*.test.ts`)
  passes 18/18. One earlier run hit a pre-existing flake: the S-02 CORS test starts the real API on
  the shared port 3001 and fails with `EADDRINUSE` if something holds that port. That is unrelated
  to this change. `pnpm --filter @acme/web build` passes. Web typecheck shows only the known baseline
  `TS4023` in `routeTree.gen.ts`, which also appears with the fix reverted.
- Unit level: the web app has no unit-test runner (no vitest, jsdom, or testing-library). A unit
  test of `CartItem` would need `vitest`, `@testing-library/react`, `jsdom`, and a TanStack Router
  wrapper (`CartItem` renders `<Link>`). The browser spec covers the user-visible seam.

## Files changed

| File | Change | Why |
| --- | --- | --- |
| `apps/web/src/components/CartItem.tsx` | Adds the min-quantity constant, `canDecrease`, `disabled` on "-", and a guarded `handleDecrease` | This is where the out-of-range quantity was built. The control now respects the cart minimum. |
| `apps/web/package.json`, `pnpm-lock.yaml` | Adds `@playwright/test@1.66.0` and a `test:e2e` script (red-test commit) | The web app had no test runner, and this bug is only visible in the browser. |
| `apps/web/playwright.config.ts` | Playwright config with a `WEB_PORT` override (red-test commit) | Runs the spec on a separate dev-server port per worktree. |
| `apps/web/e2e/cart-quantity-decrement.spec.ts` | Regression and guard tests (red-test commit) | Proves the bug and the fix at the user-visible seam. |
| `.gitignore` | Ignores `test-results/` and `playwright-report/` (red-test commit) | Keeps Playwright output out of git. |
