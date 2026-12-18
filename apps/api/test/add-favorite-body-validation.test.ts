import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import { authRoutes } from "../src/routes/auth.js";
import { favoriteRoutes } from "../src/routes/favorites.js";

async function buildApp(t: test.TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(jwt, { secret: "agentic-personas-dev-secret" });
  await app.register(authRoutes);
  await app.register(favoriteRoutes);

  const registration = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: {
      username: "favorite-shopper",
      email: `favorite-shopper-${randomUUID()}@example.com`,
      password: "favorite-regression-password",
    },
  });
  assert.equal(registration.statusCode, 201, registration.body);
  const { token } = registration.json();
  assert.equal(typeof token, "string");
  return { app, authorization: `Bearer ${token}` };
}

async function favoriteIds(app: Awaited<ReturnType<typeof buildApp>>["app"], authorization: string) {
  const response = await app.inject({ method: "GET", url: "/favorites", headers: { authorization } });
  assert.equal(response.statusCode, 200, response.body);
  return response.json().favorites.map((persona: { id: string }) => persona.id);
}

test("POST /favorites rejects invalid bodies with 400 instead of crashing", async (t) => {
  const { app, authorization } = await buildApp(t);

  const cases: Array<[string, { headers: Record<string, string>; payload?: string }]> = [
    ["a missing body", { headers: { authorization } }],
    ["a JSON null body", { headers: { authorization, "content-type": "application/json" }, payload: "null" }],
    ["a numeric personaId", {
      headers: { authorization, "content-type": "application/json" },
      payload: JSON.stringify({ personaId: 123 }),
    }],
    ["an object personaId", {
      headers: { authorization, "content-type": "application/json" },
      payload: JSON.stringify({ personaId: { id: "p-001" } }),
    }],
  ];

  for (const [label, request] of cases) {
    const response = await app.inject({ method: "POST", url: "/favorites", ...request });
    assert.equal(response.statusCode, 400, `POST /favorites with ${label}: ${response.body}`);
    assert.ok("error" in response.json(), `POST /favorites with ${label} must explain the error`);
    assert.deepEqual(
      await favoriteIds(app, authorization), [],
      `POST /favorites with ${label} must not change favorites`,
    );
  }
});

test("POST /favorites still accepts a valid personaId and reports unknown personas", async (t) => {
  const { app, authorization } = await buildApp(t);

  const added = await app.inject({
    method: "POST",
    url: "/favorites",
    headers: { authorization },
    payload: { personaId: "p-001" },
  });
  assert.equal(added.statusCode, 200, added.body);
  assert.deepEqual(added.json(), { success: true });
  assert.deepEqual(await favoriteIds(app, authorization), ["p-001"]);

  const unknown = await app.inject({
    method: "POST",
    url: "/favorites",
    headers: { authorization },
    payload: { personaId: "p-does-not-exist" },
  });
  assert.equal(unknown.statusCode, 404, unknown.body);
  assert.deepEqual(await favoriteIds(app, authorization), ["p-001"]);
});

// Corner cases (S-09 edge pass): appended; regression tests above are unchanged.

test("POST /favorites rejects other non-object and missing-field bodies with 400", async (t) => {
  const { app, authorization } = await buildApp(t);
  const json = { authorization, "content-type": "application/json" };

  for (const [label, payload] of [
    ["an empty object", "{}"],
    ["an empty-string personaId", JSON.stringify({ personaId: "" })],
    ["a null personaId", JSON.stringify({ personaId: null })],
    ["an array body", JSON.stringify(["p-001"])],
    ["a bare string body", JSON.stringify("p-001")],
    ["an array personaId", JSON.stringify({ personaId: ["p-001"] })],
  ] as const) {
    const response = await app.inject({ method: "POST", url: "/favorites", headers: json, payload });
    assert.equal(response.statusCode, 400, `POST /favorites with ${label}: ${response.body}`);
    assert.equal(typeof response.json().error, "string", `${label}: error must be displayable text`);
  }
  assert.deepEqual(await favoriteIds(app, authorization), []);
});

test("POST /favorites authenticates before validating the body", async (t) => {
  const { app, authorization } = await buildApp(t);

  for (const [label, request] of [
    ["no body", {}],
    ["a valid body", { payload: { personaId: "p-001" } }],
  ] as const) {
    const response = await app.inject({ method: "POST", url: "/favorites", ...request });
    assert.equal(response.statusCode, 401, `unauthenticated POST /favorites with ${label}: ${response.body}`);
  }
  assert.deepEqual(await favoriteIds(app, authorization), []);
});

test("POST /favorites ignores extra fields and is idempotent for a repeated personaId", async (t) => {
  const { app, authorization } = await buildApp(t);

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await app.inject({
      method: "POST",
      url: "/favorites",
      headers: { authorization },
      payload: { personaId: "p-001", note: "extra", userId: "someone-else" },
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), { success: true });
  }
  assert.deepEqual(await favoriteIds(app, authorization), ["p-001"]);
});
