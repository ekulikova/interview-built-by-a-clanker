import { expect, test, type Page } from "@playwright/test";

// Seam: browse controls -> URL/network boundary -> visible persona cards.
const API = "http://localhost:3001";
const catalog = [
  {
    id: "sentinel",
    name: "Security Sentinel",
    specialty: "Engineering",
    tier: "Pro",
    price: 60,
    description: "Protects applications.",
    capabilities: ["Code review"],
  },
  {
    id: "scout",
    name: "Secure Scout",
    specialty: "Engineering",
    tier: "Pro",
    price: 20,
    description: "Reviews applications.",
    capabilities: ["Security"],
  },
  {
    id: "apprentice",
    name: "Audit Apprentice",
    specialty: "Engineering",
    tier: "Starter",
    price: 10,
    description: "Performs security audits.",
    capabilities: ["Auditing"],
  },
  {
    id: "analyst",
    name: "Threat Analyst",
    specialty: "Security",
    tier: "Pro",
    price: 40,
    description: "Investigates security threats.",
    capabilities: ["Threat analysis"],
  },
  {
    id: "painter",
    name: "Pixel Painter",
    specialty: "Design",
    tier: "Starter",
    price: 30,
    description: "Designs interfaces.",
    capabilities: ["Illustration"],
  },
  {
    id: "builder",
    name: "Build Buddy",
    specialty: "Engineering",
    tier: "Pro",
    price: 50,
    description: "Builds applications.",
    capabilities: ["Build automation"],
  },
].map((persona, index) => ({
  ...persona,
  tagline: persona.description,
  avatarUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
  rating: 5 - index * 0.1,
  reviewCount: 1,
}));

async function mockBrowseApi(page: Page) {
  const queries: Record<string, string>[] = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET, OPTIONS",
  };
  await page.addInitScript(() => localStorage.removeItem("auth_token"));
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: cors });
    }
    if (url.pathname === "/auth/me") {
      return route.fulfill({ status: 401, headers: cors, json: { error: "Unauthorized" } });
    }
    if (url.pathname === "/cart") {
      return route.fulfill({ headers: cors, json: { items: [], total: 0 } });
    }
    if (url.pathname === "/favorites") {
      return route.fulfill({ headers: cors, json: [] });
    }
    if (url.pathname === "/personas" && request.method() === "GET") {
      const params = url.searchParams;
      queries.push(Object.fromEntries(params));
      const q = (params.get("q") ?? "").toLowerCase();
      const results = catalog.filter((persona) =>
        (!q || [persona.name, persona.description, ...persona.capabilities]
          .some((value) => value.toLowerCase().includes(q))) &&
        (!params.get("specialty") || persona.specialty === params.get("specialty")) &&
        (!params.get("tier") || persona.tier === params.get("tier")) &&
        (!params.has("minPrice") || persona.price >= Number(params.get("minPrice"))) &&
        (!params.has("maxPrice") || persona.price <= Number(params.get("maxPrice"))),
      );
      switch (params.get("sort")) {
        case "price-asc":
          results.sort((a, b) => a.price - b.price);
          break;
        case "price-desc":
          results.sort((a, b) => b.price - a.price);
          break;
        case "name-asc":
          results.sort((a, b) => a.name.localeCompare(b.name));
          break;
        default:
          results.sort((a, b) => b.rating - a.rating);
      }
      return route.fulfill({ headers: cors, json: results });
    }
    return route.fulfill({ status: 404, headers: cors, json: { error: "Not found" } });
  });
  return queries;
}

