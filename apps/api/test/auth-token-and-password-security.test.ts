import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import { authRoutes } from "../src/routes/auth.js";

// S-11: hard-coded JWT secret, 32-bit password hash, JWTs without expiry.
// Seam: the API's HTTP interface. Route behavior is exercised with inject();
// the JWT secret is only observable through the real entrypoint, so those
// tests start src/index.ts as a child process on a free port.

const TEST_SECRET = "s11-test-only-secret-that-is-long-enough-0123456789";
// The literal that was committed in apps/api/src/index.ts and is therefore public.
const LEAKED_DEV_SECRET = "agentic-personas-dev-secret";
const MAX_TOKEN_LIFETIME_SECONDS = 24 * 60 * 60;

async function createAuthApp(t: test.TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(jwt, { secret: TEST_SECRET });
  await app.register(authRoutes);
  return app;
}

type AuthApp = Awaited<ReturnType<typeof createAuthApp>>;

async function register(app: AuthApp, password: string) {
  const email = `s11-${randomUUID()}@example.com`;
  const res = await app.inject({
    method: "POST",
    url: "/auth/register",
    payload: { username: "s11-user", email, password },
  });
  assert.equal(res.statusCode, 201, res.body);
  return { email, ...(res.json() as { token: string; user: { id: string } }) };
}

function decodeClaims(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
}

// Independent HS256 signer so forged tokens do not depend on the app's JWT code.
function signHs256(claims: Record<string, unknown>, secret: string): string {
  const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}`;
  const sig = createHmac("sha256", secret).update(unsigned).digest("base64url");
  return `${unsigned}.${sig}`;
}

test("login rejects a different password whose 32-bit string hash collides with the real one", async (t) => {
  const app = await createAuthApp(t);
  // "Aa" and "BB" are a well-known collision for 31-based 32-bit string hashes.
  const { email } = await register(app, "AaAaAa");

  const correct = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email, password: "AaAaAa" },
  });
  assert.equal(correct.statusCode, 200, correct.body);

  const impostor = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email, password: "BBBBBB" },
  });
  assert.equal(
    impostor.statusCode,
    401,
    `a different password must not log in: ${impostor.statusCode} ${impostor.body}`,
  );
});

test("register and login issue tokens with a bounded expiry", async (t) => {
  const app = await createAuthApp(t);
  const registered = await register(app, "s11-password");
  const login = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email: registered.email, password: "s11-password" },
  });
  assert.equal(login.statusCode, 200, login.body);

  const now = Math.floor(Date.now() / 1000);
  for (const [source, token] of [
    ["register", registered.token],
    ["login", login.json().token as string],
  ]) {
    const { exp } = decodeClaims(token);
    assert.equal(typeof exp, "number", `${source} token must have an exp claim`);
    assert.ok((exp as number) > now, `${source} token must not be already expired`);
    assert.ok(
      (exp as number) - now <= MAX_TOKEN_LIFETIME_SECONDS,
      `${source} token lifetime must be at most 24h, got ${(exp as number) - now}s`,
    );
  }
});

test("protected routes reject a validly signed token that has no expiry", async (t) => {
  const app = await createAuthApp(t);
  const { email, user } = await register(app, "s11-password");
  const neverExpiring = signHs256(
    { id: user.id, email, iat: Math.floor(Date.now() / 1000) },
    TEST_SECRET,
  );

  const me = await app.inject({
    method: "GET",
    url: "/auth/me",
    headers: { authorization: `Bearer ${neverExpiring}` },
  });
  assert.equal(me.statusCode, 401, `token without exp must be rejected: ${me.body}`);
});

// --- Real entrypoint (src/index.ts) ---------------------------------------

const apiDir = fileURLToPath(new URL("..", import.meta.url));
const portOverride = new URL("./helpers/listen-port-override.mjs", import.meta.url).href;

type ServerRun =
  | { kind: "listening"; baseUrl: string; child: ChildProcess }
  | { kind: "exited"; code: number | null; output: string };

function startApi(t: test.TestContext, env: Record<string, string | undefined>): Promise<ServerRun> {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, LISTEN_PORT_OVERRIDE: "0" };
  delete childEnv.JWT_SECRET;
  delete childEnv.JWT_EXPIRES_IN;
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete childEnv[key];
    else childEnv[key] = value;
  }
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "--import", portOverride, "src/index.ts"],
    { cwd: apiDir, env: childEnv, stdio: ["ignore", "pipe", "pipe"] },
  );
  t.after(() => {
    if (child.exitCode === null) child.kill();
  });

  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(
      () => reject(new Error(`API neither listened nor exited within 20s:\n${output}`)),
      20_000,
    );
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const match = output.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve({ kind: "listening", baseUrl: match[1], child });
      }
    };
    child.stdout!.on("data", onData);
    child.stderr!.on("data", onData);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ kind: "exited", code, output });
    });
  });
}

test("the running API does not accept tokens signed with the secret that was committed to source", async (t) => {
  const run = await startApi(t, { NODE_ENV: "development" });
  assert.equal(run.kind, "listening", run.kind === "exited" ? run.output : "");
  const { baseUrl } = run as Extract<ServerRun, { kind: "listening" }>;

  const email = `s11-${randomUUID()}@example.com`;
  const reg = await fetch(`${baseUrl}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "s11-user", email, password: "s11-password" }),
  });
  assert.equal(reg.status, 201, await reg.clone().text());
  const { user } = (await reg.json()) as { user: { id: string } };

  const now = Math.floor(Date.now() / 1000);
  const forged = signHs256({ id: user.id, email, iat: now, exp: now + 300 }, LEAKED_DEV_SECRET);
  const me = await fetch(`${baseUrl}/auth/me`, {
    headers: { authorization: `Bearer ${forged}` },
  });
  assert.equal(
    me.status,
    401,
    `a token forged with the public source-code secret must be rejected: ${me.status} ${await me.text()}`,
  );
});

