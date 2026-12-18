# BUG-002 investigation: cart icon count does not update after adding a persona

Branch: `fix/bug-002` (base `main` @ dbd384d). Commits: red test `ff0b323`, fix `51b57ad`,
corner cases `0b5693b`, then review follow-up (doc only).

## Problem
A signed-in user clicks **Add to Cart** on a persona page. `POST /cart` returns 200 and the item
is in the cart, but the header cart icon shows no count. It stays empty even after navigating to
`/cart`, and shows `1` only after a full page reload (reproduced in the browser).

## Root cause
The header (`__root.tsx`) cached `GET /cart` under its own query key `["cart-count"]`, while every
cart mutation (add, update quantity, remove, checkout) invalidates `["cart"]`, a key that does not
match `["cart-count"]`. That header cache entry was never invalidated, and with `staleTime: 60s` and
`refetchOnWindowFocus: false` it kept showing the count from the initial load until a full reload
rebuilt the cache.

## What the code did before the change
```ts
// apps/web/src/routes/__root.tsx
const { data: cart } = useQuery({
  queryKey: ["cart-count"],          // separate cache entry for the same resource
  queryFn: () => api.get<Cart>("/cart"),
  enabled: !!user,
});
```
```ts
// apps/web/src/routes/personas/$personaId.tsx (likewise cart.tsx, checkout.tsx)
onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cart"] }),
```
TanStack Query matches invalidations by key prefix (array elements), so `["cart"]` does not
match `["cart-count"]`.

## Solution proposal
Make the header read the same cache entry as the cart and checkout pages: `queryKey: ["cart"]`
(same `queryFn`, same endpoint). The add/update/remove/checkout mutations already invalidate
`["cart"]`, so the header count is refetched after each of them with no extra wiring.

## Risks
- The header and the cart/checkout pages now share one cache entry. Their query functions are
  identical (`api.get<Cart>("/cart")`, no `select`), so the data shape does not change.
- The header refetches after cart mutations, adding one extra `GET /cart` per mutation only
  when the cart page isn't already refetching it (shared queries are deduplicated).
- Pre-existing, not changed by this fix: the query cache is not scoped per user or cleared on
  logout/login, so another account signing in within the stale window could briefly see the
  previous user's count. This was equally true for `["cart-count"]`; tracked as a separate issue.

## Why this is not a symptom patch
A symptom patch would add `invalidateQueries({ queryKey: ["cart-count"] })` to the add-to-cart
mutation, leaving update, remove, and checkout still stale, and leaving a second cache entry
that every future cart mutation would have to remember. The defect is two cache entries for one
server resource. Collapsing them into one makes every existing and future `["cart"]` invalidation
keep the header correct.

## Files changed
| File | Change | Why needed |
|---|---|---|
| `apps/web/src/routes/__root.tsx` | Header cart query key `["cart-count"]` → `["cart"]`, with a short comment. | Puts the header on the cache entry that all cart mutations invalidate, so the count updates without a refresh. |
| `apps/web/test/cart-icon-count-after-adding-persona.spec.cjs` | Red commit `ff0b323`: Playwright regression (register → open p-001 → Add to Cart → header badge shows `1` without reload). Not modified by the fix. Commit `0b5693b`: four corner cases appended (same persona twice → `2`; quantity up/down on `/cart`; removing the last item hides the badge; checkout hides the badge). The original regression's body and assertions are unchanged. | Pins the reported scenario (failed `""` vs `"1"` before the fix, passes after). The corner cases cover the other mutations that invalidate `["cart"]`. |

## Validation
- Regression `apps/web/test/cart-icon-count-after-adding-persona.spec.cjs`: failed before the fix
  (badge text `""`, expected `"1"`); passes after. With the corner cases, the file passes 5/5.
- API suite (`node --import ./apps/api/node_modules/tsx/dist/loader.mjs --test "apps/api/test/*.test.ts"`): 23/23 pass
  (run with the dev API stopped; two tests bind port 3001).
- `pnpm --filter @acme/api typecheck`: pass. `@acme/web` typecheck fails with the pre-existing
  TS4023 in `routeTree.gen.ts`, identical with and without this change.
- The fix did not touch tests: `git diff --name-only ff0b323 51b57ad` lists only `__root.tsx` and
  this doc, and `git diff ff0b323 51b57ad -- apps/web/test/` is empty. The only later test change is
  the append-only corner-case commit `0b5693b` (`git diff ff0b323 0b5693b -- apps/web/test/` shows
  additions only, no removed lines).
- Running the Playwright test requires the web dev server on :5173 and the API on :3001 (both hardcoded
  in the app: `API_BASE` and the CORS origin).

## How to reproduce the test runs (PowerShell, from the worktree root)
```powershell
pnpm install --frozen-lockfile
pnpm --filter @acme/shared build

# Terminal 1: API on :3001
pnpm --filter @acme/api dev
# Terminal 2: web on :5173
pnpm --filter @acme/web exec vite --port 5173 --strictPort

# Terminal 3: web regression (Playwright fetched on demand, uses installed Microsoft Edge)
$runner = (npm exec --yes --package=@playwright/test@1.58.2 -- where.exe playwright.cmd | Where-Object { $_ -match '^[A-Za-z]:.*\\playwright.cmd$' } | Select-Object -First 1)
$env:NODE_PATH = Split-Path (Split-Path $runner)
& $runner test apps/web/test/cart-icon-count-after-adding-persona.spec.cjs --workers=1 --reporter=line --output=$env:TEMP\pw-bug002

# API suite: stop the API dev server first (tests bind port 3001)
node --import ./apps/api/node_modules/tsx/dist/loader.mjs --test "apps/api/test/*.test.ts"
```
To see the red failure, check out `ff0b323` (test only, before the fix) and run the Playwright command.
