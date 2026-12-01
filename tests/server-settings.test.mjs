import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { providerFixture, testEnvironment } from './audio-fixture.mjs';
import { createStudioServer } from '../server.mjs';

async function setup(t, { env = testEnvironment, demo = false, dataDir } = {}) {
  const dir = dataDir || await mkdtemp(join(tmpdir(), 'shengxu-settings-'));
  const provider = providerFixture();
  const server = createStudioServer({ env, dataDir: dir, fetchImpl: provider.fetchImpl, demo });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  if (!dataDir) t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(dir, { recursive: true, force: true }); });
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const config = async () => (await fetch(base + '/api/config')).json();
  const input = () => ({ id: randomUUID(), text: '雨停了。', voice: 'longshu_v3.1', consent: true });
  async function done(id) {
    for (let i = 0; i < 200; i++) {
      const result = await (await fetch(`${base}/api/jobs/${id}`)).json();
      if (result.status !== 'generating') return result;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('fixture job did not finish');
  }
  return { base, post, config, input, done, dataDir: dir, provider, server };
}

test('settings panel saves key, models and endpoints; config reflects them without ever returning the key', async t => {
  const s = await setup(t);
  const response = await s.post('/api/settings', { apiKey: ' panel-secret ', chatModel: 'qwen-max', chatEndpoint: 'https://gateway.example.com/compatible-mode/v1/chat/completions', ttsModel: 'my-tts-v2', ttsEndpoint: 'https://gateway.example.com/api/v1/services/audio/tts/SpeechSynthesizer' });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.ok(!text.includes('panel-secret'));
  const config = await s.config();
  assert.equal(config.configured, true);
  assert.equal(config.keySource, 'panel');
  assert.equal(config.chatModel, 'qwen-max');
  assert.equal(config.chatEndpoint, 'https://gateway.example.com/compatible-mode/v1/chat/completions');
  assert.equal(config.model, 'my-tts-v2');
  assert.equal(config.endpoint, 'https://gateway.example.com/api/v1/services/audio/tts/SpeechSynthesizer');
  assert.ok(!JSON.stringify(config).includes('panel-secret'));
  assert.equal(s.provider.calls.length, 0);
});

test('synthesis and proofreading use the saved custom endpoints, models and panel key', async t => {
  const s = await setup(t);
  await s.post('/api/settings', { apiKey: 'panel-secret', chatModel: 'qwen-max', chatEndpoint: 'https://gateway.example.com/compatible-mode/v1/chat/completions', ttsModel: 'my-tts-v2', ttsEndpoint: 'https://gateway.example.com/tts' });
  const input = s.input();
  assert.equal((await s.post('/api/jobs', input)).status, 202);
  const result = await s.done(input.id);
  assert.equal(result.status, 'completed');
  assert.equal(result.audio.endpoint, 'https://gateway.example.com/tts');
  assert.equal(result.audio.model, 'my-tts-v2');
  const ttsCall = s.provider.calls.find(c => c.address === 'https://gateway.example.com/tts');
  assert.ok(ttsCall);
  assert.equal(JSON.parse(ttsCall.options.body).model, 'my-tts-v2');
  assert.equal(ttsCall.options.headers.Authorization, 'Bearer panel-secret');
  const attribute = await s.post('/api/attribute', { consent: true, roles: ['旁白'], segments: [{ id: 'a1', text: '雨停了。' }] });
  assert.equal(attribute.status, 200);
  const chatCall = s.provider.calls.find(c => c.address === 'https://gateway.example.com/compatible-mode/v1/chat/completions');
  assert.ok(chatCall);
  assert.equal(JSON.parse(chatCall.options.body).model, 'qwen-max');
  const exportResponse = await s.post('/api/export', { format: 'wav', segments: [{ audioId: result.audio.id, text: input.text, voice: input.voice, confirmed: true, pause: 300 }] });
  assert.equal(exportResponse.status, 200);
  assert.equal((await exportResponse.arrayBuffer()).byteLength > 44, true);
});

