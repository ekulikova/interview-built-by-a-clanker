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

test("a signed-in user can add the selected persona and retrieve it from their cart", async (t) => {
  // Match the API's plugin/route registration without importing its listening entrypoint.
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

  const registration = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: {
      username: "cart-shopper",
      email: `cart-shopper-${randomUUID()}@example.com`,
      password: "cart-regression-password",
    },
  });
  assert.equal(registration.statusCode, 201, registration.body);
  const { token, user } = registration.json();
  assert.equal(typeof token, "string");
  assert.ok(user.id);
  assert.equal(app.jwt.verify<{ id: string }>(token).id, user.id);
  const headers = { authorization: `Bearer ${token}` };

  const detail = await app.inject({
    method: "GET",
    url: "/personas/p-001",
  });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(detail.json().name, "Refactor Rex");

  const added = await app.inject({
    method: "POST",
    url: "/cart",
    headers,
    payload: { personaId: "p-001", quantity: 1 },
  });
  const retrieved = await app.inject({
    method: "GET",
    url: "/cart",
    headers,
  });

  // Collect both responses before asserting so either endpoint's failure is visible.
  t.diagnostic(`POST /cart: ${added.statusCode} ${added.body}`);
  t.diagnostic(`GET /cart: ${retrieved.statusCode} ${retrieved.body}`);
  for (const [endpoint, response] of [
    ["POST /cart", added],
    ["GET /cart", retrieved],
  ] as const) {
    assert.ok(
      response.statusCode >= 200 && response.statusCode < 300,
      `${endpoint} must succeed: received ${response.statusCode} ${response.body}`,
    );
    assert.deepEqual(
      response.json().items.map((item: { personaId: string; quantity: number }) => ({
        personaId: item.personaId,
        quantity: item.quantity,
      })),
      [{ personaId: "p-001", quantity: 1 }],
      `${endpoint} must return the selected persona with quantity 1`,
    );
  }
});

async function createCartShopper(t: test.TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(jwt, { secret: "agentic-personas-dev-secret" });
  await app.register(authRoutes);
  await app.register(cartRoutes);

  const registration = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: {
      username: "cart-shopper",
      email: `cart-shopper-${randomUUID()}@example.com`,
      password: "cart-regression-password",
    },
  });
  assert.equal(registration.statusCode, 201, registration.body);
  const { token, user } = registration.json();
  return { app, token, user };
}

async function assertShopperCartIsEmpty(
  app: Awaited<ReturnType<typeof createCartShopper>>["app"],
  token: string,
) {
  const cart = await app.inject({
    method: "GET",
    url: "/cart",
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(cart.statusCode, 200, cart.body);
  assert.deepEqual(cart.json().items, [], "rejected additions must not change the shopper's cart");
}

test("adding a persona without Authorization returns 401 and leaves the cart empty", async (t) => {
  const { app, token } = await createCartShopper(t);

  const added = await app.inject({
    method: "POST",
    url: "/cart",
    payload: { personaId: "p-001", quantity: 1 },
  });

  assert.equal(added.statusCode, 401, added.body);
  await assertShopperCartIsEmpty(app, token);
});

test("adding a persona with a malformed Bearer token returns 401 and leaves the cart empty", async (t) => {
  const { app, token } = await createCartShopper(t);

  const added = await app.inject({
    method: "POST",
    url: "/cart",
    headers: { authorization: "Bearer not-a-jwt" },
    payload: { personaId: "p-001", quantity: 1 },
  });

  assert.equal(added.statusCode, 401, added.body);
  await assertShopperCartIsEmpty(app, token);
});

test("adding a persona with a token signed by a different secret returns 401 and leaves the cart empty", async (t) => {
  const { app, token, user } = await createCartShopper(t);
  const otherSigner = Fastify();
  t.after(() => otherSigner.close());
  await otherSigner.register(jwt, { secret: "different-cart-test-secret" });
  const untrustedToken = otherSigner.jwt.sign({ id: user.id, email: user.email });

  const added = await app.inject({
    method: "POST",
    url: "/cart",
    headers: { authorization: `Bearer ${untrustedToken}` },
    payload: { personaId: "p-001", quantity: 1 },
  });

  assert.equal(added.statusCode, 401, added.body);
  await assertShopperCartIsEmpty(app, token);
});
