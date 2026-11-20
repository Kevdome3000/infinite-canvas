import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './__tests__/browser',
  testMatch: '*.spec.ts',
  // These suites target retired core/lesson packages. Their consumed-engine
  // equivalents remain in ecs-text-path and ecs-dash-rendering.
  testIgnore: [
    'touch-webkit.spec.ts',
    'isometric-touch-webkit.spec.ts',
    '**/text-path.spec.ts',
    '**/dash-rendering.spec.ts',
    // Reference-only comparisons require the intentionally retired Core package.
    '**/core-path-instances.spec.ts',
    '**/core-text-lifetime.spec.ts',
    '**/path-instancing-demo.spec.ts',
  ],
  outputDir: '.test-results/browser',
  timeout: 30000,
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4175',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
      ],
    },
  },
  webServer: {
    command: 'npm run dev:browser-tests',
    url: 'http://127.0.0.1:4175',
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
});