test("in production the API refuses to start without JWT_SECRET", async (t) => {
  const run = await startApi(t, { NODE_ENV: "production" });
  assert.equal(
    run.kind,
    "exited",
    "API must not start in production without a configured JWT_SECRET",
  );
  const { code, output } = run as Extract<ServerRun, { kind: "exited" }>;
  assert.notEqual(code, 0);
  assert.match(output, /JWT_SECRET/);
});

// --- Corner cases (appended after the fix) --------------------------------

async function getMe(app: AuthApp, token: string) {
  return app.inject({ method: "GET", url: "/auth/me", headers: { authorization: `Bearer ${token}` } });
}

test("protected routes reject an expired token and a token without iat", async (t) => {
  const app = await createAuthApp(t);
  const { email, user } = await register(app, "s11-password");
  const now = Math.floor(Date.now() / 1000);

  const expired = signHs256({ id: user.id, email, iat: now - 600, exp: now - 60 }, TEST_SECRET);
  assert.equal((await getMe(app, expired)).statusCode, 401, "expired token must be rejected");

  const noIat = signHs256({ id: user.id, email, exp: now + 300 }, TEST_SECRET);
  assert.equal((await getMe(app, noIat)).statusCode, 401, "token without iat must be rejected");
});

test("a token issued more than 24h ago is rejected even if it claims a far-future exp", async (t) => {
  const app = await createAuthApp(t);
  const { email, user } = await register(app, "s11-password");
  const now = Math.floor(Date.now() / 1000);
  const stale = signHs256(
    { id: user.id, email, iat: now - 2 * MAX_TOKEN_LIFETIME_SECONDS, exp: now + 365 * 24 * 3600 },
    TEST_SECRET,
  );
  assert.equal((await getMe(app, stale)).statusCode, 401);
});

test("freshly issued register and login tokens are accepted by protected routes", async (t) => {
  const app = await createAuthApp(t);
  const registered = await register(app, "s11-password");
  assert.equal((await getMe(app, registered.token)).statusCode, 200);

  const login = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email: registered.email, password: "s11-password" },
  });
  assert.equal(login.statusCode, 200, login.body);
  const me = await getMe(app, login.json().token);
  assert.equal(me.statusCode, 200, me.body);
  assert.equal(me.json().email, registered.email);
});

test("login matches the password exactly: case, whitespace, prefix, and empty variants are rejected", async (t) => {
  const app = await createAuthApp(t);
  const password = "Pässwörd-🔑-s11";
  const { email } = await register(app, password);

  const ok = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password } });
  assert.equal(ok.statusCode, 200, "non-ASCII password must round-trip");

  for (const variant of ["pässwörd-🔑-s11", ` ${password}`, `${password} `, password.slice(0, -1), ""]) {
    const res = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password: variant } });
    assert.equal(res.statusCode, 401, `variant ${JSON.stringify(variant)} must be rejected`);
  }
});

