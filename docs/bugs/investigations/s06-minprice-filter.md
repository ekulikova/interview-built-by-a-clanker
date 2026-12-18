# S-06: API `minPrice` filter behaves like a maximum

- **Suspect:** S-06 (`docs/bug-suspects-merged.md`), severity Medium
- **Branch:** `fix/s06` (base `main` @ `479c1a0`)
- **Red-test commit:** `74cd586`

## Problem

`GET /personas?minPrice=N` should return personas priced at or above `N`. Instead it returned personas priced at or below `N`. Live repro on the unmodified code, served at port 3116:

| Request | Returned | Expected |
|---|---|---|
| `?minPrice=50` | p-012 34.99, p-009 39.99, p-006 44.99, p-015 49.99, p-001 49.99 | the 10 personas priced from 54.99 to 99.99 |
| `?maxPrice=50` | the same 5 personas | the same 5 personas (correct) |
| `?minPrice=30&maxPrice=60` | `[]` | the 9 personas priced from 34.99 to 59.99 |

So `minPrice` returned the same results as `maxPrice`, and any real price range returned nothing or the wrong slice.

## Root cause

`db.personas.search` in `apps/api/src/db.ts` filtered the `minPrice` bound with `p.price <= filters.minPrice`, which is the same comparison as `maxPrice`. The route (`routes/personas.ts`) parses `minPrice` correctly, so the wrong result starts at that one comparison, not at parsing or the UI.

## What the code did before the change

```ts
if (filters.minPrice !== undefined) {
  results = results.filter((p) => p.price <= filters.minPrice!); // upper bound
}
if (filters.maxPrice !== undefined) {
  results = results.filter((p) => p.price <= filters.maxPrice!);
}
```

With both bounds set, the result was `price <= min(minPrice, maxPrice)`. Every persona was capped at the lower number.

## Solution

Make `minPrice` an inclusive lower bound: `p.price >= filters.minPrice!`. `maxPrice` stays an inclusive upper bound (`<=`). Together they return the closed range `[minPrice, maxPrice]`.

## Risks

- **Behavior change for API callers:** anything that relied on the inverted behavior will now get different results. The web app only passes `minPrice` through from the URL (`apps/web/src/routes/index.tsx`) and has no price-filter UI (S-07), so no shipped UI depended on the old behavior.
- **Not changed:** the route still treats `minPrice=0` and non-numeric values the way it did before. `0` is falsy, so it is ignored. That is harmless for a lower bound because all prices are positive. Non-numeric values become `NaN`, which matches nothing. Both are outside this fix's scope.

## Why this is not a symptom patch

The wrong value starts at this single comparison operator. The route, the shared schema (`minPrice: z.coerce.number()`) and the web caller all treat `minPrice` as a lower bound. The fix corrects the filter's semantics where they are defined, so every caller gets the right result. It does not special-case inputs or reshape results after filtering.

## Files changed

| File | Change | Why it is needed |
|---|---|---|
| `apps/api/src/db.ts` | `minPrice` filter changed from `p.price <= minPrice` to `p.price >= minPrice` | This was the one place the bound was inverted. It is the origin of the wrong results. |
| `apps/api/test/persona-price-filter.test.ts` (commit `74cd586`) | Regression tests: `minPrice` lower bound, inclusive exact-price boundary, combined min/max range | These failed before the fix and pass after it, which locks in the expected behavior. |
| `apps/api/test/persona-price-filter.test.ts` (commit `22a4b3f`, appended) | Corner cases: `min == max` returns exactly the personas at that price; `min > max` returns empty; `minPrice` at the cheapest price, at the most expensive price, and just above the most expensive price; `minPrice` combined with `tier` and `sort=price-asc` | These cover the boundaries and filter combinations around the fix. The original regression tests were not changed. |

## Validation

Run from `apps/api` in the worktree:

- Red test before the fix: `pnpm exec tsx --test test/persona-price-filter.test.ts` gave **0/3 pass**. Each test failed because personas priced below `minPrice` were returned. For example, `min=40&max=60` returned p-009 (39.99) and p-012 (34.99).
- Red test after the fix: **3/3 pass**.
- Full API suite: `pnpm exec tsx --test test/*.test.ts` gave **21/21 pass** after the fix and **25/25 pass** with the corner cases (7/7 in `persona-price-filter.test.ts`).
- Review (`docs/reviews/s06.md` in the main checkout): approved. The only fix was a working-copy line-ending nit. Two Low findings were dismissed as out of scope (`minPrice=0` is ignored; non-numeric values become `NaN`, which belongs to S-08).
- Typecheck: `pnpm --filter @acme/api typecheck` was clean. It needs `pnpm --filter @acme/shared build` first in a fresh worktree.
- `git diff --name-only 74cd586` lists only `apps/api/src/db.ts`. No test file changed.
- Note: `cart-and-favorites-removal-cors.test.ts` (S-02) starts the real API on the hard-coded port 3001. One full-suite run hit `ECONNRESET`/port contention in that file. The next two runs of that file and the final full suite passed, all with the fix applied. That failure is unrelated to this change.
