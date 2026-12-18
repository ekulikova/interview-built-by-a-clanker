import { defineConfig, devices } from "@playwright/test";

// The web dev server port can be overridden so parallel worktrees don't collide
// with the default Vite port. Specs mock the API at the network boundary, so no
// API server is required.
const port = Number(process.env.WEB_PORT ?? 5173);
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  reporter: "list",
  forbidOnly: !!process.env.CI,
  retries: 0,
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec vite --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: true,
  },
});
