import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const api = "http://localhost:3001";
const origin = "http://localhost:5173";

async function assertPortIsAvailable() {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", (error) => {
      reject(new Error(`Port 3001 must be free before starting the real API: ${error.message}`));
    });
    probe.listen(3001, "0.0.0.0", resolve);
  });
  await new Promise<void>((resolve, reject) => {
    probe.close((error) => error ? reject(error) : resolve());
  });
}

async function startApi(t: test.TestContext) {
  await assertPortIsAvailable();
  const child = spawn(
    process.execPath,
    [
      "--import",
      new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href,
      "src/index.ts",
    ],
    {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  let exited = false;
  const stopped = new Promise<void>((resolve) => {
    child.once("error", (error) => {
      output += error.message;
      exited = true;
      resolve();
    });
    child.once("exit", () => {
      exited = true;
      resolve();
    });
  });
  child.stdout.on("data", (chunk) => { output += chunk.toString(); });
  child.stderr.on("data", (chunk) => { output += chunk.toString(); });
  t.after(async () => {
    if (!exited) child.kill();
    await stopped;
  });

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    assert.ok(!exited, `Real API exited before becoming ready:\n${output}`);
    try {
      const health = await fetch(`${api}/health`, { signal: AbortSignal.timeout(1_000) });
      if (health.ok && (await health.json()).status === "ok") return;
    } catch {
      // Retry only while the child is starting, within the readiness deadline.
    }
    await delay(100);
  }
  assert.fail(`Real API did not become healthy within 15 seconds:\n${output}`);
}

async function requestJson(path: string, init: RequestInit = {}) {
  const response = await fetch(`${api}${path}`, {
    ...init,
    signal: AbortSignal.timeout(5_000),
  });
  const body = await response.text();
  assert.ok(response.ok, `${init.method ?? "GET"} ${path}: ${response.status} ${body}`);
  return JSON.parse(body);
}

async function registerShopper() {
  const registration = await requestJson("/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: "removal-shopper",
      email: `removal-shopper-${randomUUID()}@example.com`,
      password: "removal-regression-password",
    }),
  });
  assert.equal(typeof registration.token, "string");
  return {
    authorization: `Bearer ${registration.token}`,
    "content-type": "application/json",
    origin,
  };
}

async function preflightAndDelete(path: string, headers: Record<string, string>) {
  const preflight = await fetch(`${api}${path}`, {
    method: "OPTIONS",
    headers: {
      origin,
      "access-control-request-method": "DELETE",
      "access-control-request-headers": "authorization,content-type",
    },
    signal: AbortSignal.timeout(5_000),
  });
  await preflight.text();
  assert.ok(preflight.ok, `OPTIONS ${path} must succeed: ${preflight.status}`);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  const methods = preflight.headers.get("access-control-allow-methods") ?? "";
  assert.ok(
    methods.split(",").some((method) => method.trim().toUpperCase() === "DELETE"),
    `OPTIONS ${path} must allow DELETE; Access-Control-Allow-Methods was "${methods}"`,
  );
  const allowedHeaders = (preflight.headers.get("access-control-allow-headers") ?? "")
    .toLowerCase().split(",").map((header) => header.trim());
  for (const header of ["authorization", "content-type"]) {
    assert.ok(allowedHeaders.includes(header), `OPTIONS ${path} must allow ${header}`);
  }

  // Node does not enforce CORS: assert the browser's preflight contract before deleting.
  const deleted = await fetch(`${api}${path}`, {
    method: "DELETE",
    headers,
    signal: AbortSignal.timeout(5_000),
  });
  const body = await deleted.text();
  assert.ok(deleted.ok, `DELETE ${path} must succeed: ${deleted.status} ${body}`);
  assert.equal(deleted.headers.get("access-control-allow-origin"), origin);
}

test("the real API permits cross-origin cart and favorites removal", async (t) => {
  await startApi(t);

  await t.test("cart removal preflight allows DELETE and the item is removed", async () => {
    const headers = await registerShopper();
    await requestJson("/cart", {
      method: "POST",
      headers,
      body: JSON.stringify({ personaId: "p-001", quantity: 1 }),
    });
    const cart = await requestJson("/cart", { headers });
    assert.equal(cart.items.length, 1);
    assert.equal(cart.items[0].personaId, "p-001");
    assert.equal(typeof cart.items[0].id, "string");

    await preflightAndDelete(`/cart/${encodeURIComponent(cart.items[0].id)}`, headers);

    const remaining = await requestJson("/cart", { headers });
    assert.deepEqual(remaining.items, [], "the deleted item must no longer be in GET /cart");
  });

  await t.test("favorite removal preflight allows DELETE and the favorite is removed", async () => {
    const headers = await registerShopper();
    await requestJson("/favorites", {
      method: "POST",
      headers,
      body: JSON.stringify({ personaId: "p-001" }),
    });
    const before = await requestJson("/favorites", { headers });
    assert.deepEqual(before.favorites.map((persona: { id: string }) => persona.id), ["p-001"]);

    await preflightAndDelete("/favorites/p-001", headers);

    const remaining = await requestJson("/favorites", { headers });
    assert.deepEqual(
      remaining.favorites, [], "the deleted favorite must no longer be in GET /favorites",
    );
  });
});

