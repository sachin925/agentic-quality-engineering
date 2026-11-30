import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.PORT ?? 3000);
// Lets this repo reuse a pre-installed Chromium (e.g. in a cloud sandbox) without `playwright install`.
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: './tests',
  // Agent-generated suites (tests/<STORY-KEY>/) are run artifacts tied to the app version they were
  // generated or healed against. They run only when asked for (the pipeline and CI set QA_INCLUDE_GENERATED=1).
  testIgnore: process.env.QA_INCLUDE_GENERATED ? [] : [/[A-Z][A-Z0-9]+-\d+\//, /EVAL-[A-Z]+\//],
  timeout: 15_000,
  // Playwright's own scratch output. test-results/ is reserved for committed QA artifacts per story.
  outputDir: '.pw-output/artifacts',
  expect: { timeout: 3_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
    ['junit', { outputFile: '.pw-output/junit.xml' }],
    ['json', { outputFile: '.pw-output/results.json' }],
  ],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } } }],
  webServer: {
    command: 'node app/server.mjs',
    url: `http://localhost:${PORT}/api/config`,
    reuseExistingServer: !process.env.CI,
    env: { PORT: String(PORT), BUG: process.env.BUG ?? '' },
  },
});
