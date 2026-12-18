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
