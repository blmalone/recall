import { defineConfig } from "@playwright/test";
const url = new URL(
  process.env.TEST_DATABASE_URL || "postgresql://localhost/missing",
);
if (
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  url.pathname !== "/recall_test"
)
  throw Error("Use a disposable local recall_test database.");
const baseURL = "http://127.0.0.1:3128";
export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 75000,
  expect: { timeout: 15000 },
  use: {
    actionTimeout: 10000,
    baseURL,
    launchOptions: { executablePath: process.env.CHROMIUM },
  },
  webServer: {
    command: "npx next dev --hostname 127.0.0.1 --port 3128",
    url: baseURL,
    reuseExistingServer: false,
    env: {
      APP_URL: baseURL,
      RECALL_LOCAL: "true",
      DATABASE_URL: url.href,
      OPENAI_BASE_URL: "http://127.0.0.1:3130/v1",
      OPENAI_API_KEY: "test-only",
    },
  },
});