test("preflights exclude a disallowed origin and preserve PUT and POST permissions", async (t) => {
  await startApi(t);
  const disallowedOrigin = "http://evil.example";
  const denied = await fetch(`${api}/cart/p-001`, {
    method: "OPTIONS",
    headers: {
      origin: disallowedOrigin,
      "access-control-request-method": "DELETE",
      "access-control-request-headers": "authorization,content-type",
    },
    signal: AbortSignal.timeout(5_000),
  });
  await denied.text();
  assert.notEqual(
    denied.headers.get("access-control-allow-origin"), disallowedOrigin,
    "DELETE preflight must not grant access to the disallowed origin",
  );
  assert.notEqual(
    denied.headers.get("access-control-allow-origin"), "*",
    "DELETE preflight must not grant access to every origin",
  );

  for (const [method, path] of [["PUT", "/cart/p-001"], ["POST", "/cart"]]) {
    const response = await fetch(`${api}${path}`, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": method,
        "access-control-request-headers": "authorization,content-type",
      },
      signal: AbortSignal.timeout(5_000),
    });
    const body = await response.text();
    assert.ok(response.ok, `${method} preflight must succeed: ${response.status} ${body}`);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    const methods = response.headers.get("access-control-allow-methods") ?? "";
    assert.ok(
      methods.split(",").some((allowed) => allowed.trim().toUpperCase() === method),
      `${path} preflight must allow ${method}; received "${methods}"`,
    );
    const allowedHeaders = (response.headers.get("access-control-allow-headers") ?? "")
      .toLowerCase().split(",").map((header) => header.trim());
    for (const header of ["authorization", "content-type"]) {
      assert.ok(allowedHeaders.includes(header), `${method} preflight must allow ${header}`);
    }
  }
});

test("DELETE preserves authorization and handles missing items, absent Content-Type, and repeated favorites", async (t) => {
  await startApi(t);
  const headers = await registerShopper();
  await requestJson("/cart", {
    method: "POST",
    headers,
    body: JSON.stringify({ personaId: "p-001", quantity: 1 }),
  });
  await requestJson("/favorites", {
    method: "POST",
    headers,
    body: JSON.stringify({ personaId: "p-001" }),
  });
  const cartBefore = await requestJson("/cart", { headers });
  const favoritesBefore = await requestJson("/favorites", { headers });
  assert.equal(cartBefore.items.length, 1);
  assert.equal(cartBefore.items[0].personaId, "p-001");
  assert.deepEqual(favoritesBefore.favorites.map((persona: { id: string }) => persona.id), ["p-001"]);
  const cartPath = `/cart/${encodeURIComponent(cartBefore.items[0].id)}`;

  for (const path of [cartPath, "/favorites/p-001"]) {
    const response = await fetch(`${api}${path}`, {
      method: "DELETE",
      headers: { origin, "content-type": "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
    const body = await response.text();
    assert.equal(response.status, 401, `Unauthenticated DELETE ${path}: ${body}`);
  }
  assert.deepEqual(
    await requestJson("/cart", { headers }), cartBefore,
    "unauthenticated DELETE must leave the cart unchanged",
  );
  assert.deepEqual(
    await requestJson("/favorites", { headers }), favoritesBefore,
    "unauthenticated DELETE must leave favorites unchanged",
  );

  const missing = await fetch(`${api}/cart/${randomUUID()}`, {
    method: "DELETE",
    headers,
    signal: AbortSignal.timeout(5_000),
  });
  const missingBody = await missing.text();
  assert.equal(missing.status, 404, `DELETE of a nonexistent cart item: ${missingBody}`);
  assert.deepEqual(
    await requestJson("/cart", { headers }), cartBefore,
    "DELETE of a nonexistent item must leave the existing cart unchanged",
  );

  const noContentType = { authorization: headers.authorization, origin };
  await preflightAndDelete(cartPath, noContentType);
  assert.deepEqual((await requestJson("/cart", { headers })).items, []);
  await preflightAndDelete("/favorites/p-001", noContentType);
  assert.deepEqual((await requestJson("/favorites", { headers })).favorites, []);

  const repeated = await fetch(`${api}/favorites/p-001`, {
    method: "DELETE",
    headers,
    signal: AbortSignal.timeout(5_000),
  });
  const repeatedBody = await repeated.text();
  assert.ok(
    repeated.ok || repeated.status === 404,
    `Repeated favorite DELETE must succeed or report not found: ${repeated.status} ${repeatedBody}`,
  );
  assert.deepEqual((await requestJson("/favorites", { headers })).favorites, []);
});

test("POST cart still rejects empty, malformed, and prototype-poisoning JSON bodies", async (t) => {
  await startApi(t);
  const headers = await registerShopper();

  for (const [label, body] of [
    ["empty", undefined],
    ["malformed", '{"personaId":"p-001",'],
    ["prototype-poisoning", '{"__proto__":{"x":1},"personaId":"p-001","quantity":1}'],
  ] as const) {
    const response = await fetch(`${api}/cart`, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(5_000),
    });
    const responseBody = await response.text();
    assert.equal(response.status, 400, `POST /cart with ${label} JSON: ${responseBody}`);
    assert.deepEqual(
      (await requestJson("/cart", { headers })).items, [],
      `rejected ${label} JSON must not change the cart`,
    );
  }
});
