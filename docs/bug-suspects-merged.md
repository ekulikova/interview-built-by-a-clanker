# Merged Bug Suspects and Triage

- **Sources:**
  - `docs/code-review-report.md` (code-review subagent, 2026-12-18). Result: **0 findings**. It reviewed no code changes and only mentions BUG-001 as unverified.
  - `docs/functinal-investigation-risky-spots.md` (functional investigation, HEAD `325f5e5`). Result: **22 leads**, all code-reading only, none run.
- **Reference used for severity:** `docs/functional-map.md` (main flows: browse, persona detail, accounts, cart, checkout, favorites).
- **Related report:** `docs/bugs/bug-001-add-to-cart-not-working.md` (user report, unverified).
- **Hunter agreement:** only one hunter produced suspects. Every item was flagged by 1 hunter (functional investigation). The code-review hunter flagged 0 items, so there is no cross-hunter agreement to report.
- **Duplicates:** none among the 22 suspects. Several leads share a functional-map scenario (noted below), but each has a distinct root cause.

## Severity rules applied

- **High:** breaks a main flow, loses or exposes data, or crashes.
- **Medium:** wrong behavior with a workaround.
- **Low:** cosmetic, copy, or a feature gap outside the main flows.
- **Bump:** a wrong behavior in a main flow in `functional-map.md` moves up one level (Low to Medium, Medium to High). Copy-only issues are not bumped.

These severities are proposals. Nothing was run, so each needs reproduction before it is confirmed.

## Triage table

| ID | Source (line in source) | Area | Summary | Hunters | Base sev. | Bump (main flow) | Proposed sev. | Scenario |
|---|---|---|---|---|---|---|---|---|
| S-01 | Risky #1 | Auth/API | Auth routes destructure `request.user`, which is undefined unless `ENFORCE_AUTH=true` | 1 | High | Setup-dependent | **High** | S2, S3, S4 (setup) |
| S-02 | Risky #2 | Auth/API | CORS `methods` omits DELETE, so cart and favorite removal are blocked | 1 | High | - | **High** | S3 step 4, cart remove |
| S-03 | Risky #3 | API cart | Cart DELETE has no ownership check (PUT has one) | 1 | High | - | **High** (security/data) | Cart |
| S-04 | Risky #4 | API checkout | Checkout stores the order but never clears the cart | 1 | Medium | Up to High | **High** | S2 step 6 |
| S-05 | Risky #5 | API/Web nav | Login response omits `username`, so nav name is blank | 1 | Low | Up to Medium | **Medium** | S4 step 1 |
| S-06 | Risky #6 | API filter | `minPrice` uses `<=`, same as `maxPrice` | 1 | Medium | - (no UI) | **Medium** | Not in main features |
| S-07 | Risky #7 | Web filter | Price filters exist in the route/API but have no UI | 1 | Low | - | **Low** (feature gap) | Not in main features |
| S-08 | Risky #8 | API/shared | Shared `personaFilterSchema` unused; bad enums return empty lists silently | 1 | Low | - | **Low** | S1 (indirect) |
| S-09 | Risky #9 | API favorites | POST `/favorites` has no validation and crashes on missing body | 1 | Medium | - (not UI-reachable) | **Medium** | S3 (API only) |
| S-10 | Risky #10 | API/Web | Orders stored but no route or page to view them | 1 | Medium | - | **Medium** | S2 (no order history) |
| S-11 | Risky #11 | API security | Hard-coded JWT secret, 32-bit string hash for passwords, tokens without expiry | 1 | Medium | - | **Medium** (dev only; must fix before any real use) | Accounts |
| S-12 | Risky #12 | Web favorites | Favorite toggle inverted: unfavorited calls DELETE, favorited calls POST | 1 | Medium | Up to High | **High** | S3 step 2 |
| S-13 | Risky #13 | Web browse/card | Card price multiplied by 100 (`$4999.00/mo`) | 1 | Medium | Up to High | **High** | S1 step 5 |
| S-14 | Risky #14 | Web browse | Query key `["personas"]` ignores filters; grid can be stale up to 60 s | 1 | Medium | Up to High | **High** | S1 steps 3 to 5 |
| S-15 | Risky #15 | Web nav/cart | Cart count key `["cart-count"]` not invalidated by cart mutations | 1 | Medium | Up to High | **High** | S2 step 2 |
| S-16 | Risky #16 | Web auth | Logout does not clear `localStorage["auth_token"]`; reload restores session | 1 | Medium | Up to High | **High** | S4 step 3 |
| S-17 | Risky #17 | Web cart | "-" sends `quantity - 1` even at 1; API rejects (min 1); button not really disabled | 1 | Low | Up to Medium | **Medium** | Cart |
| S-18 | Risky #18 | Web mutations | Cart, Add to Cart, and favorite-removal errors show no feedback | 1 | Medium | Up to High | **High** | S2 step 2, S3 step 4 |
| S-19 | Risky #19 | Web/API auth | Validation errors (`flatten()` object) shown as "[object Object]"; username has no `maxLength` | 1 | Medium | Up to High | **High** | S2 step 1 |
| S-20 | Risky #20 | Web favorites | Favorites query runs for anonymous users (no `enabled: !!user`) | 1 | Low | - | **Low** | Detail page |
| S-21 | Risky #21 | Web checkout | Copy promises a deployment and confirmation email that do not exist | 1 | Medium | Not bumped (copy) | **Low** | S2 step 5 |
| S-22 | Risky #22 | Web labels | "Sign In" vs "Sign in", "per month" vs "/mo", unlabeled heart button | 1 | Low | - | **Low** | S3, S4 |

