# BUG-003 investigation: storefront search and filters do not update the results

Branch: `fix/bug-003` (base `main` @ 6339506). Commits: red test `5ebd77d`, then fix, corner cases, review follow-up.

## Problem
On the browse page (`/`), typing in the search box, clicking a Specialty or Tier chip, or changing
"Sort By" updates the URL (`?q=…&specialty=…`), but the persona grid keeps showing the first
(unfiltered) list. No new `GET /personas` request is sent. Reported by the user; repro was skipped
at the user's request and the bug was confirmed by a failing Playwright test instead.

## Root cause
`BrowsePage` built the `/personas` query string from the URL search params but cached the request
under the constant React Query key `["personas"]`. React Query only refetches when the key changes
(or the data is stale), and with `staleTime: 60s` the first unfiltered result was reused for every
filter combination.

## What the code did before the change
```ts
// apps/web/src/routes/index.tsx
const { data: personas = [], isLoading } = useQuery({
  queryKey: ["personas"],                 // never changes with the filters
  queryFn: () => {
    const qs = queryString.toString();    // filters only read inside queryFn
    return api.get<Persona[]>(`/personas${qs ? `?${qs}` : ""}`);
  },
});
```
The API side (`apps/api/src/routes/personas.ts`, `db.personas.search`) filters correctly; the
request with the filters was simply never sent.

## Solution
Put the normalized query string into the key: `queryKey: ["personas", qs]`, and have `queryFn`
use the same `qs`. Each filter combination is now its own cache entry, so a change in the URL
triggers a fetch, and going back to a previously seen combination is served from cache.

Review follow-up (same filter path): `minPrice`/`maxPrice` were parsed and serialized with
truthiness checks, so a bound of `0` (e.g. `/?maxPrice=0`) was silently dropped and the full
catalog requested. A `parsePrice` helper now keeps any finite number (including 0) and the
query string uses `!== undefined` checks.

## Risks
- Each distinct filter combination is a separate cache entry (bounded by default `gcTime`, 5 min).
- Switching to a new combination shows the loading skeleton briefly (key change → `isLoading`);
  same behavior as the first load. No other code reads or invalidates `["personas"]`, so prefix
  invalidation is unaffected.
- `apps/web` `tsc --noEmit` fails with TS4023 in `routeTree.gen.ts` both before and after this
  change (pre-existing, unrelated).

## Why it is not a symptom patch
The fix addresses where the wrong value originates: the cache identity didn't include the inputs of
the request. It does not force refetches, disable caching, or lower `staleTime`; the key now
describes exactly what is fetched, which is the React Query contract.

## Files changed
| File | Change | Why |
|------|--------|-----|
| `apps/web/src/routes/index.tsx` | Query key `["personas"]` → `["personas", qs]`; `queryFn` uses the same `qs`. | Cache must be keyed by the filters so search/filter/sort changes fetch and render the matching personas. |
| `apps/web/src/routes/index.tsx` | `parsePrice` helper; price params serialized with `!== undefined`. | A `0` price bound is a valid filter and was dropped by truthiness checks (review finding 2). |

## Tests
- `apps/web/e2e/search-and-filters-update-results.spec.ts` — regression: search, specialty, tier,
  sort and clearing each update the URL, send the matching `GET /personas`, and render the matching
  cards. Failed before the fix (grid stale, no request), passes after.
  Note: before the red commit, the request check was relaxed from "a *new* request in this step" to
  "this query was sent", because returning to an already-fetched combination may legitimately be
  served from cache.
- Corner cases appended to the same spec: filtered deep link with inclusive price bounds and sort;
  browser Back/Forward; no-match empty state + "Clear filters"; `maxPrice=0` is sent, not dropped.
- Results at branch tip: web e2e 14/14 pass; API `node --test` 50/50 pass. `apps/web` typecheck
  still reports only the pre-existing TS4023 in `routeTree.gen.ts` (same on `main`).

## Review history
Review 1 (needs changes): (1) commit `2a092e9` accidentally reverted the fix in `index.tsx`
(a staged revert left by the corner-case step) — restored; the regression test was re-run against
the reverted code and failed as expected, confirming it detects the bug. (2) zero price bounds
dropped — fixed + corner case. (3) doc did not match branch tip — updated.
