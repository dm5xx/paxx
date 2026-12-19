'use strict';
const { test, expect } = require('@playwright/test');

// The tests share one server with the simulated SPE 2K-FA and run in order (serial).
test.describe.configure({ mode: 'serial' });

test('shows one view box with the SPE EXPERT 2K-FA panel, its meters and the global switches', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Paxx');
  await expect(page.locator('#live')).toHaveText('live');
  await expect(page.locator('#device-name')).toHaveText('SPE EXPERT 2K-FA');
  await expect(page.locator('#device-sub')).toHaveText('connected \u00b7 Simulator');
  // one view box per amplifier: head with model and port (the simulator has none), panel, hint, meters
  await expect(page.locator('#amp-boxes .amp-box')).toHaveCount(1);
  await expect(page.locator('.amp-box .card-title')).toHaveText('SPE EXPERT 2K-FA');
  await expect(page.locator('.amp-box .card-meta')).toHaveText('simulator');
  await expect(page.locator('.lcd-mode-text')).toHaveText('Standby');
  await expect(page.locator('[data-cell="BAND"] .lcd-cell-value')).toHaveText('160 m');
  await expect(page.locator('[data-cell="TEMP"] .lcd-cell-value')).toHaveText('33\u00b0C');
  await expect(page.locator('[data-key="operate"]')).toBeEnabled();
  await expect(page.locator('[data-key="on"]')).toBeEnabled(); // remote-on line on by default (SPE power-on pulse)
  await expect(page.locator('[data-key="display"]')).toBeEnabled(); // key.press bound
  await expect(page.locator('[data-key="l-up"]')).toBeEnabled(); // tuner.step bound
  await expect(page.locator('[data-led="op"]')).not.toHaveClass(/is-on/);
  // the meters live inside the amplifier's box now (no Meters card any more)
  await expect(page.locator('#meter-tiles')).toHaveCount(0);
  await expect(page.locator('.amp-box [data-meter="fwd"] .tile-value')).toHaveText('0 W');
  await expect(page.locator('.amp-box [data-meter="level"] .tile-value')).toHaveText('LOW');
  // Global settings card: Auto operate and Combiner mode (needs two amplifiers)
  await expect(page.locator('#btn-auto-operate')).toBeVisible();
  await expect(page.locator('#btn-combiner')).toBeDisabled();
  await expect(page.locator('#combiner-status')).toHaveText('off - needs at least two amplifiers');
  await expect(page.locator('#conditions')).toHaveText('Simulator \u00b7 no warnings, no alarms');
});

test('OPERATE switches to operate: LCD, active key, OP LED and activity', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('[data-key="operate"]');
  await expect(page.locator('.lcd-mode-text')).toHaveText('Operate');
  await expect(page.locator('[data-key="operate"]')).toHaveClass(/is-active/);
  await expect(page.locator('[data-led="op"]')).toHaveClass(/is-on/);
  const row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('Simulator \u00b7 Operate');
  await expect(row.locator('.chip')).toHaveText('confirmed');
});

test('BAND and POWER keys change the LCD and the meter tiles', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('[data-key="band-up"]');
  await expect(page.locator('[data-cell="BAND"] .lcd-cell-value')).toHaveText('80 m');
  await page.click('[data-key="power"]');
  await expect(page.locator('[data-meter="level"] .tile-value')).toHaveText('MID');
});

test('the Power level tile sets LOW / MID / HIGH directly and marks the current level', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('[data-meter="level"] [data-level="HIGH"]');
  await expect(page.locator('[data-meter="level"] .tile-value')).toHaveText('HIGH');
  await expect(page.locator('[data-meter="level"] [data-level="HIGH"]')).toHaveClass(/is-active/);
  const row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('Power level HIGH');
  await expect(row.locator('.chip')).toHaveText('confirmed');
  await page.click('[data-meter="level"] [data-level="LOW"]');
  await expect(page.locator('[data-meter="level"] .tile-value')).toHaveText('LOW');
  await expect(page.locator('[data-meter="level"] [data-level="LOW"]')).toHaveClass(/is-active/);
  await expect(page.locator('[data-meter="level"] [data-level="HIGH"]')).not.toHaveClass(/is-active/);
});

test('the Auto operate switch toggles and shows its state', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await expect(page.locator('#btn-auto-operate')).not.toHaveClass(/is-active/);
  await expect(page.locator('#auto-operate-status')).toHaveText('off');
  await page.click('#btn-auto-operate');
  await expect(page.locator('#btn-auto-operate')).toHaveClass(/is-active/);
  await expect(page.locator('#auto-operate-status')).toContainText('watches for RF');
  await page.click('#btn-auto-operate');
  await expect(page.locator('#btn-auto-operate')).not.toHaveClass(/is-active/);
  await expect(page.locator('#auto-operate-status')).toHaveText('off');
});

test('TUNE needs a second click and reports the STANDBY rule honestly', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('[data-key="tune"]');
  await expect(page.locator('.amp-box .hint')).toContainText('click again within 3 seconds');
  await expect(page.locator('[data-key="tune"]')).toHaveClass(/is-armed/);
  await page.click('[data-key="tune"]');
  const row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('Tune');
  await expect(row.locator('.chip')).toHaveText('failed');
  await expect(row).toContainText('TUNE needs the amplifier in STANDBY');
});

test('back in standby, TUNE is accepted and the command list keeps the history', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('[data-key="operate"]');
  await expect(page.locator('.lcd-mode-text')).toHaveText('Standby');
  await page.click('[data-key="tune"]');
  await page.click('[data-key="tune"]');
  const row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('Tune');
  await expect(row.locator('.chip')).toHaveText('accepted');
  // the list lives in the page, not on the server: this page load sent Operate + Tune
  await expect(page.locator('#activity .activity-row')).toHaveCount(2);
});

test('all front-panel keys are bound: tuner L/C and menu keys answer accepted', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('[data-key="l-up"]');
  let row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('Tune L up');
  await expect(row.locator('.chip')).toHaveText('accepted');
  await page.click('[data-key="c-down"]');
  row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('Tune C down');
  await expect(row.locator('.chip')).toHaveText('accepted');
  await page.click('[data-key="display"]');
  row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('Display');
  await expect(row.locator('.chip')).toHaveText('accepted');
  await page.click('[data-key="cat"]');
  row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('CAT setting');
  await expect(row.locator('.chip')).toHaveText('accepted');
});

test('the Settings tab shows the configuration form (read-only in the test run)', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('#tab-settings');
  await expect(page.locator('#view-settings')).toBeVisible();
  await expect(page.locator('#view-panel')).toBeHidden();
  await expect(page.locator('#settings-meta')).toHaveText('read-only (test run)');
  await expect(page.locator('#btn-save')).toBeDisabled();
  await expect(page.locator('#btn-add-amp')).toBeDisabled();
  await expect(page.locator('#pgxl-status')).toHaveText('disabled');
  // the combined checkbox is gone (Combiner mode is a switch on the panel view); each amplifier has its type
  await expect(page.locator('#cfg-combined')).toHaveCount(0);
  await expect(page.locator('.amp-row')).toHaveCount(0); // explicit run: no stored config to edit
  await expect(page.locator('#cfg-pgxl-port')).toHaveCount(0); // the port is per amplifier now
  await page.click('#tab-panel');
  await expect(page.locator('#view-panel')).toBeVisible();
  await expect(page.locator('.lcd-mode-text')).toHaveText('Standby');
});
