import { test, expect, type Page, type Request } from "@playwright/test";

// S-17: on the cart page, the "-" control for an item at quantity 1 must not
// try to set the quantity to 0 (the API requires quantity >= 1). Seam: the
// browser cart page — what the user can click and which requests leave the page.
//
// The API is mocked at the network boundary. The mock enforces the same rule as
// the real API's `updateCartItemSchema` (integer quantity >= 1 -> otherwise 400).

const API = "http://localhost:3001";

const persona = {
  id: "p-001",
  name: "Refactor Rex",
  tagline: "Cleans up legacy code",
  description: "A refactoring specialist.",
  avatarUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
  specialty: "Engineering",
  capabilities: ["Refactoring"],
  price: 10,
  rating: 5,
  reviewCount: 1,
  tier: "Pro",
};

interface MockCartItem {
  id: string;
  personaId: string;
  persona: typeof persona;
  quantity: number;
}

interface CartApiMock {
  /** Every PUT /cart/:id and DELETE /cart/:id request, in the order sent. */
  mutations: { method: string; path: string; body: unknown }[];
}

async function mockCartApi(page: Page, initialQuantity: number): Promise<CartApiMock> {
  const mock: CartApiMock = { mutations: [] };
  let items: MockCartItem[] = [
    { id: "ci-1", personaId: persona.id, persona, quantity: initialQuantity },
  ];
  const cart = () => ({
    items,
    total: items.reduce((sum, i) => sum + i.persona.price * i.quantity, 0),
  });
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
  };

  await page.addInitScript(() => localStorage.setItem("auth_token", "test-token"));
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname;
    if (method === "OPTIONS") {
      return route.fulfill({ status: 204, headers: cors });
    }
    if (path === "/auth/me") {
      return route.fulfill({
        headers: cors,
        json: { id: "u-1", username: "shopper", email: "shopper@example.com" },
      });
    }
    if (path === "/cart" && method === "GET") {
      return route.fulfill({ headers: cors, json: cart() });
    }
    const itemMatch = /^\/cart\/([^/]+)$/.exec(path);
    if (itemMatch && method === "PUT") {
      const body = request.postDataJSON() as { quantity: unknown };
      mock.mutations.push({ method, path, body });
      const q = body?.quantity;
      if (typeof q !== "number" || !Number.isInteger(q) || q < 1) {
        return route.fulfill({
          status: 400,
          headers: cors,
          json: {
            error: {
              formErrors: [],
              fieldErrors: { quantity: ["Number must be greater than or equal to 1"] },
            },
          },
        });
      }
      items = items.map((i) => (i.id === itemMatch[1] ? { ...i, quantity: q } : i));
      return route.fulfill({ headers: cors, json: cart() });
    }
    if (itemMatch && method === "DELETE") {
      mock.mutations.push({ method, path, body: null });
      items = items.filter((i) => i.id !== itemMatch[1]);
      return route.fulfill({ headers: cors, json: cart() });
    }
    if (path === "/favorites") {
      return route.fulfill({ headers: cors, json: [] });
    }
    return route.fulfill({ status: 404, headers: cors, json: { error: "Not found" } });
  });
  return mock;
}

function failOnPageErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

const isCartPut = (r: Request) => r.method() === "PUT" && r.url().startsWith(`${API}/cart/`);

const decrease = (page: Page) => page.getByRole("button", { name: "-", exact: true });
const increase = (page: Page) => page.getByRole("button", { name: "+", exact: true });
const summaryLine = (page: Page, quantity: number) =>
  page.getByText(`Refactor Rex x${quantity}`, { exact: true });

test.describe("cart quantity '-' control (S-17)", () => {
  let errors: string[];

  test.beforeEach(({ page }) => {
    errors = failOnPageErrors(page);
  });

  test.afterEach(() => {
    expect(errors, "unexpected page/console errors").toEqual([]);
  });

  test("the '-' control is disabled when the item quantity is 1", async ({ page }) => {
    await mockCartApi(page, 1);
    await page.goto("/cart");
    await expect(summaryLine(page, 1)).toBeVisible();

    await expect(decrease(page)).toBeDisabled();
  });

  test("pressing '-' at quantity 1 sends no update and keeps the quantity at 1", async ({
    page,
  }) => {
    const api = await mockCartApi(page, 1);
    await page.goto("/cart");
    await expect(summaryLine(page, 1)).toBeVisible();

    // Force the click so it is attempted even if the control is disabled.
    await decrease(page).click({ force: true });

    // Requests leave the page in order: the next cart update after the "-"
    // press must be the "+" increment, proving "-" sent nothing.
    const nextPut = page.waitForRequest(isCartPut);
    await increase(page).click();
    await nextPut;

    expect(api.mutations[0]).toEqual({
      method: "PUT",
      path: "/cart/ci-1",
      body: { quantity: 2 },
    });
    await expect(summaryLine(page, 2)).toBeVisible();
  });

  test("'-' at quantity 2 is enabled and lowers the quantity to 1", async ({ page }) => {
    const api = await mockCartApi(page, 2);
    await page.goto("/cart");
    await expect(summaryLine(page, 2)).toBeVisible();

    await expect(decrease(page)).toBeEnabled();
    const put = page.waitForRequest(isCartPut);
    await decrease(page).click();
    await put;

    expect(api.mutations).toEqual([
      { method: "PUT", path: "/cart/ci-1", body: { quantity: 1 } },
    ]);
    await expect(summaryLine(page, 1)).toBeVisible();
    await expect(decrease(page)).toBeDisabled();
  });

  test("'+' at quantity 1 still raises the quantity to 2", async ({ page }) => {
    const api = await mockCartApi(page, 1);
    await page.goto("/cart");
    await expect(summaryLine(page, 1)).toBeVisible();

    const put = page.waitForRequest(isCartPut);
    await increase(page).click();
    await put;

    expect(api.mutations).toEqual([
      { method: "PUT", path: "/cart/ci-1", body: { quantity: 2 } },
    ]);
    await expect(summaryLine(page, 2)).toBeVisible();
  });

  test("'Remove' at quantity 1 still removes the item", async ({ page }) => {
    const api = await mockCartApi(page, 1);
    await page.goto("/cart");
    await expect(summaryLine(page, 1)).toBeVisible();

    await page.getByRole("button", { name: "Remove", exact: true }).click();

    await expect(page.getByRole("heading", { name: "Your cart is empty" })).toBeVisible();
    expect(api.mutations).toEqual([{ method: "DELETE", path: "/cart/ci-1", body: null }]);
  });
});
