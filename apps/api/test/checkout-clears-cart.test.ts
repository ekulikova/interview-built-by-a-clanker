import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import { personaRoutes } from "../src/routes/personas.js";
import { authRoutes } from "../src/routes/auth.js";
import { cartRoutes } from "../src/routes/cart.js";
import { favoriteRoutes } from "../src/routes/favorites.js";
import { checkoutRoutes } from "../src/routes/checkout.js";

test("successful checkout creates an order and clears the purchased cart", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(cors, {
    origin: "http://localhost:5173",
    credentials: true,
    methods: ["GET", "POST", "PUT", "OPTIONS"],
  });
  await app.register(jwt, { secret: "agentic-personas-dev-secret" });
  await app.register(personaRoutes);
  await app.register(authRoutes);
  await app.register(cartRoutes);
  await app.register(favoriteRoutes);
  await app.register(checkoutRoutes);

  const email = `checkout-shopper-${randomUUID()}@example.com`;
  const registration = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: {
      username: "checkout-shopper",
      email,
      password: "checkout-regression-password",
    },
  });
  assert.equal(registration.statusCode, 201, registration.body);
  const { token } = registration.json();
  assert.equal(typeof token, "string");
  const headers = { authorization: `Bearer ${token}` };

  const added = await app.inject({
    method: "POST",
    url: "/cart",
    headers,
    payload: { personaId: "p-001", quantity: 1 },
  });
  assert.ok(
    added.statusCode >= 200 && added.statusCode < 300,
    `POST /cart must succeed: ${added.statusCode} ${added.body}`,
  );

  const beforeCheckout = await app.inject({
    method: "GET",
    url: "/cart",
    headers,
  });
  assert.equal(beforeCheckout.statusCode, 200, beforeCheckout.body);
  const purchasedItems = [{ personaId: "p-001", quantity: 1 }];
  const itemSummary = (item: { personaId: string; quantity: number }) => ({
    personaId: item.personaId,
    quantity: item.quantity,
  });
  assert.deepEqual(beforeCheckout.json().items.map(itemSummary), purchasedItems);

  const checkout = await app.inject({
    method: "POST",
    url: "/checkout",
    headers,
    payload: { name: "S04 Tester", email },
  });
  assert.equal(checkout.statusCode, 201, checkout.body);
  assert.ok(checkout.json().id, "checkout must return an order ID");
  assert.deepEqual(checkout.json().items.map(itemSummary), purchasedItems);

  const afterCheckout = await app.inject({
    method: "GET",
    url: "/cart",
    headers,
  });
  assert.equal(afterCheckout.statusCode, 200, afterCheckout.body);
  assert.deepEqual(
    afterCheckout.json().items,
    [],
    "successful checkout must leave the user's cart empty",
  );
});

async function createCheckoutApp(t: test.TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(cors, {
    origin: "http://localhost:5173",
    credentials: true,
    methods: ["GET", "POST", "PUT", "OPTIONS"],
  });
  await app.register(jwt, { secret: "agentic-personas-dev-secret" });
  await app.register(personaRoutes);
  await app.register(authRoutes);
  await app.register(cartRoutes);
  await app.register(favoriteRoutes);
  await app.register(checkoutRoutes);
  return app;
}

type CheckoutApp = Awaited<ReturnType<typeof createCheckoutApp>>;
type CartItem = { personaId: string; quantity: number };

async function registerCheckoutShopper(app: CheckoutApp) {
  const email = `checkout-shopper-${randomUUID()}@example.com`;
  const registration = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: {
      username: "checkout-shopper",
      email,
      password: "checkout-regression-password",
    },
  });
  assert.equal(registration.statusCode, 201, registration.body);
  const { token } = registration.json();
  assert.equal(typeof token, "string");
  return { email, headers: { authorization: `Bearer ${token}` } };
}

async function addCheckoutItems(
  app: CheckoutApp,
  headers: { authorization: string },
  items: CartItem[],
) {
  for (const item of items) {
    const added = await app.inject({
      method: "POST",
      url: "/cart",
      headers,
      payload: item,
    });
    assert.ok(
      added.statusCode >= 200 && added.statusCode < 300,
      `POST /cart must succeed: ${added.statusCode} ${added.body}`,
    );
  }
}

