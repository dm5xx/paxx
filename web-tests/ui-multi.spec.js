'use strict';
const { test, expect } = require('@playwright/test');

// Three amplifiers on one server (web-tests/serve-multi.js): two SPE Expert 2K-FA and one RF-KIT RF2K-S.
// The tests share that server and run in order (serial).
test.describe.configure({ mode: 'serial' });

const box = (page, id) => page.locator(`.amp-box[data-amp="${id}"]`);

test('every amplifier gets its own view box (panel, meters); Global settings replaces the Meters card', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await expect(page.locator('#device-name')).toHaveText('3 amplifiers');
  await expect(page.locator('#device-sub')).toHaveText('3 of 3 connected');
  await expect(page.locator('#amp-boxes .amp-box')).toHaveCount(3);
  // the boxes are stacked in config order, each headed by model and port / host
  const ids = await page.locator('#amp-boxes .amp-box').evaluateAll((els) => els.map((e) => e.dataset.amp));
  expect(ids).toEqual(['spe1', 'rfkit1', 'spe2']);
  await expect(box(page, 'spe1').locator('.card-title')).toHaveText('SPE EXPERT 2K-FA');
  await expect(box(page, 'spe1').locator('.card-meta')).toHaveText('COM3');
  await expect(box(page, 'rfkit1').locator('.card-title')).toHaveText('RF-KIT RF2K-S');
  await expect(box(page, 'rfkit1').locator('.card-meta')).toHaveText('rfkit.local:8080');
  await expect(box(page, 'spe2').locator('.card-meta')).toHaveText('COM4');

  // the SPE panel plus its own meters inside the box
  await expect(box(page, 'spe1').locator('[data-cell="BAND"] .lcd-cell-value')).toHaveText('160 m');
  await expect(box(page, 'spe1').locator('[data-meter="level"] .tile-value')).toHaveText('LOW');
  await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Standby');
  // the RF-KIT box shows its REST readings: band, frequency, antenna, ATU, temperature
  await expect(box(page, 'rfkit1').locator('.lcd-mode-text')).toHaveText('Standby');
  await expect(box(page, 'rfkit1').locator('[data-cell="BAND"] .lcd-cell-value')).toHaveText('20 m');
  await expect(box(page, 'rfkit1').locator('[data-cell="FREQ"] .lcd-cell-value')).toHaveText('14.200 MHz');
  await expect(box(page, 'rfkit1').locator('[data-cell="ANT"] .lcd-cell-value')).toHaveText('1');
  await expect(box(page, 'rfkit1').locator('[data-cell="ATU"] .lcd-cell-value')).toHaveText('Active');
  await expect(box(page, 'rfkit1').locator('[data-key="ant-1"]')).toHaveClass(/is-active/);
  await expect(box(page, 'rfkit1').locator('[data-key="tune"]')).toBeDisabled(); // stock REST server: no tune route
  await expect(box(page, 'rfkit1').locator('[data-key="reset"]')).toBeEnabled();
  await expect(box(page, 'rfkit1').locator('[data-meter="level"] .tile-value')).toHaveText('-');
  await expect(box(page, 'rfkit1').locator('[data-level="LOW"]')).toBeDisabled(); // no power levels in the API

  // no Meters card any more: the two global switches live in "Global settings"
  await expect(page.locator('#meters-title')).toHaveCount(0);
  await expect(page.locator('#global-title')).toHaveText('Global settings');
  await expect(page.locator('#btn-auto-operate')).toBeVisible();
  await expect(page.locator('#btn-combiner')).toBeEnabled();
  await expect(page.locator('#combiner-status')).toHaveText('off - each amplifier on its own (own PGXL endpoint)');

  // conditions: one line per amplifier
  const rows = page.locator('#conditions .cond-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('SPE one (COM3) \u00b7 no warnings, no alarms');
  await expect(rows.nth(1)).toContainText('RF-KIT (rfkit.local) \u00b7 no warnings, no alarms');
  await expect(rows.nth(2)).toContainText('SPE two (COM4) \u00b7 no warnings, no alarms');
});

