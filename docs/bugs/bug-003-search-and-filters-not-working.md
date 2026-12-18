# BUG-003: Storefront search and filters do not update the results

## Steps to reproduce
1. Open the storefront browse page (`/`) with no search params; all personas are listed.
2. Type `security` in the search box "Search personas by name, capability, or description..."
   and wait about 300 ms.
3. Click the **Engineering** Specialty chip, a Tier chip, or choose a "Sort By" option.
4. Clear the search / filters again.

## Expected behavior
Each change updates the URL (`?q=`, `?specialty=`, `?tier=`, `?sort=`), sends
`GET /personas` with the matching query string, and the grid shows only the matching
personas in the chosen order. Clearing returns the full list.

## Actual behavior
The URL updates, but the grid keeps showing the results from the first load
(the unfiltered catalog); search and filters appear to do nothing.

## Verification status
User-reported; not independently reproduced in the browser (user asked to skip repro).
Matches lead S-14 in `docs/bug-suspects-merged.md` (browse query key ignores filters).

## Screenshots
None supplied.
