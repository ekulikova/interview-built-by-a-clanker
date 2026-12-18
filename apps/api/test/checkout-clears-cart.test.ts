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
