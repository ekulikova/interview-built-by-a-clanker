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

type PersonaDetail = PersonaSummary & { tier: string; specialty: string };

test("GET /personas with minPrice equal to maxPrice returns exactly the personas at that price", async (t) => {
  const app = await createPersonaApp(t);
  const catalog = await listPersonas(app);
  const prices = catalog.map((p) => p.price);
  const sharedPrice = prices.find((price, i) => prices.indexOf(price) !== i);
  assert.ok(sharedPrice !== undefined, "catalog must contain two personas with the same price");
  const expected = catalog.filter((p) => p.price === sharedPrice);

  const filtered = await listPersonas(app, `?minPrice=${sharedPrice}&maxPrice=${sharedPrice}`);
  assert.deepEqual(ids(filtered), ids(expected));
  assert.ok(filtered.length >= 2);
});

test("GET /personas with minPrice greater than maxPrice returns an empty list", async (t) => {
  const app = await createPersonaApp(t);
  const filtered = await listPersonas(app, "?minPrice=60&maxPrice=40");
  assert.deepEqual(filtered, []);
});

test("GET /personas?minPrice at the catalog extremes returns everything or only the top price", async (t) => {
  const app = await createPersonaApp(t);
  const catalog = await listPersonas(app);
  const prices = catalog.map((p) => p.price);
  const cheapest = Math.min(...prices);
  const priciest = Math.max(...prices);

  assert.deepEqual(ids(await listPersonas(app, `?minPrice=${cheapest}`)), ids(catalog));
  assert.deepEqual(
    ids(await listPersonas(app, `?minPrice=${priciest}`)),
    ids(catalog.filter((p) => p.price === priciest)),
  );
  assert.deepEqual(await listPersonas(app, `?minPrice=${priciest + 0.01}`), []);
});

test("GET /personas?minPrice combines with tier and price-asc sort", async (t) => {
  const app = await createPersonaApp(t);
  const catalog = (await listPersonas(app)) as PersonaDetail[];
  const minPrice = 50;
  const tier = catalog.find((p) => p.price >= minPrice)!.tier;
  const expected = catalog
    .filter((p) => p.tier === tier && p.price >= minPrice)
    .map((p) => p.price)
    .sort((a, b) => a - b);

  const filtered = await listPersonas(
    app,
    `?tier=${encodeURIComponent(tier)}&minPrice=${minPrice}&sort=price-asc`,
  );
  assert.ok(filtered.length > 0);
  assert.deepEqual(
    filtered.map((p) => p.price),
    expected,
  );
});