## Counts

- Total suspects: **22** (0 duplicates merged; 0 from code review).
- Hunter agreement: 22 items flagged by 1 hunter each; 0 items flagged by 2 or more.
- Proposed severity: **High 11** (S-01, 02, 03, 04, 12, 13, 14, 15, 16, 18, 19), **Medium 6** (S-05, 06, 09, 10, 11, 17), **Low 5** (S-07, 08, 20, 21, 22).
- Bumped by main-flow rule: 10 items (S-04, 05, 12, 13, 14, 15, 16, 17, 18, 19). The "Proposed sev." column already includes the bump.

## Unclear / needs verification

- **U-1: Add to Cart failure (BUG-001).** No suspect in either report covers `POST /cart` or the Add to Cart button path directly. Code review says it is unverified. Reproduction was blocked because the login form requires an email and the supplied account is a username. Related suspects: S-01 (auth env), S-18 (no feedback on Add to Cart), S-15 (badge). Severity cannot be set until reproduction works.
- **U-2: S-01 depends on environment.** If the API always runs with `ENFORCE_AUTH=true`, S-01 is not a product bug. It is a documentation gap. Severity stays High until the setup is confirmed.
- **U-3: S-03 severity.** A missing ownership check is a security defect. Severity is High because it affects other users' cart data. Confirm the risk with the team if the app stays a mock.
- **U-4: S-11 scope.** Severity is Medium only if the app stays a dev/mock build with no real users.
- **U-5: S-19 trigger.** The "[object Object]" message appears only on 400 validation responses. Confirm the register and login paths produce these responses in practice.
- **U-6: Dedup of scenario links.** Several suspects map to the same scenario step (S-12 and S-03 for S3; S-14 and S-15 for S1 and S2). They have different root causes and are kept separate.

## Traceability

| Source file | Items |
|---|---|
| `docs/functinal-investigation-risky-spots.md` | Risky #1 to #22 map to S-01 to S-22 (1:1) |
| `docs/code-review-report.md` | No findings. Mention of BUG-001 is captured in U-1. |
| `docs/functional-map.md` | Scenario references (S1 to S4) and main-flow list used for bumps |
| `docs/bugs/bug-001-add-to-cart-not-working.md` | U-1 |
