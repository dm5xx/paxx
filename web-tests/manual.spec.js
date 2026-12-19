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

// Three amplifiers (two SPE Expert, one RF-KIT) on the multi server (web-tests/serve-multi.js, port 3103).
test('three amplifier view boxes screenshot for the manual', async ({ page }) => {
  await page.goto('http://127.0.0.1:3103/');
  await expect(page.locator('#live')).toHaveText('live');
  await expect(page.locator('.amp-box')).toHaveCount(3);
  await expect(page.locator('#combiner-status')).toContainText('each amplifier on its own');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(__dirname, '..', 'docs', 'manual', 'img', 'panel-3-amplifiers.png'), fullPage: true });
});
