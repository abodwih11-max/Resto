import { defineConfig, devices } from '@playwright/test';

// End-to-end journeys on a phone and a desktop browser. The backend comes from the environment:
//   CI      the real Supabase stack (`supabase start`), see .github/workflows/ci.yml
//   local   scripts/e2e-local.sh (PostgreSQL + tests/support/fake-supabase.ts), for machines
//           without Docker
const port = Number(process.env.E2E_PORT || 3100);
const baseURL = process.env.E2E_BASE_URL || `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    // the browser asks for Arabic, the platform's main language (right-to-left)
    locale: 'ar-PS',
    timezoneId: 'Asia/Hebron',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], locale: 'ar-PS' } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], locale: 'ar-PS', viewport: { width: 1280, height: 900 } } },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `npx next start -H 127.0.0.1 -p ${port}`,
        url: `${baseURL}/login`,
        // never reuse: a server left over from an older build serves pages whose script files
        // no longer exist. To test a server you started yourself, set E2E_BASE_URL instead.
        reuseExistingServer: false,
        timeout: 120_000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
});
