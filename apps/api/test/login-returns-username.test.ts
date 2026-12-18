import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import { authRoutes } from "../src/routes/auth.js";

async function createAuthApp(t: test.TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(jwt, { secret: "agentic-personas-dev-secret" });
  await app.register(authRoutes);
  return app;
}

// S-05: the navbar renders `user.username` from the login response, so the
// login response must carry the same user shape as register and /auth/me.
test("login response includes the user's username, matching register and /auth/me", async (t) => {
  const app = await createAuthApp(t);
  const username = "navbar-shopper";
  const email = `navbar-shopper-${randomUUID()}@example.com`;
  const password = "navbar-regression-password";

  const registration = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: { username, email, password },
  });
  assert.equal(registration.statusCode, 201, registration.body);
  const registeredUser = registration.json().user;

  const login = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email, password },
  });
  assert.equal(login.statusCode, 200, login.body);
  const body = login.json();
  assert.equal(typeof body.token, "string");
  assert.equal(
    body.user.username,
    username,
    "login response must include the username shown in the navbar",
  );
  assert.deepEqual(body.user, registeredUser);

  const me = await app.inject({
    method: "GET",
    url: "/auth/me",
    headers: { authorization: `Bearer ${body.token}` },
  });
  assert.equal(me.statusCode, 200, me.body);
  assert.deepEqual(body.user, me.json());
});
