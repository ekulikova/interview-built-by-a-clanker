# Functional Map: Agentic Personas Storefront

A React storefront where visitors browse 15 seeded AI "Agentic Personas," and signed-in users add them to a cart, favorite them, and place a mock order. Data is in-memory only; there is no payment or persistence.

## How to run

Source: `README.md` ("Getting Started") and `package.json` (`packageManager` pnpm 9.15.0).

1. `pnpm install`
2. `pnpm build` (the shared package is consumed from `dist`, see `packages/shared/package.json` `exports`)
3. `pnpm dev` (runs `turbo dev`; `apps/api/package.json` `dev` = `tsx watch src/index.ts`, `apps/web/package.json` `dev` = `vite`)
4. Open http://localhost:5173 (web, `apps/web/vite.config.ts:15`). API is http://localhost:3001 (`apps/api/src/index.ts:28-29`).

Gaps: the README gives no Node version and no test command. No test or Playwright config exists in the repo. Inferred: the auth scenarios below need `ENFORCE_AUTH=true` in the API environment. This is read in `apps/api/src/middleware/auth.ts:3` and is not set by any script or documented in the README.

## Main features

- **Browse** (`/`, `apps/web/src/routes/index.tsx`): search box, Specialty and Tier chip buttons, "Sort By" select, "Clear filters" when empty.
- **Persona detail** (`/personas/$personaId`): tier, rating, price, capabilities. Signed-in users get "Add to Cart" and a heart toggle.
- **Accounts**: "Sign up" (`/register`), "Sign in" (`/login`), "Sign out" in the nav. The JWT is stored in `localStorage` key `auth_token` (`apps/web/src/lib/auth.tsx:50`).
- **Cart** (`/cart`): +/- quantity, "Remove", Order Summary, "Proceed to Checkout".
- **Checkout** (`/checkout`): "Full Name" and "Email" fields, "Place Order", "Order Confirmed!" screen.
- **Favorites** (`/favorites`): saved personas with a remove button.
- **API** (`apps/api/src/index.ts`): `/health`, `/personas`, `/personas/:id`, `/auth/register|login|me`, `/cart` (GET/POST/PUT/DELETE), `/favorites`, `/checkout`.

## User scenarios

Each scenario lists its starting state, the steps, and the expected result. "Expected" follows the code's intent. Items marked **(lead)** are noted in `docs/functinal-investigation-risky-spots.md`.

### S1: Browse and search anonymously
- **Start:** both servers running; not signed in; open http://localhost:5173/.
- **Steps:**
  1. Type `security` in the search box "Search personas by name, capability, or description...". Wait about 300 ms.
  2. Check the URL and grid.
  3. Click the "Engineering" specialty chip, then choose "Price: High to Low" in "Sort By".
  4. Type `zzz` in the search box.
  5. Click "Clear filters".
- **Expected:**
  - Step 2: URL has `?q=security`; grid shows only "Zero-Day Zara" (`apps/api/src/db.ts` search matches tagline).
  - Step 3: URL gains `specialty` and `sort`; grid narrows to Engineering personas and re-sorts. **(lead: filter results may not refetch, see the browse query-key lead.)**
  - Step 4: "No personas found matching your criteria." appears.
  - Step 5: all 15 personas return and URL search params clear.
  - Price on each card should read `$49.99/mo` for "Refactor Rex". **(lead: the card renders `$4999.00/mo`.)**

### S2: Sign up, add to cart, and check out
- **Start:** no account; API started with `ENFORCE_AUTH=true` (inferred setup); in-memory data is fresh.
- **Steps:**
  1. Open http://localhost:5173/register. Enter Username `tester01`, Email `tester01@example.com`, Password `secret123`. Click "Create Account".
  2. Click the "Refactor Rex" card (`/personas/p-001`). Click "Add to Cart".
  3. Click the cart icon (`/cart`).
  4. Click "Proceed to Checkout".
  5. Enter Full Name `Jane Doe` and Email `jane@example.com`. Click "Place Order".
  6. Click "Continue Shopping".
- **Expected:**
  - Step 1: redirect to `/`; nav shows `tester01` and "Sign out".
  - Step 2: nav cart badge shows 1. **(lead: badge may not update.)**
  - Step 3: "Your Cart" lists "Refactor Rex", Total `$49.99`.
  - Step 5: "Order Confirmed!", "Order ID: order-N", "Total: $49.99".
  - Step 6: cart still lists the item. **(lead: checkout does not clear the cart.)**

### S3: Save and remove a favorite
- **Start:** signed in as `tester01` (from S2, or re-register).
- **Steps:**
  1. Open http://localhost:5173/personas/p-002 ("Zero-Day Zara").
  2. Click the heart button (no visible label). Repeat once.
  3. Open http://localhost:5173/favorites.
  4. Click the red heart button titled "Remove from favorites" on the Zara card.
- **Expected:**
  - Step 2: first click saves the favorite (heart fills red); second click removes it. **(lead: toggle logic is inverted.)**
  - Step 3: "Your Favorites" shows "Zero-Day Zara".
  - Step 4: the card disappears and the empty-state text "You haven't favorited any personas yet." appears when nothing is left. **(lead: DELETE is blocked by CORS.)**

### S4: Sign in, check the nav, and sign out
- **Start:** account `tester01` exists (re-register if the API restarted).
- **Steps:**
  1. Open http://localhost:5173/login. Enter Email `tester01@example.com` and Password `secret123`. Click "Sign In".
  2. Read the nav. Click "Sign out".
  3. Reload the page.
- **Expected:**
  - Step 1: redirect to `/`; nav shows the username. **(lead: login response omits `username`, so the name is blank.)**
  - Step 2: nav shows "Sign in" and "Sign up"; cart and Favorites links disappear.
  - Step 3: stays signed out. **(lead: the token is not cleared on logout, so the session may be restored.)**
- **Negative check:** submit a wrong password on `/login`. Expected: "Invalid email or password" in red text below the form (`apps/api/src/routes/auth.ts`, 401).
