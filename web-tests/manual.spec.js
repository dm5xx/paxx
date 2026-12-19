'use strict';
const path = require('node:path');
const { test, expect } = require('@playwright/test');

// Manual screenshots: `npm run manual` (or the whole Playwright run) writes them into docs/manual/img/.
// Servers: 3102 a single simulated SPE 2K-FA (explicit run); 3104 the demo server with three amplifiers
// (SPE, RF-KIT, SPE, own PGXL ports, clean); 3105 the same with an RF-KIT fault ("High SWR") and 60 W
// forward in standby on the first SPE (the Auto operate "armed" state). See web-tests/serve-demo.js.
test.describe.configure({ mode: 'serial' });

const SHOTS = path.join(__dirname, '..', 'docs', 'manual', 'img');
const DEMO = 'http://127.0.0.1:3104/';
const DEMO_FAULT = 'http://127.0.0.1:3105/';
const DEMO_LIVE = 'http://127.0.0.1:3106/'; // DEMO=operating: all three transmitting, combiner mode on
const box = (page, id) => page.locator(`.amp-box[data-amp="${id}"]`);
const card = (page, titleId) => page.locator(`section[aria-labelledby="${titleId}"]`);

test('single simulated amplifier, switched to operate', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('[data-key="operate"]');
  await expect(page.locator('.lcd-mode-text')).toHaveText('Operate');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOTS, 'panel.png'), fullPage: true });
});

test('three amplifier view boxes (overview)', async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.locator('#live')).toHaveText('live');
  await expect(page.locator('.amp-box')).toHaveCount(3);
  await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Standby');
  await expect(box(page, 'rfkit1').locator('.lcd-mode-text')).toHaveText('Standby');
  await expect(page.locator('#combiner-status')).toContainText('each amplifier on its own');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOTS, 'panel-3-amplifiers.png'), fullPage: true });
});

test('SPE Expert box close-up', async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.locator('#live')).toHaveText('live');
  await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Standby');
  await expect(box(page, 'spe1').locator('[data-meter="level"] .tile-value')).toHaveText('LOW');
  await page.waitForTimeout(150);
  await box(page, 'spe1').screenshot({ path: path.join(SHOTS, 'spe-panel.png') });
});

test('RF-KIT box close-up', async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.locator('#live')).toHaveText('live');
  await expect(box(page, 'rfkit1').locator('[data-cell="FREQ"] .lcd-cell-value')).toHaveText('14.200 MHz');
  await expect(box(page, 'rfkit1').locator('[data-cell="ATU"] .lcd-cell-value')).toHaveText('Active');
  await page.waitForTimeout(150);
  await box(page, 'rfkit1').screenshot({ path: path.join(SHOTS, 'rfkit-panel.png') });
});

test('Settings tab: three amplifiers, one PGXL port each', async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('#tab-settings');
  await expect(page.locator('#view-settings')).toBeVisible();
  await expect(page.locator('.amp-row')).toHaveCount(3);
  await expect(page.locator('#pgxl-status')).toContainText('19008');
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOTS, 'settings-tab.png'), fullPage: true });
});

test('activity entries with confirmed, accepted and failed outcomes', async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.locator('#live')).toHaveText('live');
  // SPE: operate, power level from the tile, a panel key (echo only -> accepted)
  await box(page, 'spe1').locator('[data-key="operate"]').click();
  await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Operate');
  await box(page, 'spe1').locator('[data-level="MID"]').click();
  await expect(box(page, 'spe1').locator('[data-meter="level"] .tile-value')).toHaveText('MID');
  await box(page, 'spe1').locator('[data-key="l-up"]').click();
  await expect(page.locator('#activity .activity-row').first().locator('.chip')).toHaveText('accepted');
  // RF-KIT: antenna select (confirmed), a disabled antenna (409 -> failed), error reset (two clicks)
  await box(page, 'rfkit1').locator('[data-key="ant-2"]').click();
  await expect(box(page, 'rfkit1').locator('[data-cell="ANT"] .lcd-cell-value')).toHaveText('2');
  await box(page, 'rfkit1').locator('[data-key="ant-4"]').click(); // antenna 4 is disabled in the simulator
  await expect(page.locator('#activity .activity-row').first().locator('.chip')).toHaveText('failed');
  await expect(page.locator('#activity .activity-row').first()).toContainText('antenna is disabled');
  await box(page, 'rfkit1').locator('[data-key="reset"]').click();
  await box(page, 'rfkit1').locator('[data-key="reset"]').click();
  await expect(page.locator('#activity .activity-row').first().locator('.chip')).toHaveText('confirmed');
  await expect(page.locator('#activity .activity-row')).toHaveCount(6);
  await page.waitForTimeout(150);
  await card(page, 'activity-title').screenshot({ path: path.join(SHOTS, 'activity.png') });
});

