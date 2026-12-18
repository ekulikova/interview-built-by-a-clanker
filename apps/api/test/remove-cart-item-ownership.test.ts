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

async function createOwnershipFixture(t: test.TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(jwt, { secret: "cart-ownership-test-secret" });
  await app.register(authRoutes);
  await app.register(cartRoutes);

  async function registerShopper() {
    const registration = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: {
        username: "ownership-edge-shopper",
        email: `ownership-edge-${randomUUID()}@example.com`,
        password: "cart-ownership-test-password",
      },
    });
    assert.equal(registration.statusCode, 201, registration.body);
    const { token } = registration.json();
    assert.equal(typeof token, "string");
    return { authorization: `Bearer ${token}` };
  }

  async function addItem(
    headers: { authorization: string },
    personaId: string,
    quantity: number,
  ) {
    const response = await app.inject({
      method: "POST",
      url: "/cart",
      headers,
      payload: { personaId, quantity },
    });
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  }

  async function getCart(headers: { authorization: string }) {
    const response = await app.inject({ method: "GET", url: "/cart", headers });
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  }

  return { app, registerShopper, addItem, getCart };
}

test("an owner can delete one cart line without changing another and a repeat DELETE returns 404", async (t) => {
  const { app, registerShopper, addItem, getCart } = await createOwnershipFixture(t);
  const headers = await registerShopper();
  const firstCart = await addItem(headers, "p-001", 1);
  const itemId = firstCart.items[0].id;
  const originalCart = await addItem(headers, "p-002", 3);
  const remainingItems = originalCart.items.filter(
    (item: { id: string }) => item.id !== itemId,
  );
  assert.equal(remainingItems.length, 1);
  assert.equal(remainingItems[0].personaId, "p-002");
  assert.equal(remainingItems[0].quantity, 3);

  const removed = await app.inject({
    method: "DELETE",
    url: `/cart/${itemId}`,
    headers,
  });
  assert.equal(removed.statusCode, 200, removed.body);
  const afterRemoval = await getCart(headers);
  assert.deepEqual(afterRemoval.items, remainingItems);

  const repeated = await app.inject({
    method: "DELETE",
    url: `/cart/${itemId}`,
    headers,
  });
  assert.equal(repeated.statusCode, 404, repeated.body);
  assert.deepEqual(repeated.json(), { error: "Cart item not found" });
  assert.deepEqual(await getCart(headers), afterRemoval);
});

test("foreign and nonexistent item DELETEs return the same 404, preserve the caller's cart, and allow the owner to delete", async (t) => {
  const { app, registerShopper, addItem, getCart } = await createOwnershipFixture(t);
  const ownerHeaders = await registerShopper();
  const otherHeaders = await registerShopper();
  const ownerCart = await addItem(ownerHeaders, "p-001", 2);
  const itemId = ownerCart.items[0].id;
  await addItem(otherHeaders, "p-001", 4);
  const otherCart = await addItem(otherHeaders, "p-002", 3);
  assert.equal(otherCart.items.length, 2);

  const rejected = await app.inject({
    method: "DELETE",
    url: `/cart/${itemId}`,
    headers: otherHeaders,
  });
  assert.equal(rejected.statusCode, 404, rejected.body);
  assert.deepEqual(rejected.json(), { error: "Cart item not found" });
  assert.deepEqual(await getCart(otherHeaders), otherCart);
  assert.deepEqual(await getCart(ownerHeaders), ownerCart);

  const nonexistent = await app.inject({
    method: "DELETE",
    url: `/cart/${randomUUID()}`,
    headers: otherHeaders,
  });
  assert.equal(nonexistent.statusCode, 404, nonexistent.body);
  assert.deepEqual(nonexistent.json(), { error: "Cart item not found" });
  assert.deepEqual(nonexistent.json(), rejected.json());
  assert.deepEqual(await getCart(otherHeaders), otherCart);
  assert.deepEqual(await getCart(ownerHeaders), ownerCart);

  const removedByOwner = await app.inject({
    method: "DELETE",
    url: `/cart/${itemId}`,
    headers: ownerHeaders,
  });
  assert.equal(removedByOwner.statusCode, 200, removedByOwner.body);
  assert.deepEqual((await getCart(ownerHeaders)).items, []);
  assert.deepEqual(await getCart(otherHeaders), otherCart);
});

test("DELETE without authentication returns 401 and leaves the owner's cart unchanged", async (t) => {
  const { app, registerShopper, addItem, getCart } = await createOwnershipFixture(t);
  const ownerHeaders = await registerShopper();
  await addItem(ownerHeaders, "p-001", 2);
  const originalCart = await addItem(ownerHeaders, "p-002", 3);

  const removed = await app.inject({
    method: "DELETE",
    url: `/cart/${originalCart.items[0].id}`,
  });

  assert.equal(removed.statusCode, 401, removed.body);
  assert.deepEqual(await getCart(ownerHeaders), originalCart);
});
