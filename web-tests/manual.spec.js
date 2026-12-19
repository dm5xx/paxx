'use strict';
const path = require('node:path');
const { test, expect } = require('@playwright/test');

// Manual screenshot: a fresh server with the simulated amplifier, switched to operate.
test('panel screenshot for the manual', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('[data-key="operate"]');
  await expect(page.locator('.lcd-mode-text')).toHaveText('Operate');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(__dirname, '..', 'docs', 'manual', 'img', 'panel.png'), fullPage: true });
});
