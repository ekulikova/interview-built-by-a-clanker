const { randomUUID } = require("node:crypto");
const { test, expect } = require("@playwright/test");

test.use({
  browserName: "chromium",
  launchOptions: { channel: "msedge" },
});

test("the header cart count becomes 1 after adding a persona without refreshing", async ({
  page,
}) => {
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });

  // Register through the UI so this test owns a genuinely empty cart.
  await page.goto("http://localhost:5173/register");
  await page.getByLabel("Username").fill("cart-badge-shopper");
  await page.getByLabel("Email").fill(`cart-badge-${randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("cart-badge-password");
  const initialCartResponse = page.waitForResponse(
    (response) =>
      response.url() === "http://localhost:3001/cart" &&
      response.request().method() === "GET",
  );
  await page.getByRole("button", { name: "Create Account", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  const initialCart = await initialCartResponse;
  expect(initialCart.status()).toBe(200);
  expect((await initialCart.json()).items).toEqual([]);

  // Use client-side navigation, keeping the authenticated header mounted.
  await page.getByRole("link", { name: "Refactor Rex" }).click();
  await expect(page).toHaveURL("http://localhost:5173/personas/p-001");
  await expect(page.getByRole("heading", { name: "Refactor Rex", exact: true }))
    .toBeVisible();

  // The icon-only link has no accessible name; scope the reported href to the nav.
  const cartLink = page.getByRole("navigation").locator('a[href="/cart"]');
  await expect(cartLink).toBeVisible();
  await expect(cartLink).toHaveText("");

  const addedResponse = page.waitForResponse(
    (response) =>
      response.url() === "http://localhost:3001/cart" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Add to Cart", exact: true }).click();
  const added = await addedResponse;
  expect(added.status()).toBe(200);
  expect((await added.json()).items).toEqual([
    expect.objectContaining({ personaId: "p-001", quantity: 1 }),
  ]);
  await expect(page.getByRole("button", { name: "Add to Cart", exact: true }))
    .toBeEnabled();
  expect(browserErrors, "no browser errors before checking the badge").toEqual([]);

  // No reload, navigation, focus change, or manual cache refresh after the add.
  await expect(cartLink, "a successful add must update the header count without a refresh")
    .toHaveText("1");
  expect(browserErrors, "no browser errors during the badge update").toEqual([]);
});

async function registerAndAddPersona(page) {
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });

  await page.goto("http://localhost:5173/register");
  await page.getByLabel("Username").fill("cart-badge-shopper");
  await page.getByLabel("Email").fill(`cart-badge-${randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("cart-badge-password");
  const initialCartResponse = page.waitForResponse(
    (response) =>
      response.url() === "http://localhost:3001/cart" &&
      response.request().method() === "GET",
  );
  await page.getByRole("button", { name: "Create Account", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  const initialCart = await initialCartResponse;
  expect(initialCart.status()).toBe(200);
  expect((await initialCart.json()).items).toEqual([]);

  await page.getByRole("link", { name: "Refactor Rex" }).click();
  await expect(page).toHaveURL("http://localhost:5173/personas/p-001");
  const cartLink = page.getByRole("navigation").locator('a[href="/cart"]');
  await expect(cartLink).toBeVisible();
  await expect(cartLink).toHaveText("");
  const addedResponse = page.waitForResponse(
    (response) =>
      response.url() === "http://localhost:3001/cart" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Add to Cart", exact: true }).click();
  expect((await addedResponse).status()).toBe(200);
  await expect(page.getByRole("button", { name: "Add to Cart", exact: true }))
    .toBeEnabled();
  await expect(cartLink).toHaveText("1");
  return { cartLink, browserErrors };
}

test("adding the same persona twice updates the header quantity to 2 without refreshing", async ({
  page,
}) => {
  const { cartLink, browserErrors } = await registerAndAddPersona(page);

  const addedResponse = page.waitForResponse(
    (response) =>
      response.url() === "http://localhost:3001/cart" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Add to Cart", exact: true }).click();
  expect((await addedResponse).status()).toBe(200);

  // The badge counts quantities, not distinct personas.
  await expect(cartLink).toHaveText("2");
  expect(browserErrors, "no browser errors during repeated adding").toEqual([]);
});

test("changing cart quantity updates the header count in both directions without refreshing", async ({
  page,
}) => {
  const { cartLink, browserErrors } = await registerAndAddPersona(page);
  await cartLink.click();
  await expect(page.getByRole("heading", { name: "Your Cart", exact: true }))
    .toBeVisible();
  await expect(cartLink).toHaveText("1");

  await page.getByRole("button", { name: "+", exact: true }).click();
  await expect(page.getByText("Refactor Rex x2", { exact: true })).toBeVisible();
  await expect(cartLink).toHaveText("2");

  await page.getByRole("button", { name: "-", exact: true }).click();
  await expect(page.getByText("Refactor Rex x1", { exact: true })).toBeVisible();
  await expect(cartLink).toHaveText("1");
  expect(browserErrors, "no browser errors during quantity changes").toEqual([]);
});

test("removing the last cart item hides the header badge without refreshing", async ({
  page,
}) => {
  const { cartLink, browserErrors } = await registerAndAddPersona(page);
  await cartLink.click();
  await expect(page.getByRole("heading", { name: "Your Cart", exact: true }))
    .toBeVisible();
  await expect(cartLink).toHaveText("1");

  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your cart is empty", exact: true }))
    .toBeVisible();
  await expect(cartLink).toBeVisible();
  await expect(cartLink, "an empty cart has no numeric badge, including 0")
    .toHaveText("");
  expect(browserErrors, "no browser errors during last-item removal").toEqual([]);
});

test("completing checkout hides the header cart badge without refreshing", async ({
  page,
}) => {
  const { cartLink, browserErrors } = await registerAndAddPersona(page);
  await cartLink.click();
  await expect(page.getByRole("heading", { name: "Your Cart", exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: "Proceed to Checkout", exact: true }).click();
  await expect(page).toHaveURL("http://localhost:5173/checkout");
  await expect(page.getByRole("heading", { name: "Checkout", exact: true }))
    .toBeVisible();
  await expect(cartLink).toHaveText("1");

  await page.getByLabel("Full Name").fill("Cart Badge Shopper");
  await page.getByLabel("Email", { exact: true })
    .fill(`cart-badge-checkout-${randomUUID()}@example.com`);
  const checkoutResponse = page.waitForResponse(
    (response) =>
      response.url() === "http://localhost:3001/checkout" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Place Order", exact: true }).click();
  expect((await checkoutResponse).status()).toBe(201);
  await expect(page.getByRole("heading", { name: "Order Confirmed!", exact: true }))
    .toBeVisible();

  // Check the mounted header without reloading or navigating after checkout.
  await expect(cartLink).toBeVisible();
  await expect(cartLink, "a completed checkout must hide the badge without a refresh")
    .toHaveText("");
  expect(browserErrors, "no browser errors during checkout").toEqual([]);
});
