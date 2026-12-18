import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { personaRoutes } from "../src/routes/personas.js";

type PersonaSummary = { id: string; price: number };

async function createPersonaApp(t: test.TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(personaRoutes);
  return app;
}

type PersonaApp = Awaited<ReturnType<typeof createPersonaApp>>;

async function listPersonas(app: PersonaApp, query = ""): Promise<PersonaSummary[]> {
  const response = await app.inject({ method: "GET", url: `/personas${query}` });
  assert.equal(response.statusCode, 200, response.body);
  return response.json();
}

function ids(personas: PersonaSummary[]) {
  return personas.map((p) => p.id).sort();
}

test("GET /personas?minPrice returns only personas priced at or above the lower bound", async (t) => {
  const app = await createPersonaApp(t);
  const catalog = await listPersonas(app);
  const minPrice = 50;
  const expected = catalog.filter((p) => p.price >= minPrice);
  assert.ok(expected.length > 0, "catalog must contain personas priced at or above 50");
  assert.ok(
    catalog.some((p) => p.price < minPrice),
    "catalog must contain personas priced below 50 so the filter is meaningful",
  );

  const filtered = await listPersonas(app, `?minPrice=${minPrice}`);
  assert.deepEqual(ids(filtered), ids(expected));
  for (const persona of filtered) {
    assert.ok(
      persona.price >= minPrice,
      `${persona.id} costs ${persona.price}, below minPrice=${minPrice}`,
    );
  }
});

test("GET /personas?minPrice is inclusive of a persona priced exactly at the bound", async (t) => {
  const app = await createPersonaApp(t);
  const catalog = await listPersonas(app);
  const cheapest = Math.min(...catalog.map((p) => p.price));
  const boundary = Math.min(...catalog.map((p) => p.price).filter((price) => price > cheapest));
  const expected = catalog.filter((p) => p.price >= boundary);

  const filtered = await listPersonas(app, `?minPrice=${boundary}`);
  assert.deepEqual(ids(filtered), ids(expected));
  assert.ok(
    filtered.some((p) => p.price === boundary),
    `a persona priced exactly ${boundary} must be included by minPrice=${boundary}`,
  );
});

test("GET /personas with minPrice and maxPrice returns the personas inside the range", async (t) => {
  const app = await createPersonaApp(t);
  const catalog = await listPersonas(app);
  const minPrice = 40;
  const maxPrice = 60;
  const expected = catalog.filter((p) => p.price >= minPrice && p.price <= maxPrice);
  assert.ok(expected.length > 0, "catalog must contain personas priced between 40 and 60");

  const filtered = await listPersonas(app, `?minPrice=${minPrice}&maxPrice=${maxPrice}`);
  assert.deepEqual(ids(filtered), ids(expected));
});
