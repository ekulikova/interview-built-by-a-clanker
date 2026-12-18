import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import { authRoutes } from "../src/routes/auth.js";
import { cartRoutes } from "../src/routes/cart.js";

test("a user cannot remove another user's cart item and the owner's cart remains unchanged", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(jwt, { secret: "cart-ownership-test-secret" });
  await app.register(authRoutes);
  await app.register(cartRoutes);

  async function registerShopper(username: string) {
    const registration = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: {
        username,
        email: `${username}-${randomUUID()}@example.com`,
        password: "cart-ownership-test-password",
      },
    });
    assert.equal(registration.statusCode, 201, registration.body);
    const { token } = registration.json();
    assert.equal(typeof token, "string");
    return { authorization: `Bearer ${token}` };
  }

  const ownerHeaders = await registerShopper("cart-owner");
  const otherHeaders = await registerShopper("other-shopper");
  const added = await app.inject({
    method: "POST",
    url: "/cart",
    headers: ownerHeaders,
    payload: { personaId: "p-001", quantity: 1 },
  });
  assert.equal(added.statusCode, 200, added.body);
  const originalCart = added.json();
  assert.deepEqual(
    originalCart.items.map((item: { personaId: string; quantity: number }) => ({
      personaId: item.personaId,
      quantity: item.quantity,
    })),
    [{ personaId: "p-001", quantity: 1 }],
  );
  const itemId = originalCart.items[0].id;
  assert.equal(typeof itemId, "string");

  const updated = await app.inject({
    method: "PUT",
    url: `/cart/${itemId}`,
    headers: otherHeaders,
    payload: { quantity: 5 },
  });
  assert.equal(updated.statusCode, 404, updated.body);
  assert.deepEqual(updated.json(), { error: "Cart item not found" });

  const removed = await app.inject({
    method: "DELETE",
    url: `/cart/${itemId}`,
    headers: otherHeaders,
  });
  const retrieved = await app.inject({
    method: "GET",
    url: "/cart",
    headers: ownerHeaders,
  });
  t.diagnostic(`DELETE as another user: ${removed.statusCode} ${removed.body}`);
  t.diagnostic(`GET owner's cart: ${retrieved.statusCode} ${retrieved.body}`);

  // Check rejection and preservation together so both effects appear in a failure.
  assert.deepEqual(
    {
      deleteStatus: removed.statusCode,
      deleteBody: removed.json(),
      ownerCartStatus: retrieved.statusCode,
      ownerCart: retrieved.json(),
    },
    {
      deleteStatus: 404,
      deleteBody: { error: "Cart item not found" },
      ownerCartStatus: 200,
      ownerCart: originalCart,
    },
    "removing another user's item must return 404 and leave the owner's cart unchanged",
  );
});