test('each box is controlled on its own and the activity names the amplifier', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await box(page, 'spe2').locator('[data-key="operate"]').click();
  await expect(box(page, 'spe2').locator('.lcd-mode-text')).toHaveText('Operate');
  await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Standby'); // untouched
  let row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('SPE two (COM4) \u00b7 Operate');
  await expect(row.locator('.chip')).toHaveText('confirmed');

  await box(page, 'spe2').locator('[data-level="HIGH"]').click();
  await expect(box(page, 'spe2').locator('[data-meter="level"] .tile-value')).toHaveText('HIGH');
  await expect(box(page, 'spe1').locator('[data-meter="level"] .tile-value')).toHaveText('LOW');
  row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('SPE two (COM4) \u00b7 Power level HIGH');
  await expect(row.locator('.chip')).toHaveText('confirmed');
});

test('Combiner mode: operate and power level act on all; the RF-KIT joins operate only', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('#btn-combiner');
  await expect(page.locator('#btn-combiner')).toHaveClass(/is-active/);
  await expect(page.locator('#combiner-status')).toContainText('act on all amplifiers');
  await box(page, 'spe1').locator('[data-key="operate"]').click();
  await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Operate');
  await expect(box(page, 'spe2').locator('.lcd-mode-text')).toHaveText('Operate');
  await expect(box(page, 'rfkit1').locator('.lcd-mode-text')).toHaveText('Operate'); // synced to the RF-KIT too
  // the clicked power level wins on every amplifier that has power levels
  await box(page, 'spe1').locator('[data-level="MID"]').click();
  await expect(box(page, 'spe1').locator('[data-meter="level"] .tile-value')).toHaveText('MID');
  await expect(box(page, 'spe2').locator('[data-meter="level"] .tile-value')).toHaveText('MID');
  await expect(box(page, 'rfkit1').locator('[data-meter="level"] .tile-value')).toHaveText('-');
  // off again
  await page.click('#btn-combiner');
  await expect(page.locator('#btn-combiner')).not.toHaveClass(/is-active/);
  await expect(page.locator('#combiner-status')).toContainText('each amplifier on its own');
});

test('the RF-KIT box has its own keys: antenna select and error reset', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await box(page, 'rfkit1').locator('[data-key="ant-2"]').click();
  await expect(box(page, 'rfkit1').locator('[data-cell="ANT"] .lcd-cell-value')).toHaveText('2');
  await expect(box(page, 'rfkit1').locator('[data-key="ant-2"]')).toHaveClass(/is-active/);
  await expect(box(page, 'rfkit1').locator('[data-key="ant-1"]')).not.toHaveClass(/is-active/);
  let row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('RF-KIT (rfkit.local) \u00b7 Antenna 2');
  await expect(row.locator('.chip')).toHaveText('confirmed');
  // RESET asks for a second click, then the amplifier confirms the (already empty) error state
  await box(page, 'rfkit1').locator('[data-key="reset"]').click();
  await expect(box(page, 'rfkit1').locator('.hint')).toContainText('click again within 3 seconds');
  await box(page, 'rfkit1').locator('[data-key="reset"]').click();
  row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('RF-KIT (rfkit.local) \u00b7 Error reset');
  await expect(row.locator('.chip')).toHaveText('confirmed');
});

