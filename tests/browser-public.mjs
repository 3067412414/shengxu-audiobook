import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const url = process.argv[2];
assert(url && new URL(url).protocol === 'https:', 'Pass the published https URL');
const chapterText = await readFile(join(root, '测试章节-灯塔来信.txt'), 'utf8');
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
const page = await context.newPage(), errors = [], outside = [], badResponses = [], apiRequests = [], passed = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text()); });
page.on('response', response => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`); });
page.on('request', request => {
  if (request.url().includes('/api/')) apiRequests.push(request.url());
  if (!request.url().startsWith(url) && !request.url().startsWith('blob:') && !request.url().startsWith('data:')) outside.push(request.url());
});
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('shengxu-prototype-v1')));
const close = () => page.getByRole('button', { name: '关闭弹窗', exact: true }).click();
const waitQueue = () => page.waitForFunction(() => !JSON.parse(localStorage.getItem('shengxu-prototype-v1')).queue, null, { timeout: 90000 });
const imported = async () => (await state()).projects.find(p => p.title === '灯塔来信 · 评委复现');
async function consent() {
  await page.locator('#generation-consent').check();
  await page.getByRole('button', { name: '开始生成', exact: true }).click();
}
try {
  await page.goto(url, { waitUntil: 'networkidle', timeout: 90000 });
  assert.equal(await page.evaluate(() => window.__SHENGXU_STATIC_DEMO__), true);
  assert(await page.locator('.demo-strip').isVisible());
  const seed = await state();
  assert.equal(seed.projects[0].title, '灯塔来信');
  assert.equal(seed.projects[0].chapters[0].segments.length, 69);
  assert.equal(await page.locator('.segment .badge.green').count(), 69);
  assert.equal(await page.locator('.role-card').count(), 5);
  passed.push('public URL opens the seeded real chapter with the demo banner');

  await page.getByRole('button', { name: '播放第 1 段', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('elapsed').textContent !== '00:00', null, { timeout: 30000 });
  await page.locator('#master-play').click();
  passed.push('recorded Qwen audio plays from the public site');

  await page.getByRole('button', { name: '我的书籍', exact: true }).first().click();
  await page.getByRole('button', { name: '新建书籍', exact: true }).click();
  await page.locator('#book-name').fill('灯塔来信 · 评委复现');
  await page.locator('#chapter-name').fill('第一章 · 灯塔来信');
  await page.locator('#import-text').fill(chapterText);
  await page.locator('#import-form input[name="rights"]').check();
  await page.getByRole('button', { name: '导入并校对', exact: true }).click();
  await page.getByRole('button', { name: 'AI 校对', exact: true }).click();
  await page.locator('#ai-consent').check();
  await page.getByRole('button', { name: '开始 AI 校对', exact: true }).click();
  await page.waitForFunction(() => {
    const store = JSON.parse(localStorage.getItem('shengxu-prototype-v1'));
    const project = store.projects.find(p => p.title === '灯塔来信 · 评委复现');
    return project && project.roles.length === 5;
  }, null, { timeout: 30000 });
  const reviewed = await imported();
  for (const role of reviewed.roles) assert.ok(role.voice);
  assert.equal(reviewed.chapters[0].segments.filter(s => s.confirmed && s.role).length, 69);
  passed.push('AI proofread replay works on the public site: five roles with voices, 69 segments confirmed');

  await page.getByRole('button', { name: '生成本章', exact: true }).click();
  await consent(); await waitQueue();
  assert.equal(await page.locator('.segment .badge.green').count(), 69);
  passed.push('whole-chapter generation replays all 69 recorded WAVs publicly');

  await page.getByRole('button', { name: '导出章节', exact: true }).click();
  await page.locator('#reviewed').check();
  const downloadEvent = page.waitForEvent('download', { timeout: 180000 });
  await page.getByRole('button', { name: '导出并下载', exact: true }).click();
  const download = await downloadEvent;
  assert.equal(await download.failure(), null);
  const bytes = await readFile(await download.path());
  assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
  assert.ok(bytes.length > 20 * 1024 * 1024);
  passed.push('public client-side WAV export downloads a real multi-megabyte chapter');
  await close();

  assert.deepEqual(errors, []);
  assert.deepEqual(badResponses, []);
  assert.deepEqual(outside, []);
  assert.deepEqual(apiRequests, []);
  passed.push('no console errors, no failed responses, no external or /api requests on the public site');
  console.log(JSON.stringify({ url, passed }, null, 2));
} finally {
  await browser.close();
}