test("search, specialty, tier, sort, and clearing update the visible persona results", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  const queries = await mockBrowseApi(page);
  await page.goto("/");

  const cards = page.getByRole("link").filter({ has: page.getByRole("heading", { level: 3 }) });
  const names = cards.getByRole("heading", { level: 3 });
  const fullList = [
    "Security Sentinel", "Secure Scout", "Audit Apprentice",
    "Threat Analyst", "Pixel Painter", "Build Buddy",
  ];
  await expect(names).toHaveText(fullList);
  await expect(cards).toHaveCount(6);
  expect(queries).toEqual([{}]);

  const search = page.getByPlaceholder("Search personas by name, capability, or description...");
  const specialty = page.getByRole("button", { name: "Engineering", exact: true });
  const tier = page.getByRole("button", { name: "Pro", exact: true });
  const sort = page.getByRole("combobox");

  async function change(
    label: string,
    action: () => Promise<unknown>,
    query: Record<string, string>,
    expectedNames: string[],
  ) {
    await test.step(label, async () => {
      await action();
      // URL assertion also waits for the search debounce; no fixed sleeps.
      await expect(page).toHaveURL((url) =>
        JSON.stringify(Object.fromEntries([...url.searchParams].sort())) ===
        JSON.stringify(Object.fromEntries(Object.entries(query).sort())),
      );
      // Soft assertions exercise every control even when the first grid stays stale.
      await expect.soft(names, `${label}: visible cards must match the selected criteria`)
        .toHaveText(expectedNames);
      for (const card of await cards.all()) {
        await expect.soft(card, `${label}: rendered cards must be visible`).toBeVisible();
      }
      // Every filter combination must have been requested from the API. A return
      // to an already-fetched combination (e.g. the unfiltered list) may be served
      // from the client cache, so only require that the query was sent at some point.
      await expect.soft.poll(() => queries, {
        message: `${label}: GET /personas must receive the current query`,
      })
        .toContainEqual(query);
    });
  }

  await change("search security", () => search.fill("security"), { q: "security" }, [
    "Security Sentinel", "Secure Scout", "Audit Apprentice", "Threat Analyst",
  ]);
  await change("select Engineering specialty", () => specialty.click(), {
    q: "security", specialty: "Engineering",
  }, ["Security Sentinel", "Secure Scout", "Audit Apprentice"]);
  await change("select Pro tier", () => tier.click(), {
    q: "security", specialty: "Engineering", tier: "Pro",
  }, ["Security Sentinel", "Secure Scout"]);
  await change("sort price low to high", () => sort.selectOption({ label: "Price: Low to High" }), {
    q: "security", specialty: "Engineering", tier: "Pro", sort: "price-asc",
  }, ["Secure Scout", "Security Sentinel"]);
  await change("clear search", () => search.fill(""), {
    specialty: "Engineering", tier: "Pro", sort: "price-asc",
  }, ["Secure Scout", "Build Buddy", "Security Sentinel"]);
  await change("clear specialty", () => specialty.click(), {
    tier: "Pro", sort: "price-asc",
  }, ["Secure Scout", "Threat Analyst", "Build Buddy", "Security Sentinel"]);
  await change("clear tier", () => tier.click(), { sort: "price-asc" }, [
    "Audit Apprentice", "Secure Scout", "Pixel Painter",
    "Threat Analyst", "Build Buddy", "Security Sentinel",
  ]);
  await change("clear sort restores full default list", () => sort.selectOption({ label: "Default" }),
    {}, fullList);
  expect(errors, "unexpected page/console errors").toEqual([]);
});