function summarizeCheckoutItems(items: CartItem[]) {
  return items
    .map(({ personaId, quantity }) => ({ personaId, quantity }))
    .sort((a, b) => a.personaId.localeCompare(b.personaId));
}

async function assertCheckoutCart(
  app: CheckoutApp,
  headers: { authorization: string },
  expected: CartItem[],
) {
  const cart = await app.inject({ method: "GET", url: "/cart", headers });
  assert.equal(cart.statusCode, 200, cart.body);
  assert.deepEqual(summarizeCheckoutItems(cart.json().items), expected);
}

test("multi-persona checkout preserves quantities, isolates other users, and allows a fresh cart", async (t) => {
  const app = await createCheckoutApp(t);
  const shopperA = await registerCheckoutShopper(app);
  const shopperB = await registerCheckoutShopper(app);
  const purchasedItems = [
    { personaId: "p-001", quantity: 2 },
    { personaId: "p-002", quantity: 3 },
  ];
  // Include a shared persona to verify isolation even for the same product.
  const otherUsersItems = [{ personaId: "p-001", quantity: 4 }];
  await addCheckoutItems(app, shopperA.headers, purchasedItems);
  await addCheckoutItems(app, shopperB.headers, otherUsersItems);
  await assertCheckoutCart(app, shopperA.headers, purchasedItems);
  await assertCheckoutCart(app, shopperB.headers, otherUsersItems);

  const checkout = await app.inject({
    method: "POST",
    url: "/checkout",
    headers: shopperA.headers,
    payload: { name: "Multi-item Shopper", email: shopperA.email },
  });
  assert.equal(checkout.statusCode, 201, checkout.body);
  assert.ok(checkout.json().id, "checkout must return an order ID");
  assert.deepEqual(summarizeCheckoutItems(checkout.json().items), purchasedItems);
  await assertCheckoutCart(app, shopperA.headers, []);
  await assertCheckoutCart(app, shopperB.headers, otherUsersItems);

  const newItems = [{ personaId: "p-003", quantity: 2 }];
  await addCheckoutItems(app, shopperA.headers, newItems);
  await assertCheckoutCart(app, shopperA.headers, newItems);
  await assertCheckoutCart(app, shopperB.headers, otherUsersItems);
});

test("checkout with a missing name or invalid email returns 400 and preserves every cart item", async (t) => {
  const app = await createCheckoutApp(t);
  const shopper = await registerCheckoutShopper(app);
  const items = [
    { personaId: "p-001", quantity: 2 },
    { personaId: "p-002", quantity: 1 },
  ];
  await addCheckoutItems(app, shopper.headers, items);
  await assertCheckoutCart(app, shopper.headers, items);

  for (const payload of [
    { email: shopper.email },
    { name: "Invalid Checkout Shopper", email: "not-an-email" },
  ]) {
    const checkout = await app.inject({
      method: "POST",
      url: "/checkout",
      headers: shopper.headers,
      payload,
    });
    assert.equal(checkout.statusCode, 400, checkout.body);
    await assertCheckoutCart(app, shopper.headers, items);
  }
});

test("an empty cart cannot be checked out before a purchase or immediately after a successful purchase", async (t) => {
  const app = await createCheckoutApp(t);
  const shopper = await registerCheckoutShopper(app);
  const request = {
    method: "POST" as const,
    url: "/checkout",
    headers: shopper.headers,
    payload: { name: "Repeat Checkout Shopper", email: shopper.email },
  };
  await assertCheckoutCart(app, shopper.headers, []);
  const emptyCheckout = await app.inject(request);
  assert.equal(emptyCheckout.statusCode, 400, emptyCheckout.body);
  await assertCheckoutCart(app, shopper.headers, []);

  const items = [{ personaId: "p-002", quantity: 2 }];
  await addCheckoutItems(app, shopper.headers, items);
  const checkout = await app.inject(request);
  assert.equal(checkout.statusCode, 201, checkout.body);
  assert.ok(checkout.json().id, "checkout must return an order ID");
  assert.deepEqual(summarizeCheckoutItems(checkout.json().items), items);

  const repeatedCheckout = await app.inject(request);
  assert.equal(repeatedCheckout.statusCode, 400, repeatedCheckout.body);
  await assertCheckoutCart(app, shopper.headers, []);
});
