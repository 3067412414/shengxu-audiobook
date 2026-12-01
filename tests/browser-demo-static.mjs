import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join, extname } from 'node:path';
import { once } from 'node:events';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pub = join(root, 'demo-site', 'public');
const chapterText = await readFile(join(root, '测试章节-灯塔来信.txt'), 'utf8');
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.wav': 'audio/wav', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = join(pub, path === '/' ? 'index.html' : path);
  if (!file.startsWith(pub)) { res.writeHead(403); res.end(); return; }
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const type = mime[extname(file)] || 'application/octet-stream';
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${info.size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' });
      createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size, 'Accept-Ranges': 'bytes' });
      createReadStream(file).pipe(res);
    }
  } catch {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end('{"error":"not found"}');
  }
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const url = `http://127.0.0.1:${server.address().port}`;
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
const waitQueue = () => page.waitForFunction(() => !JSON.parse(localStorage.getItem('shengxu-prototype-v1')).queue, null, { timeout: 60000 });
const imported = async () => (await state()).projects.find(p => p.title === '灯塔来信 · 评委复现');
async function consent() {
  await page.locator('#generation-consent').check();
  await page.getByRole('button', { name: '开始生成', exact: true }).click();
}
try {
  await page.goto(url, { waitUntil: 'networkidle' });
  assert.equal(await page.evaluate(() => window.__SHENGXU_STATIC_DEMO__), true);
  assert(await page.locator('.demo-strip').isVisible());
  assert.match(await page.locator('.demo-strip').innerText(), /演示模式/);
  const seed = await state();
  assert.equal(seed.projects[0].title, '灯塔来信');
  assert.equal(seed.projects[0].chapters[0].segments.length, 69);
  assert.equal(seed.projects[0].roles.length, 5);
  assert.equal(await page.locator('.segment .badge.green').count(), 69);
  assert.equal(await page.locator('.role-card').count(), 5);
  passed.push('static bundle opens the seeded real chapter with the demo banner and no backend');

  await page.getByRole('button', { name: '播放第 1 段', exact: true }).click();
  await page.waitForFunction(() => document.getElementById('elapsed').textContent !== '00:00', null, { timeout: 15000 });
  await page.locator('#master-play').click();
  const frozen = await page.locator('#elapsed').textContent();
  await page.waitForTimeout(350);
  assert.equal(await page.locator('#elapsed').textContent(), frozen);
  passed.push('recorded Qwen audio plays and pauses from static files');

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
  passed.push('AI proofread replays the recorded receipt entirely client-side: four speakers auto-created with voices');

  await page.getByRole('button', { name: '生成本章', exact: true }).click();
  await consent(); await waitQueue();
  assert.equal(await page.locator('.segment .badge.green').count(), 69);
  await page.waitForFunction(() => document.getElementById('elapsed').textContent !== '00:00', null, { timeout: 15000 });
  await page.locator('#master-play').click();
  passed.push('whole-chapter generation replays 69 recorded WAVs and auto-starts playback');

  await page.getByRole('button', { name: '导出章节', exact: true }).click();
  await page.locator('#reviewed').check();
  let downloadEvent = page.waitForEvent('download', { timeout: 120000 });
  await page.getByRole('button', { name: '导出并下载', exact: true }).click();
  let download = await downloadEvent;
  assert.equal(await download.failure(), null);
  let bytes = await readFile(await download.path());
  assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
  assert.ok(bytes.length > 20 * 1024 * 1024);
  passed.push('client-side WAV export assembles a real multi-megabyte chapter from static audio');
  await close();

  await page.getByRole('button', { name: '导出章节', exact: true }).click();
  await page.locator('#reviewed').check();
  await page.locator('[name="format"][value="mp3"]').check();
  downloadEvent = page.waitForEvent('download', { timeout: 180000 });
  await page.getByRole('button', { name: '导出并下载', exact: true }).click();
  download = await downloadEvent;
  assert.equal(await download.failure(), null);
  bytes = await readFile(await download.path());
  assert.equal(bytes[0], 0xff);
  assert.ok(bytes.length > 1024 * 1024);
  assert.ok(bytes.length < 12 * 1024 * 1024);
  passed.push('client-side MP3 export encodes the chapter in the browser via vendored lamejs');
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
  passed.push('edited text is refused client-side with a clear demo explanation, and the failure is recoverable');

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
  await page.screenshot({ path: join(root, 'demo-static-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(root, 'demo-static-preview.png') });
  passed.push('mobile layout has no horizontal overflow and keeps the demo banner');

  await page.getByRole('button', { name: '阅读', exact: true }).click();
  assert.equal(await page.locator('.reader-para').count(), 69);
  assert.match(await page.locator('.reader-progress').innerText(), /69\s*\/\s*69/);
  await page.locator('.reader-para').first().locator('.reader-line').click();
  assert(await page.locator('.reader-picker').isVisible());
  await page.locator('.reader-para').first().locator('.reader-line').click();
  assert.equal(await page.locator('.reader-picker').count(), 0);
  await page.getByRole('button', { name: '回到工作台', exact: true }).click();
  passed.push('reading page works entirely client-side in the static demo: full chapter, picker opens and closes, no API calls');

  assert.deepEqual(errors, []);
  assert.deepEqual(badResponses, []);
  assert.deepEqual(outside, []);
  assert.deepEqual(apiRequests, []);
  passed.push('no console errors, no failed responses, no external requests and zero /api calls across the whole loop');
  console.log(JSON.stringify({ passed }, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}