test('the Settings tab lists the three amplifiers with type and their own PGXL port', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  await page.click('#tab-settings');
  await expect(page.locator('#view-settings')).toBeVisible();
  await expect(page.locator('#settings-meta')).toHaveText('saved in config.json');
  await expect(page.locator('#cfg-combined')).toHaveCount(0);
  await expect(page.locator('#cfg-pgxl-port')).toHaveCount(0); // the port is per amplifier now
  await expect(page.locator('.amp-row')).toHaveCount(3);
  await expect(page.locator('.amp-row').nth(0).locator('[data-role="kind"]')).toHaveValue('spe-serial');
  await expect(page.locator('.amp-row').nth(0).locator('input.pgxl-port')).toHaveValue('9008');
  // SPE one has a remote-on line (Remote ON ticked), SPE two has none
  await expect(page.locator('.amp-row').nth(0).locator('input.remote-on')).toBeChecked();
  await expect(page.locator('.amp-row').nth(2).locator('input.remote-on')).not.toBeChecked();
  await expect(page.locator('.amp-row').nth(1).locator('[data-role="kind"]')).toHaveValue('rfkit-rest');
  await expect(page.locator('.amp-row').nth(1).locator('input.host')).toHaveValue('rfkit.local');
  await expect(page.locator('.amp-row').nth(1).locator('input.http-port')).toHaveValue('8080');
  await expect(page.locator('.amp-row').nth(2).locator('input.pgxl-port')).toHaveValue('9010');
  await expect(page.locator('#pgxl-status')).toHaveText('disabled'); // PGXL endpoints off in this run
  await page.click('#tab-panel');
  await expect(page.locator('#view-panel')).toBeVisible();
  await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Operate');
});

test('remote-on: ON and OPERATE stay usable while the amplifier is off and wake it', async ({ page }) => {
  test.setTimeout(60000);
  const WOKEN = { timeout: 15000 }; // the driver waits for a status, pulses the remote-on line and waits again
  await page.goto('/');
  await expect(page.locator('#live')).toHaveText('live');
  // only the amplifier with a remote-on line offers ON
  await expect(box(page, 'spe1').locator('[data-key="on"]')).toBeEnabled();
  await expect(box(page, 'spe2').locator('[data-key="on"]')).toBeDisabled();
  // switch SPE one off: the amplifier goes silent and its box shows offline
  await box(page, 'spe1').locator('[data-key="off"]').click();
  await expect(page.locator('#conditions .cond-row').nth(0)).toHaveClass(/is-offline/);
  // while offline the other keys are greyed out - ON and OPERATE stay usable (remote-on line configured)
  await expect(box(page, 'spe1').locator('[data-key="band-up"]')).toBeDisabled();
  await expect(box(page, 'spe1').locator('[data-key="on"]')).toBeEnabled();
  await expect(box(page, 'spe1').locator('[data-key="on"]')).toHaveAttribute('title', /pulse wakes it/);
  await expect(box(page, 'spe1').locator('[data-key="operate"]')).toBeEnabled();
  // ON: the remote-on pulse wakes the amplifier (accepted first, confirmed when a status answers)
  await box(page, 'spe1').locator('[data-key="on"]').click();
  await expect(page.locator('#conditions .cond-row').nth(0)).not.toHaveClass(/is-offline/, WOKEN);
  let row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('SPE one (COM3) \u00b7 Switch on');
  await expect(row.locator('.chip')).toHaveText('confirmed', WOKEN);
  // put it into standby, switch it off again and press OPERATE: it wakes and switches to operate
  if ((await box(page, 'spe1').locator('.lcd-mode-text').textContent()) === 'Operate') {
    await box(page, 'spe1').locator('[data-key="operate"]').click();
    await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Standby');
  }
  await box(page, 'spe1').locator('[data-key="off"]').click();
  await expect(page.locator('#conditions .cond-row').nth(0)).toHaveClass(/is-offline/);
  await box(page, 'spe1').locator('[data-key="operate"]').click();
  await expect(page.locator('#conditions .cond-row').nth(0)).not.toHaveClass(/is-offline/, WOKEN);
  await expect(box(page, 'spe1').locator('.lcd-mode-text')).toHaveText('Operate');
  row = page.locator('#activity .activity-row').first();
  await expect(row).toContainText('SPE one (COM3) \u00b7 Operate');
  await expect(row.locator('.chip')).toHaveText('confirmed', WOKEN);
});