test("two accounts with the same password each log in only with their own email", async (t) => {
  const app = await createAuthApp(t);
  const a = await register(app, "shared-password");
  const b = await register(app, "shared-password");
  for (const account of [a, b]) {
    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: account.email, password: "shared-password" },
    });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().user.id, account.user.id);
  }
});

test("unknown email and wrong password return the same 401 response", async (t) => {
  const app = await createAuthApp(t);
  const { email } = await register(app, "s11-password");
  const wrong = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password: "not-it" } });
  const unknown = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email: `nobody-${randomUUID()}@example.com`, password: "s11-password" },
  });
  assert.equal(wrong.statusCode, 401);
  assert.equal(unknown.statusCode, 401);
  assert.deepEqual(unknown.json(), wrong.json());
});

test("concurrent registrations with the same email create exactly one account", async (t) => {
  const app = await createAuthApp(t);
  const email = `s11-race-${randomUUID()}@example.com`;
  const attempt = (password: string) =>
    app.inject({ method: "POST", url: "/auth/register", payload: { username: "racer", email, password } });
  const results = await Promise.all([attempt("first-password"), attempt("second-password")]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 409]);

  const winner = results.find((r) => r.statusCode === 201)!.json().user.id;
  const winnerPassword = results[0].statusCode === 201 ? "first-password" : "second-password";
  const loserPassword = winnerPassword === "first-password" ? "second-password" : "first-password";
  const login = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password: winnerPassword } });
  assert.equal(login.statusCode, 200, login.body);
  assert.equal(login.json().user.id, winner);
  const loser = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password: loserPassword } });
  assert.equal(loser.statusCode, 401);
});

function listening(run: ServerRun) {
  assert.equal(run.kind, "listening", run.kind === "exited" ? run.output : "");
  return (run as Extract<ServerRun, { kind: "listening" }>).baseUrl;
}

async function registerOver(baseUrl: string) {
  const email = `s11-${randomUUID()}@example.com`;
  const res = await fetch(`${baseUrl}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "s11-user", email, password: "s11-password" }),
  });
  assert.equal(res.status, 201, await res.clone().text());
  return { email, ...((await res.json()) as { token: string; user: { id: string } }) };
}

test("in production a configured JWT_SECRET is used to issue and verify tokens", async (t) => {
  const configured = "s11-configured-production-secret-0123456789abcdef";
  const baseUrl = listening(await startApi(t, { NODE_ENV: "production", JWT_SECRET: configured }));
  const { email, token, user } = await registerOver(baseUrl);

  const own = await fetch(`${baseUrl}/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(own.status, 200, await own.text());

  const now = Math.floor(Date.now() / 1000);
  const external = signHs256({ id: user.id, email, iat: now, exp: now + 300 }, configured);
  const me = await fetch(`${baseUrl}/auth/me`, { headers: { authorization: `Bearer ${external}` } });
  assert.equal(me.status, 200, "token signed with the configured secret must be accepted");
});

test("a JWT_SECRET shorter than 32 characters stops startup without printing the secret", async (t) => {
  const tooShort = "short-s11-secret-value";
  const run = await startApi(t, { NODE_ENV: "development", JWT_SECRET: tooShort });
  assert.equal(run.kind, "exited", "API must refuse a weak JWT_SECRET");
  const { code, output } = run as Extract<ServerRun, { kind: "exited" }>;
  assert.notEqual(code, 0);
  assert.match(output, /JWT_SECRET/);
  assert.ok(!output.includes(tooShort), "startup output must not contain the secret");
});

test("without JWT_SECRET in development, tokens from one API process are rejected by another", async (t) => {
  const first = listening(await startApi(t, { NODE_ENV: "development" }));
  const second = listening(await startApi(t, { NODE_ENV: "development" }));
  const { token } = await registerOver(first);
  await registerOver(second); // make sure user-1 exists on the second process too

  const ownProcess = await fetch(`${first}/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(ownProcess.status, 200);
  const otherProcess = await fetch(`${second}/auth/me`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(otherProcess.status, 401, "per-process secrets must differ");
});
