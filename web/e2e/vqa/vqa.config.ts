import { defineConfig } from '@playwright/test';

import base from '../../playwright.config';

// Visual QA captures only (never in the default run): npx playwright test -c e2e/vqa/vqa.config.ts
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: /\.vqa\.ts$/,
  testIgnore: [],
  retries: 0,
});