test.describe("browse URL corner cases", () => {
  let errors: string[];

  test.beforeEach(async ({ page }) => {
    errors = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
    });
  });

  test.afterEach(() => {
    expect(errors, "unexpected page/console errors").toEqual([]);
  });

  function personaNames(page: Page) {
    return page.getByRole("link")
      .filter({ has: page.getByRole("heading", { level: 3 }) })
      .getByRole("heading", { level: 3 });
  }

  async function expectQuery(page: Page, query: Record<string, string>) {
    await expect(page).toHaveURL((url) =>
      JSON.stringify(Object.fromEntries([...url.searchParams].sort())) ===
      JSON.stringify(Object.fromEntries(Object.entries(query).sort())),
    );
  }

  test("a direct filtered deep link honors inclusive price bounds and sorting", async ({
    page,
  }) => {
    const queries = await mockBrowseApi(page);
    await page.goto(
      "/?q=security&specialty=Engineering&sort=price-desc&minPrice=10&maxPrice=20",
    );

    await expectQuery(page, {
      q: "security", specialty: "Engineering", sort: "price-desc",
      minPrice: "10", maxPrice: "20",
    });
    // Both endpoints are included; the matching $60 persona must be excluded.
    await expect(personaNames(page)).toHaveText(["Secure Scout", "Audit Apprentice"]);
    expect(queries).toContainEqual({
      q: "security", specialty: "Engineering", sort: "price-desc",
      minPrice: "10", maxPrice: "20",
    });
  });

  test("browser Back and Forward restore results matching each filter URL", async ({
    page,
  }) => {
    await mockBrowseApi(page);
    await page.goto("/?q=security");
    const names = personaNames(page);
    await expect(names).toHaveText([
      "Security Sentinel", "Secure Scout", "Audit Apprentice", "Threat Analyst",
    ]);

    await page.getByRole("button", { name: "Engineering", exact: true }).click();
    await expectQuery(page, { q: "security", specialty: "Engineering" });
    await expect(names).toHaveText(["Security Sentinel", "Secure Scout", "Audit Apprentice"]);

    await page.getByRole("button", { name: "Pro", exact: true }).click();
    await expectQuery(page, { q: "security", specialty: "Engineering", tier: "Pro" });
    await expect(names).toHaveText(["Security Sentinel", "Secure Scout"]);

    await page.goBack();
    await expectQuery(page, { q: "security", specialty: "Engineering" });
    await expect(names).toHaveText(["Security Sentinel", "Secure Scout", "Audit Apprentice"]);

    await page.goBack();
    await expectQuery(page, { q: "security" });
    await expect(names).toHaveText([
      "Security Sentinel", "Secure Scout", "Audit Apprentice", "Threat Analyst",
    ]);

    await page.goForward();
    await expectQuery(page, { q: "security", specialty: "Engineering" });
    await expect(names).toHaveText(["Security Sentinel", "Secure Scout", "Audit Apprentice"]);

    await page.goForward();
    await expectQuery(page, { q: "security", specialty: "Engineering", tier: "Pro" });
    await expect(names).toHaveText(["Security Sentinel", "Secure Scout"]);
  });

  test("a search with no matches shows the empty state and Clear filters restores all personas", async ({
    page,
  }) => {
    await mockBrowseApi(page);
    await page.goto("/");
    const names = personaNames(page);
    const fullList = [
      "Security Sentinel", "Secure Scout", "Audit Apprentice",
      "Threat Analyst", "Pixel Painter", "Build Buddy",
    ];
    await expect(names).toHaveText(fullList);

    await page.getByPlaceholder("Search personas by name, capability, or description...")
      .fill("no-such-persona");
    await expectQuery(page, { q: "no-such-persona" });
    const emptyState = page.getByText("No personas found matching your criteria.", { exact: true });
    await expect(emptyState).toBeVisible();
    await expect(names).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expectQuery(page, {});
    await expect(names).toHaveText(fullList);
    await expect(emptyState).toBeHidden();
    await expect(page.getByPlaceholder("Search personas by name, capability, or description..."))
      .toHaveValue("");
  });

  test("a zero price bound in the URL is sent to the API, not dropped", async ({ page }) => {
    const queries = await mockBrowseApi(page);
    await page.goto("/?maxPrice=0");

    // No persona in the catalog is free, so maxPrice=0 must yield the empty state.
    await expect(
      page.getByText("No personas found matching your criteria.", { exact: true }),
    ).toBeVisible();
    await expect(personaNames(page)).toHaveCount(0);
    expect(queries).toContainEqual({ maxPrice: "0" });
  });
});
