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

// Corner cases for S-05.

async function registerUser(
  app: Awaited<ReturnType<typeof createAuthApp>>,
  username: string,
) {
  const email = `${randomUUID()}@example.com`;
  const password = "corner-case-password";
  const registration = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: { username, email, password },
  });
  assert.equal(registration.statusCode, 201, registration.body);
  return { username, email, password, user: registration.json().user };
}

test("login returns exactly id, username, and email and never the password hash", async (t) => {
  const app = await createAuthApp(t);
  const account = await registerUser(app, "shape-check");
  const login = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email: account.email, password: account.password },
  });
  assert.equal(login.statusCode, 200, login.body);
  assert.deepEqual(Object.keys(login.json().user).sort(), ["email", "id", "username"]);
  assert.ok(!login.body.includes("passwordHash"), login.body);
  assert.ok(!login.body.includes("hashed_"), login.body);
});

test("each user's login returns their own username, preserved exactly at boundary lengths and with unicode", async (t) => {
  const app = await createAuthApp(t);
  const accounts = [
    await registerUser(app, "abc"),
    await registerUser(app, "x".repeat(30)),
    await registerUser(app, "Zoë O'Brien 名前"),
  ];
  for (const account of accounts) {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: account.email, password: account.password },
    });
    assert.equal(login.statusCode, 200, login.body);
    assert.equal(login.json().user.username, account.username);
    assert.deepEqual(login.json().user, account.user);
  }
});

test("repeated logins keep returning the username and a token that resolves to the same user", async (t) => {
  const app = await createAuthApp(t);
  const account = await registerUser(app, "repeat-login");
  for (let i = 0; i < 3; i++) {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: account.email, password: account.password },
    });
    assert.equal(login.statusCode, 200, login.body);
    assert.equal(login.json().user.username, "repeat-login");
    const me = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${login.json().token}` },
    });
    assert.equal(me.statusCode, 200, me.body);
    assert.deepEqual(me.json(), login.json().user);
  }
});

test("failed or invalid logins return an error and no user data", async (t) => {
  const app = await createAuthApp(t);
  const account = await registerUser(app, "no-leak-user");
  const cases = [
    { payload: { email: account.email, password: "wrong-password" }, status: 401 },
    { payload: { email: `${randomUUID()}@example.com`, password: account.password }, status: 401 },
    { payload: { email: "not-an-email", password: account.password }, status: 400 },
    { payload: { email: account.email }, status: 400 },
  ];
  for (const { payload, status } of cases) {
    const login = await app.inject({ method: "POST", url: "/auth/login", payload });
    assert.equal(login.statusCode, status, login.body);
    const body = login.json();
    assert.equal(body.user, undefined, login.body);
    assert.equal(body.token, undefined, login.body);
    assert.ok(!login.body.includes("no-leak-user"), login.body);
  }
});
