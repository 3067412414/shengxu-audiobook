import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createStudioServer } from '../server.mjs';
import { providerFixture, testEnvironment } from './audio-fixture.mjs';

const dataDir = await mkdtemp(join(tmpdir(), 'shengxu-browser-clone-'));
const provider = providerFixture({ delay: 120, seconds: 1 });
const server = createStudioServer({ env: testEnvironment, dataDir, fetchImpl: provider.fetchImpl, clonePollMs: 20, clonePollTries: 5 });
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
});
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
const page = await context.newPage(), errors = [], outside = [], passed = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
page.on('request', request => { if (!request.url().startsWith(url) && !request.url().startsWith('blob:') && !request.url().startsWith('data:')) outside.push(request.url()); });
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('shengxu-prototype-v1')));
const close = () => page.getByRole('button', { name: '关闭弹窗', exact: true }).click();
try {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '音色库', exact: true }).click();
  await page.getByText(/还没有克隆音色/).waitFor({ state: 'visible', timeout: 10000 });
  await page.getByRole('button', { name: '克隆新音色', exact: true }).click();
  assert(await page.getByRole('button', { name: '开始录音', exact: true }).isDisabled());
  await page.locator('#clone-consent').check();
  assert(await page.getByRole('button', { name: '开始录音', exact: true }).isEnabled());
  passed.push('clone consent gate blocks recording until rights checkbox is checked');
  await page.getByRole('button', { name: '开始录音', exact: true }).click();
  assert(await page.getByRole('button', { name: '停止并预听', exact: true }).isDisabled());
  await page.waitForFunction(() => !document.getElementById('clone-stop').disabled, null, { timeout: 25000 });
  await page.getByRole('button', { name: '停止并预听', exact: true }).click();
  await page.waitForSelector('.clone-review audio', { timeout: 15000 });
  assert(await page.getByRole('button', { name: '提交创建', exact: true }).isDisabled());
  await page.locator('#clone-name').fill('测试克隆');
  assert(await page.getByRole('button', { name: '提交创建', exact: true }).isEnabled());
  passed.push('fake microphone records >=10s, stops into local preview, name gate holds submit');
  const createsBefore = provider.calls.filter(c => c.address.includes('/customization')).length;
  await page.getByRole('button', { name: '提交创建', exact: true }).click();
  await page.waitForSelector('.clone-row', { timeout: 20000 });
  assert(await page.getByText('测试克隆', { exact: true }).isVisible());
  assert(await page.locator('.clone-row .badge.green').isVisible());
  assert.equal(provider.calls.filter(c => c.address.includes('/customization')).length, createsBefore + 2);
  passed.push('submit creates one enrollment plus review polling, all against the local fixture');
  await close();
  await page.getByRole('button', { name: '更换', exact: true }).click();
  await page.getByRole('button', { name: /测试克隆.*克隆音色/ }).click();
  await page.getByRole('button', { name: '确认使用「测试克隆」', exact: true }).click();
  const cloneId = (await state()).projects[0].roles.find(r => r.id === 'lin').voice;
  assert.match(cloneId, /^qwen-audio-3\.1-tts-flash-sx[a-z0-9]{6}-fixture01$/);
  await page.getByRole('button', { name: '生成这一段', exact: true }).click();
  await page.locator('#generation-consent').check();
  await page.getByRole('button', { name: '开始生成', exact: true }).click();
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem('shengxu-prototype-v1')).queue, null, { timeout: 20000 });
  assert.equal(await page.locator('.segment .badge.green').count(), 1);
  passed.push('cloned voice flows through the unchanged generation consent and synthesis path');
  await page.getByRole('button', { name: '音色库', exact: true }).click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await page.waitForFunction(() => !document.getElementById('modal').open && JSON.parse(localStorage.getItem('shengxu-prototype-v1')).projects[0].roles.find(r => r.id === 'lin').voice === null, null, { timeout: 10000 });
  assert.equal((await state()).projects[0].roles.find(r => r.id === 'lin').voice, null);
  await page.getByRole('button', { name: '生成本章', exact: true }).click();
  assert(await page.getByText('尚未分配音色', { exact: true }).first().isVisible());
  passed.push('delete removes the platform voice and rolls role assignments back to uncast');
  assert.deepEqual(errors, []); assert.deepEqual(outside, []);
  console.log(JSON.stringify({ passed, consoleErrors: errors, externalRequests: outside }, null, 2));
} finally { await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve)); await rm(dataDir, { recursive: true, force: true }); }