test('Combiner mode on: operate and power level on all; Global settings card', async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('#btn-combiner');
  await expect(page.locator('#btn-combiner')).toHaveClass(/is-active/);
  await expect(page.locator('#combiner-status')).toContainText('act on all amplifiers');
  // operate on the second SPE switches every amplifier (the RF-KIT too)
  await box(page, 'spe2').locator('[data-key="operate"]').click();
  await expect(box(page, 'spe2').locator('.lcd-mode-text')).toHaveText('Operate');
  await expect(box(page, 'rfkit1').locator('.lcd-mode-text')).toHaveText('Operate');
  // the clicked level wins on every amplifier that has power levels
  await box(page, 'spe2').locator('[data-level="HIGH"]').click();
  await expect(box(page, 'spe1').locator('[data-meter="level"] .tile-value')).toHaveText('HIGH');
  await expect(box(page, 'spe2').locator('[data-meter="level"] .tile-value')).toHaveText('HIGH');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOTS, 'combiner-mode-on.png'), fullPage: true });
  // Global settings card with both switches on
  await page.click('#btn-auto-operate');
  await expect(page.locator('#auto-operate-status')).toContainText('watches for RF');
  await page.waitForTimeout(150);
  await card(page, 'global-title').screenshot({ path: path.join(SHOTS, 'global-settings.png') });
  // Settings tab while combiner mode is on: one PGXL endpoint for the group
  await page.click('#tab-settings');
  await expect(page.locator('#pgxl-status')).toContainText('(combiner)');
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOTS, 'settings-tab-combiner.png'), fullPage: true });
});

test('RF-KIT fault: Conditions line and highlighted RESET key', async ({ page }) => {
  await page.goto(DEMO_FAULT);
  await expect(page.locator('#live')).toHaveText('live');
  await expect(page.locator('#conditions .cond-row').nth(1)).toContainText('High SWR');
  await expect(box(page, 'rfkit1').locator('[data-key="reset"]')).toHaveClass(/is-active/);
  await page.waitForTimeout(150);
  await card(page, 'conditions-title').screenshot({ path: path.join(SHOTS, 'conditions-fault.png') });
  await box(page, 'rfkit1').screenshot({ path: path.join(SHOTS, 'rfkit-panel-fault.png') });
});

test('Auto operate armed: RF in standby waits for the power to end', async ({ page }) => {
  await page.goto(DEMO_FAULT);
  await expect(page.locator('#live')).toHaveText('live');
  await expect(box(page, 'spe1').locator('[data-meter="fwd"] .tile-value')).toHaveText('60 W');
  await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Standby');
  await page.click('#btn-auto-operate');
  await expect(page.locator('#btn-auto-operate')).toHaveClass(/is-armed/);
  await expect(page.locator('#auto-operate-status')).toContainText('waiting for the power to end');
  await page.waitForTimeout(150);
  await card(page, 'global-title').screenshot({ path: path.join(SHOTS, 'auto-operate-armed.png') });
});

test('operating state: three amplifiers transmitting with live meters and combiner mode on', async ({ page }) => {
  await page.goto(DEMO_LIVE);
  await expect(page.locator('#live')).toHaveText('live');
  // the SPE amplifiers are in operate and transmitting (TX LED, live meters), the RF-KIT is in operate
  await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Transmit');
  await expect(box(page, 'spe1').locator('[data-meter="fwd"] .tile-value')).toHaveText('850 W');
  await expect(box(page, 'spe1').locator('[data-meter="swr"] .tile-value')).toHaveText('1.25');
  await expect(box(page, 'spe1').locator('[data-led="tx"]')).toHaveClass(/is-on/);
  await expect(box(page, 'spe2').locator('[data-meter="fwd"] .tile-value')).toHaveText('820 W');
  await expect(box(page, 'rfkit1').locator('[data-meter="fwd"] .tile-value')).toHaveText('600 W');
  await expect(page.locator('#btn-combiner')).toHaveClass(/is-active/);
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOTS, 'panel-3-amplifiers-operating.png'), fullPage: true });
  await box(page, 'spe1').screenshot({ path: path.join(SHOTS, 'spe-panel-operating.png') });
  await box(page, 'rfkit1').screenshot({ path: path.join(SHOTS, 'rfkit-panel-operating.png') });
});

