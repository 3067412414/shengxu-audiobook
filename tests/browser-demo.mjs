import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from '../server.mjs';
import { providerFixture } from './audio-fixture.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const chapterText = await readFile(join(root, '测试章节-灯塔来信.txt'), 'utf8');
const dataDir = await mkdtemp(join(tmpdir(), 'shengxu-browser-demo-'));
const provider = providerFixture();
const server = createStudioServer({ env: {}, dataDir, fetchImpl: provider.fetchImpl, demo: true });
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
const page = await context.newPage(), errors = [], outside = [], badResponses = [], passed = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text()); });
page.on('response', response => {
  const expectedRefusal = (response.url().includes('/api/attribute') && response.status() === 502) || (response.url().includes('/api/jobs') && response.status() === 400);
  if (response.status() >= 400 && !expectedRefusal) badResponses.push(`${response.status()} ${response.url()}`);
});
page.on('request', request => { if (!request.url().startsWith(url) && !request.url().startsWith('blob:') && !request.url().startsWith('data:')) outside.push(request.url()); });
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('shengxu-prototype-v1')));
const close = () => page.getByRole('button', { name: '关闭弹窗', exact: true }).click();
const waitQueue = () => page.waitForFunction(() => !JSON.parse(localStorage.getItem('shengxu-prototype-v1')).queue, null, { timeout: 30000 });
const imported = async () => (await state()).projects.find(p => p.title === '灯塔来信 · 评委复现');
async function consent() {
  await page.locator('#generation-consent').check();
  await page.getByRole('button', { name: '开始生成', exact: true }).click();
}
try {
  await page.goto(url, { waitUntil: 'networkidle' });
  assert(await page.locator('.demo-strip').isVisible());
  assert.match(await page.locator('.demo-strip').innerText(), /演示模式/);
  assert.match(await page.locator('.demo-strip').innerText(), /预生成/);
  const seed = await state();
  assert.equal(seed.projects[0].title, '灯塔来信');
  assert.equal(seed.projects[0].chapters[0].segments.length, 69);
  assert.equal(seed.projects[0].roles.length, 5);
  assert.equal(await page.locator('.segment .badge.green').count(), 69);
  assert.equal(await page.locator('.role-card').count(), 5);
  assert.equal(provider.calls.length, 0);
  passed.push('fresh visit opens the seeded real chapter with a visible demo banner and zero upstream calls');

  await page.getByRole('button', { name: '播放第 1 段', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('elapsed').textContent !== '00:00', null, { timeout: 10000 });
  await page.locator('#master-play').click();
  const frozen = await page.locator('#elapsed').textContent();
  await page.waitForTimeout(350);
  assert.equal(await page.locator('#elapsed').textContent(), frozen);
  passed.push('recorded Qwen audio really plays and pauses in the page');

  await page.getByRole('button', { name: '我的书籍', exact: true }).first().click();
  assert.match(await page.locator('.project-card').first().innerText(), /内置真实样章/);
  await page.getByRole('button', { name: '新建书籍', exact: true }).click();
  await page.locator('#book-name').fill('灯塔来信 · 评委复现');
  await page.locator('#chapter-name').fill('第一章 · 灯塔来信');
  await page.locator('#import-text').fill(chapterText);
  await page.locator('#import-form input[name="rights"]').check();
  await page.getByRole('button', { name: '导入并校对', exact: true }).click();
  assert.equal((await imported()).chapters[0].segments.length, 69);
  await page.getByRole('button', { name: 'AI 校对', exact: true }).click();
  await page.locator('#ai-consent').check();
  await page.getByRole('button', { name: '开始 AI 校对', exact: true }).click();
  await page.waitForFunction(() => {
    const store = JSON.parse(localStorage.getItem('shengxu-prototype-v1'));
    const project = store.projects.find(p => p.title === '灯塔来信 · 评委复现');
    return project && project.roles.length === 5;
  }, null, { timeout: 20000 });
  const reviewed = await imported();
  assert.deepEqual(reviewed.roles.map(r => r.name).sort(), ['旁白', '海事处值班员', '沈砚', '林晚', '许伯'].sort());
  for (const role of reviewed.roles) assert.ok(role.voice, `${role.name} 应有回放音色`);
  assert.equal(reviewed.chapters[0].segments.filter(s => s.confirmed && s.role).length, 69);
  assert.equal(await page.locator('.role-card .badge.ai').count(), 4);
  assert.equal(provider.calls.length, 0);
  passed.push('AI proofread replays the recorded receipt: four speakers auto-created with distinct voices, zero paid calls');

  await page.getByRole('button', { name: '生成本章', exact: true }).click();
  await consent(); await waitQueue();
  assert.equal(await page.locator('.segment .badge.green').count(), 69);
  await page.waitForFunction(() => document.getElementById('elapsed').textContent !== '00:00', null, { timeout: 10000 });
  await page.locator('#master-play').click();
  assert.equal(provider.calls.length, 0);
  passed.push('whole-chapter generation replays 69 recorded WAVs and auto-starts in-page playback');

  await page.getByRole('button', { name: '导出章节', exact: true }).click();
  await page.locator('#reviewed').check();
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出并下载', exact: true }).click();
  const download = await downloadEvent;
  assert.equal(await download.failure(), null);
  const bytes = await readFile(await download.path());
  assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
  assert.ok(bytes.length > 20 * 1024 * 1024);
  passed.push('chapter export downloads a real multi-megabyte WAV assembled from recorded audio');
  await close();

  const original = (await imported()).chapters[0].segments[10].text;
  const targetId = (await imported()).chapters[0].segments[10].id;
  await page.locator(`[data-segment="${targetId}"]`).click();
  await page.locator('#edit-text').fill('这句台词被改写了，演示资产里没有它。');
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await page.getByRole('button', { name: 'AI 校对', exact: true }).click();
  await page.locator('#ai-consent').check();
  await page.getByRole('button', { name: '开始 AI 校对', exact: true }).click();
  await page.waitForFunction(() => /演示/.test(document.querySelector('#modal .modal-error')?.textContent || ''), null, { timeout: 15000 });
  assert.equal((await imported()).roles.length, 5);
  await close();
  await page.getByRole('button', { name: '生成本章', exact: true }).click();
  await consent(); await waitQueue();
  assert.equal(await page.locator('.segment .badge.red').count(), 1);
  assert.match(await page.locator(`[data-segment="${targetId}"]`).innerText(), /生成失败/);
  assert.equal(provider.calls.length, 0);
  passed.push('edited text is refused with a clear demo explanation instead of a paid call, and the failure is recoverable');

  await page.locator(`[data-segment="${targetId}"]`).click();
  await page.locator('#edit-text').fill(original);
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await page.getByRole('button', { name: '重新生成这一段', exact: true }).click();
  await consent(); await waitQueue();
  assert.equal(await page.locator('.segment .badge.green').count(), 69);
  passed.push('restoring the recorded text regenerates the segment from replay assets');

  await page.reload({ waitUntil: 'networkidle' });
  assert(await page.locator('.demo-strip').isVisible());
  assert.equal((await state()).projects.length, 2);
  assert.equal(await page.locator('.segment .badge.green').count(), 69);
  passed.push('reload keeps the visitor draft and never re-seeds over it');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  assert(await page.locator('.demo-strip').isVisible());
  await page.screenshot({ path: join(root, 'demo-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(root, 'demo-preview.png') });
  passed.push('mobile layout has no horizontal overflow and keeps the demo banner');

  assert.deepEqual(errors, []);
  assert.deepEqual(badResponses, []);
  assert.deepEqual(outside, []);
  assert.equal(provider.calls.length, 0);
  passed.push('no console errors, no external requests, zero upstream model calls across the whole loop');
  console.log(JSON.stringify({ passed }, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}