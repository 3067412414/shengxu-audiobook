import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from '../server.mjs';
import { providerFixture, testEnvironment } from './audio-fixture.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dataDir = await mkdtemp(join(tmpdir(), 'shengxu-browser-reader-'));
const provider = providerFixture();
const server = createStudioServer({ env: testEnvironment, dataDir, fetchImpl: provider.fetchImpl });
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await context.newPage(), errors = [], outside = [], badResponses = [], passed = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text()); });
page.on('response', response => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`); });
page.on('request', request => { if (!request.url().startsWith(url) && !request.url().startsWith('blob:') && !request.url().startsWith('data:')) outside.push(request.url()); });
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('shengxu-prototype-v1')));
const seg = async id => (await state()).projects[0].chapters[0].segments.find(s => s.id === id);
const openReader = () => page.getByRole('button', { name: '阅读', exact: true }).click();
const waitQueue = () => page.waitForFunction(() => !JSON.parse(localStorage.getItem('shengxu-prototype-v1')).queue, null, { timeout: 30000 });
try {
  await page.goto(url, { waitUntil: 'networkidle' });
  await openReader();
  assert.equal(await page.locator('.reader-para').count(), 9);
  assert.equal((await page.locator('.reader-para').first().locator('.reader-text').textContent()).trim(), '雾散得比平日更晚。林晚推开旧书店的门，铜铃轻响，惊醒了趴在柜台上的猫。');
  assert.match(await page.locator('.reader-progress').innerText(), /8\s*\/\s*9/);
  assert.equal(await page.locator('.reader-chip.pending').count(), 1);
  assert.equal(provider.calls.length, 0);
  passed.push('reading page shows the whole chapter as continuous original text with a live progress counter');

  await page.getByRole('button', { name: '下一段未指派', exact: true }).click();
  assert(await page.locator('[data-reader="s5"] .reader-picker').isVisible());
  await page.locator('.reader-picker [data-action="reader-new-role"]').click();
  await page.locator('#role-name').fill('阅读测试角色');
  await page.getByRole('button', { name: '保存角色', exact: true }).click();
  const created = (await state()).projects[0].roles.find(r => r.name === '阅读测试角色');
  assert.ok(created && created.voice);
  const s5 = await seg('s5');
  assert.equal(s5.role, created.id);
  assert.equal(s5.confirmed, true);
  assert.match(await page.locator('[data-reader="s5"] .reader-chip').innerText(), /阅读测试角色/);
  assert.match(await page.locator('.reader-progress').innerText(), /9\s*\/\s*9/);
  passed.push('jump-to-next opens the unassigned paragraph; creating a role there auto-assigns and confirms it');

  await page.locator('.reader-picker [data-role="n"]').click();
  assert.equal((await seg('s5')).role, 'n');
  assert.equal((await seg('s5')).confirmed, true);
  passed.push('picking an existing role reassigns the paragraph and keeps it confirmed');

  await page.getByRole('button', { name: '制作工作台', exact: true }).click();
  await page.locator('[data-segment="s5"]').click();
  await page.getByRole('button', { name: '生成这一段', exact: true }).click();
  await page.locator('#generation-consent').check();
  await page.getByRole('button', { name: '开始生成', exact: true }).click();
  await waitQueue();
  assert.equal(await page.locator('[data-segment="s5"] .badge.green').count(), 1);
  await openReader();
  await page.locator('[data-reader="s5"]').click();
  await page.locator('.reader-picker [data-role="lin"]').click();
  const changed = await seg('s5');
  assert.equal(changed.role, 'lin');
  assert.equal(changed.confirmed, true);
  await page.getByRole('button', { name: '制作工作台', exact: true }).click();
  assert.equal(await page.locator('[data-segment="s5"] .badge.green').count(), 0);
  assert.equal(provider.calls.filter(c => c.options.method === 'POST').length, 1);
  passed.push('reassigning a generated paragraph in the reader keeps confirmation but invalidates the stale audio without a paid call');

  await openReader();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('.reader-para').count(), 9);
  assert.match(await page.locator('.reader-progress').innerText(), /9\s*\/\s*9/);
  passed.push('reader view and assignments survive a reload');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await page.screenshot({ path: join(root, 'reader-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(root, 'reader-preview.png') });
  passed.push('reading layout works on mobile without horizontal overflow');

  assert.deepEqual(errors, []);
  assert.deepEqual(badResponses, []);
  assert.deepEqual(outside, []);
  passed.push('no console errors, no failed responses, no external requests');
  console.log(JSON.stringify({ passed }, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}