test('custom TTS endpoint may return audio from its own https host, but credentials in URLs stay rejected', async t => {
  const provider = providerFixture({ url: 'https://cdn.gateway.example.com/audio/test.wav' });
  const s = await setup(t, { env: testEnvironment });
  const server = createStudioServer({ env: testEnvironment, dataDir: s.dataDir, fetchImpl: provider.fetchImpl });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await post('/api/settings', { ttsEndpoint: 'https://gateway.example.com/tts' });
  const input = { id: randomUUID(), text: '雨停了。', voice: 'longshu_v3.1', consent: true };
  await post('/api/jobs', input);
  let result;
  for (let i = 0; i < 200; i++) { result = await (await fetch(`${base}/api/jobs/${input.id}`)).json(); if (result.status !== 'generating') break; await new Promise(r => setTimeout(r, 10)); }
  assert.equal(result.status, 'completed');
  const bad = providerFixture({ url: 'https://user:pass@cdn.gateway.example.com/audio/test.wav' });
  const server2 = createStudioServer({ env: testEnvironment, dataDir: s.dataDir, fetchImpl: bad.fetchImpl });
  server2.listen(0, '127.0.0.1'); await once(server2, 'listening');
  t.after(() => new Promise(resolve => server2.close(resolve)));
  const base2 = `http://127.0.0.1:${server2.address().port}`;
  const post2 = (path, body) => fetch(base2 + path, { method: 'POST', headers: { origin: base2, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await post2('/api/settings', { ttsEndpoint: 'https://gateway.example.com/tts' });
  const input2 = { id: randomUUID(), text: '起风了。', voice: 'longshu_v3.1', consent: true };
  await post2('/api/jobs', input2);
  let result2;
  for (let i = 0; i < 200; i++) { result2 = await (await fetch(`${base2}/api/jobs/${input2.id}`)).json(); if (result2.status !== 'generating') break; await new Promise(r => setTimeout(r, 10)); }
  assert.equal(result2.status, 'failed');
  assert.match(result2.error, /结果域|下载/);
});

test('settings persist across restart and reset restores defaults with .env fallback', async t => {
  const s = await setup(t);
  await s.post('/api/settings', { apiKey: 'panel-secret', ttsModel: 'my-tts-v2' });
  const raw = JSON.parse(await readFile(join(s.dataDir, 'config.json'), 'utf8'));
  assert.equal(raw.apiKey, 'panel-secret');
  await new Promise(resolve => s.server.close(resolve));
  const reopened = await setup(t, { dataDir: s.dataDir });
  t.after(() => new Promise(resolve => reopened.server.close(resolve)));
  const config = await reopened.config();
  assert.equal(config.model, 'my-tts-v2');
  assert.equal(config.keySource, 'panel');
  assert.equal((await reopened.post('/api/settings', { reset: true })).status, 200);
  const after = await reopened.config();
  assert.equal(after.model, 'qwen-audio-3.1-tts-flash');
  assert.equal(after.keySource, 'env');
  assert.equal(after.configured, true);
  await assert.rejects(readFile(join(s.dataDir, 'config.json')));
});

test('panel key makes an unconfigured backend usable without restart; empty key falls back to .env', async t => {
  const s = await setup(t, { env: {} });
  assert.equal((await s.config()).configured, false);
  assert.equal((await s.config()).keySource, 'none');
  await s.post('/api/settings', { apiKey: 'panel-secret' });
  const config = await s.config();
  assert.equal(config.configured, true);
  assert.equal(config.keySource, 'panel');
  const input = s.input();
  await s.post('/api/jobs', input);
  const result = await s.done(input.id);
  assert.equal(result.status, 'completed');
  assert.equal(s.provider.calls[0].options.headers.Authorization, 'Bearer panel-secret');
  await s.post('/api/settings', { apiKey: '' });
  assert.equal((await s.config()).keySource, 'none');
  assert.equal((await s.config()).configured, false);
});

test('settings validation rejects unsafe endpoints and invalid models without changing saved config', async t => {
  const s = await setup(t);
  for (const bad of [
    { ttsEndpoint: 'http://gateway.example.com/tts' },
    { ttsEndpoint: 'javascript:alert(1)' },
    { chatEndpoint: 'https://user:pass@gateway.example.com/chat/completions' },
    { ttsEndpoint: 'not a url' },
    { ttsModel: '' },
    { chatModel: 'x'.repeat(65) },
    { ttsModel: 'bad model!' }
  ]) {
    const response = await s.post('/api/settings', bad);
    assert.equal(response.status, 400, JSON.stringify(bad));
  }
  const config = await s.config();
  assert.equal(config.endpoint, 'https://maas.qianwenaiapi.com/api/v1/services/audio/tts/SpeechSynthesizer');
  assert.equal(config.model, 'qwen-audio-3.1-tts-flash');
  assert.equal(s.provider.calls.length, 0);
});

test('demo mode refuses settings writes and keeps replay configuration', async t => {
  const s = await setup(t, { env: {}, demo: true });
  assert.equal((await s.post('/api/settings', { apiKey: 'panel-secret' })).status, 400);
  const config = await s.config();
  assert.equal(config.demo, true);
  assert.equal(config.configured, true);
  assert.equal(s.provider.calls.length, 0);
});