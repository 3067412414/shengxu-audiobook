import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { get } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixtureWav, providerFixture, testEnvironment } from './audio-fixture.mjs';

const backend = await import('../server.mjs').catch(error => { if (error.code === 'ERR_MODULE_NOT_FOUND') return {}; throw error; });
async function setup(t, provider = providerFixture(), env = testEnvironment) {
  assert.equal(typeof backend.createStudioServer, 'function', 'a local TTS backend is required');
  const dataDir = await mkdtemp(join(tmpdir(), 'shengxu-test-'));
  const server = backend.createStudioServer({ env, dataDir, fetchImpl: provider.fetchImpl });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(dataDir, { recursive: true, force: true }); });
  const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const input = () => ({ id: randomUUID(), text: '雨停了。', voice: 'longshu_v3.1', consent: true });
  async function done(id) {
    for (let i = 0; i < 200; i++) {
      const response = await fetch(`${base}/api/jobs/${id}`), result = await response.json();
      if (result.status !== 'generating') return result;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('local fixture job did not finish');
  }
  return { base, post, input, done, dataDir, ...provider };
}

test('unconfigured backend reports missing values and refuses paid calls without exposing secrets', async t => {
  const s = await setup(t, providerFixture(), {});
  const config = await (await fetch(s.base + '/api/config')).json();
  assert.equal(config.configured, false); assert(config.missing.includes('DASHSCOPE_API_KEY'));
  assert.equal((await s.post('/api/jobs', s.input())).status, 503);
  assert.equal(s.calls.length, 0);
  assert.equal((await fetch(s.base + '/.env')).status, 404);
});
test('Qianwen AI Platform accepts an API key without a workspace or region', async t => {
  const s = await setup(t, providerFixture(), { DASHSCOPE_API_KEY: ' local-test-secret ' });
  const config = await (await fetch(s.base + '/api/config')).json();
  assert.equal(config.configured, true);
  assert.deepEqual(config.missing, []);
  assert.equal(config.endpoint, 'https://maas.qianwenaiapi.com/api/v1/services/audio/tts/SpeechSynthesizer');
  const input = s.input();
  assert.equal((await s.post('/api/jobs', input)).status, 202);
  const result = await s.done(input.id);
  assert.equal(result.status, 'completed');
  assert.equal(result.audio.endpoint, config.endpoint);
  assert.equal(s.calls[0].options.headers.Authorization, 'Bearer local-test-secret');
});
test('backend rejects cross-origin writes, DNS rebinding, missing consent and invalid voices', async t => {
  const s = await setup(t);
  assert.equal((await s.post('/api/jobs', s.input(), { origin: 'http://attacker.invalid' })).status, 403);
  assert.equal((await s.post('/api/jobs', s.input(), { origin: '' })).status, 403);
  const reboundStatus = await new Promise((resolve, reject) => get(s.base + '/api/config', { headers: { host: 'attacker.invalid' } }, response => { response.resume(); resolve(response.statusCode); }).on('error', reject));
  assert.equal(reboundStatus, 403);
  assert.equal((await s.post('/api/jobs', { ...s.input(), consent: false })).status, 400);
  assert.equal((await s.post('/api/jobs', { ...s.input(), voice: 'calm' })).status, 400);
  assert.equal((await s.post('/api/jobs', { ...s.input(), text: '字'.repeat(501) })).status, 400);
  assert.equal((await s.post('/api/jobs', { ...s.input(), text: '字'.repeat(50000) })).status, 413);
  assert.equal(s.calls.length, 0);
});
test('documented Qwen request yields a durable playable WAV with measured duration', async t => {
  const s = await setup(t), input = s.input();
  assert.equal((await s.post('/api/jobs', input)).status, 202);
  const result = await s.done(input.id);
  assert.equal(result.status, 'completed'); assert.equal(result.audio.duration, 0.2);
  assert.equal(result.audio.text, input.text); assert.equal(result.audio.voice, input.voice);
  assert.equal(result.audio.model, 'qwen-audio-3.1-tts-flash');
  assert.equal(s.calls[0].address, 'https://maas.qianwenaiapi.com/api/v1/services/audio/tts/SpeechSynthesizer');
  assert.equal(s.calls[0].options.redirect, 'error');
  const body = JSON.parse(s.calls[0].options.body);
  assert.equal(body.input.text, '雨停了。'); assert.equal(body.input.voice, 'longshu_v3.1');
  assert.equal(body.input.format, 'wav'); assert.equal(body.input.sample_rate, 24000);
  assert.equal(s.calls[0].options.headers.Authorization, 'Bearer local-test-secret');
  assert.equal(s.calls[1].options.headers?.Authorization, undefined);
  assert(s.calls[1].address.startsWith('https://'));
  const response = await fetch(s.base + result.audio.url);
  assert.equal(response.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixtureWav());
  const range = await fetch(s.base + result.audio.url, { headers: { range: 'bytes=0-11' } });
  assert.equal(range.status, 206); assert.equal((await range.arrayBuffer()).byteLength, 12);
  const saved = await readFile(join(s.dataDir, 'jobs', `${input.id}.json`), 'utf8');
  assert(!saved.includes('local-test-secret'));
  assert(!(JSON.stringify(await (await fetch(s.base + '/api/config')).json())).includes('local-test-secret'));
});
test('replaying a request ID never re-submits synthesis and changed payload is rejected', async t => {
  const s = await setup(t, providerFixture({ delay: 80 })), input = s.input();
  const responses = await Promise.all([s.post('/api/jobs', input), s.post('/api/jobs', input)]);
  assert(responses.every(r => r.status === 202));
  await s.done(input.id);
  assert.equal((await s.post('/api/jobs', input)).status, 200);
  assert.equal((await s.post('/api/jobs', { ...input, text: '不同的台词' })).status, 409);
  assert.equal(s.calls.filter(c => c.options.method === 'POST').length, 1);
});
test('interrupted disk job is reported as unknown without automatic paid retry', async t => {
  const s = await setup(t), input = s.input();
  await mkdir(join(s.dataDir, 'jobs'), { recursive: true });
  await writeFile(join(s.dataDir, 'jobs', `${input.id}.json`), JSON.stringify({ id: input.id, status: 'generating', input: { text: input.text, voice: input.voice } }));
  const result = await (await fetch(`${s.base}/api/jobs/${input.id}`)).json();
  assert.equal(result.status, 'unknown');
  await s.post('/api/jobs', input);
  assert.equal(s.calls.length, 0);
});
test('unsafe audio download destinations are blocked without forwarding credentials', async t => {
  const s = await setup(t, providerFixture({ url: 'http://127.0.0.1/private' })), input = s.input();
  await s.post('/api/jobs', input); const result = await s.done(input.id);
  assert.equal(result.status, 'failed'); assert.equal(s.calls.length, 1);
});
test('upstream authentication failure is actionable but sanitized and never auto-retried', async t => {
  const s = await setup(t, providerFixture({ status: 401 })), input = s.input();
  await s.post('/api/jobs', input); const result = await s.done(input.id);
  assert.equal(result.status, 'failed'); assert.match(result.error, /密钥/);
  assert(!JSON.stringify(result).includes('local-test-secret')); assert.equal(s.calls.length, 1);
});
test('export checks script/audio identity, retains segment order and inserts exact pauses', async t => {
  const s = await setup(t), input = s.input();
  await s.post('/api/jobs', input); const { audio } = await s.done(input.id);
  const part = { audioId: audio.id, text: input.text, voice: input.voice, confirmed: true, pause: 300 };
  assert.equal((await s.post('/api/export', { format: 'wav', segments: [{ ...part, text: '修改后' }] })).status, 409);
  assert.equal((await s.post('/api/export', { format: 'wav', segments: [{ ...part, confirmed: false }] })).status, 400);
  const response = await s.post('/api/export', { format: 'wav', segments: [part, { ...part, pause: 0 }] });
  assert.equal(response.status, 200);
  const wav = Buffer.from(await response.arrayBuffer());
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(40), 33600);
  assert.deepEqual(wav.subarray(44, 9644), fixtureWav().subarray(44));
  assert(wav.subarray(9644, 24044).every(byte => byte === 0));
  const mp3 = await s.post('/api/export', { format: 'mp3', segments: [part] });
  assert.equal(mp3.headers.get('content-type'), 'audio/mpeg');
  assert((await mp3.arrayBuffer()).byteLength > 100);
});
const attributeInput = () => ({ consent: true, roles: ['旁白', '林晚'], usedVoices: ['longjin_v3.1'], segments: [{ id: 'a', text: '夜色漫过码头。' }, { id: 'b', text: '“我们走吧。”林晚说。' }, { id: 'c', text: '“这封信是谁寄来的？”' }] });
test('AI attribution refuses without configuration or consent and validates the chapter before any cloud call', async t => {
  const unconfigured = await setup(t, providerFixture(), {});
  assert.equal((await unconfigured.post('/api/attribute', attributeInput())).status, 503);
  assert.equal(unconfigured.calls.length, 0);
  const s = await setup(t);
  assert.equal((await s.post('/api/attribute', attributeInput(), { origin: 'http://attacker.invalid' })).status, 403);
  assert.equal((await s.post('/api/attribute', { ...attributeInput(), consent: false })).status, 400);
  assert.equal((await s.post('/api/attribute', { ...attributeInput(), roles: [] })).status, 400);
  assert.equal((await s.post('/api/attribute', { ...attributeInput(), roles: ['旁白', '旁白'] })).status, 400);
  assert.equal((await s.post('/api/attribute', { ...attributeInput(), segments: [] })).status, 400);
  assert.equal((await s.post('/api/attribute', { ...attributeInput(), segments: [{ id: 'a', text: '字'.repeat(501) }] })).status, 400);
  assert.equal((await s.post('/api/attribute', { ...attributeInput(), segments: [{ id: 'a', text: '一' }, { id: 'a', text: '二' }] })).status, 400);
  const overCap = { ...attributeInput(), segments: Array.from({ length: 41 }, (_, i) => ({ id: `s${i}`, text: '字'.repeat(500) })) };
  assert.equal((await s.post('/api/attribute', overCap)).status, 400);
  assert.equal(s.calls.length, 0);
});
test('AI attribution sends one constrained qwen-flash request and passes through grounded speaker names', async t => {
  const content = '{"segments":[{"id":"1","speaker":"旁白","voice":"longshu_v3.1"},{"id":"2","speaker":"林晚"},{"id":"3","speaker":"许伯","voice":"longshu_v3.1"},{"id":"99","speaker":"林晚"}]}';
  const s = await setup(t, providerFixture({ chat: { content } }));
  const config = await (await fetch(s.base + '/api/config')).json();
  assert.equal(config.chatModel, 'qwen-flash');
  assert.equal(config.chatEndpoint, 'https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions');
  const response = await s.post('/api/attribute', attributeInput());
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.attributions, [{ id: 'a', role: '旁白', voice: null }, { id: 'b', role: '林晚', voice: null }, { id: 'c', role: '许伯', voice: 'longshu_v3.1' }]);
  assert.deepEqual(result.usage, { prompt_tokens: 120, completion_tokens: 24, total_tokens: 144 });
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].address, config.chatEndpoint);
  assert.equal(s.calls[0].options.headers.Authorization, 'Bearer local-test-secret');
  assert.equal(s.calls[0].options.redirect, 'error');
  const body = JSON.parse(s.calls[0].options.body);
  assert.equal(body.model, 'qwen-flash');
  assert.deepEqual(body.response_format, { type: 'json_object' });
  const payload = JSON.parse(body.messages.at(-1).content);
  assert.deepEqual(payload.roles, ['旁白', '林晚']);
  assert.deepEqual(payload.segments.map(x => x.id), ['1', '2', '3']);
  assert.equal(payload.segments[1].text, '“我们走吧。”林晚说。');
  assert.deepEqual(payload.usedVoices, ['longjin_v3.1']);
  assert(payload.voices.some(v => v.id === 'longshu_v3.1' && v.tone === '沉稳男声'));
  assert(!payload.voices.some(v => v.international));
  assert(body.messages[0].content.includes('unknown'));
  const receipts = await readdir(join(s.dataDir, 'attributions'));
  assert.equal(receipts.length, 1);
  const receipt = await readFile(join(s.dataDir, 'attributions', receipts[0]), 'utf8');
  assert(receipt.includes('"total_tokens":144'));
  assert(receipt.includes('"rawContent"'));
  assert(receipt.includes('许伯'));
  assert(receipt.includes('"roles":["旁白","林晚"]'));
  assert(!receipt.includes('local-test-secret'));
  assert(!JSON.stringify(result).includes('local-test-secret'));
});
test('numeric sequence ids from the model still map back to the original segments', async t => {
  const s = await setup(t, providerFixture({ chat: { content: '{"segments":[{"id":1,"speaker":"旁白"},{"id":2,"speaker":"林晚"}]}' } }));
  const result = await (await s.post('/api/attribute', attributeInput())).json();
  assert.deepEqual(result.attributions, [{ id: 'a', role: '旁白', voice: null }, { id: 'b', role: '林晚', voice: null }, { id: 'c', role: null, voice: null }]);
});
test('voice suggestions are catalog-validated and only apply to new speakers', async t => {
  const content = JSON.stringify({ segments: [{ id: '1', speaker: '旁白', voice: 'longshu_v3.1' }, { id: '2', speaker: '许伯', voice: 'anxiaolan_v3.1' }, { id: '3', speaker: '阿蘅', voice: 'not-a-voice' }] });
  const s = await setup(t, providerFixture({ chat: { content } }));
  const result = await (await s.post('/api/attribute', attributeInput())).json();
  assert.deepEqual(result.attributions, [{ id: 'a', role: '旁白', voice: null }, { id: 'b', role: '许伯', voice: 'anxiaolan_v3.1' }, { id: 'c', role: '阿蘅', voice: null }]);
});
test('empty voice sentinel leaves new speakers unassigned while valid catalog ids are kept', async t => {
  const content = JSON.stringify({ segments: [{ id: '1', speaker: '旁白', voice: '' }, { id: '2', speaker: '许伯', voice: '' }, { id: '3', speaker: '阿蘅', voice: 'longjin_v3.1' }] });
  const s = await setup(t, providerFixture({ chat: { content } }));
  const result = await (await s.post('/api/attribute', attributeInput())).json();
  assert.deepEqual(result.attributions, [{ id: 'a', role: '旁白', voice: null }, { id: 'b', role: '许伯', voice: null }, { id: 'c', role: '阿蘅', voice: 'longjin_v3.1' }]);
});
test('uncast roster roles receive validated voices while already-cast roles keep theirs', async t => {
  const content = JSON.stringify({ segments: [{ id: '1', speaker: '旁白', voice: 'longshu_v3.1' }, { id: '2', speaker: '林晚', voice: 'anxiaolan_v3.1' }, { id: '3', speaker: '许伯', voice: 'longjin_v3.1' }] });
  const s = await setup(t, providerFixture({ chat: { content } }));
  const input = { ...attributeInput(), uncast: ['林晚'] };
  const result = await (await s.post('/api/attribute', input)).json();
  assert.deepEqual(result.attributions, [{ id: 'a', role: '旁白', voice: null }, { id: 'b', role: '林晚', voice: 'anxiaolan_v3.1' }, { id: 'c', role: '许伯', voice: 'longjin_v3.1' }]);
  const payload = JSON.parse(s.calls[0].options.body).messages.at(-1).content;
  assert.deepEqual(JSON.parse(payload).uncast, ['林晚']);
});
test('unknown, empty and overlong speaker names stay unmatched', async t => {
  const content = JSON.stringify({ segments: [{ id: '1', speaker: 'unknown' }, { id: '2', speaker: '  ' }, { id: '3', speaker: '名'.repeat(31) }] });
  const s = await setup(t, providerFixture({ chat: { content } }));
  const result = await (await s.post('/api/attribute', attributeInput())).json();
  assert.deepEqual(result.attributions.map(a => a.role), [null, null, null]);
});
test('a full 20,000-character chapter fits the attribution request body limit', async t => {
  const s = await setup(t, providerFixture({ chat: { content: '{"segments":[]}' } }));
  const segments = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, text: String.fromCharCode(1).repeat(500) }));
  const response = await s.post('/api/attribute', { consent: true, roles: ['旁白'], segments });
  assert.equal(response.status, 200);
  assert((await response.json()).attributions.every(a => a.role === null));
});
test('malformed AI output fails safely without automatic retry', async t => {
  const s = await setup(t, providerFixture({ chat: { content: '我觉得第一段是旁白。' } }));
  const response = await s.post('/api/attribute', attributeInput());
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /解析|校对/);
  assert.equal(s.calls.length, 1);
});
test('upstream chat authentication failure is sanitized and never auto-retried', async t => {
  const s = await setup(t, providerFixture({ chat: { status: 401 } }));
  const response = await s.post('/api/attribute', attributeInput());
  assert.equal(response.status, 502);
  const result = await response.json();
  assert.match(result.error, /密钥/);
  assert(!JSON.stringify(result).includes('local-test-secret'));
  assert.equal(s.calls.length, 1);
});
test('occupied preview port does not silently change the browser storage origin', { timeout: 10000 }, async t => {
  const s = await setup(t, providerFixture(), {});
  const child = spawn(process.execPath, [fileURLToPath(new URL('../preview.mjs', import.meta.url))], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, PORT: new URL(s.base).port, DASHSCOPE_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit'); }
  });
  const result = await new Promise((resolve, reject) => {
    let output = '', errors = '';
    child.stdout.on('data', data => { output += data; if (output.includes('"url"')) resolve({ code: null, output, errors }); });
    child.stderr.on('data', data => errors += data);
    child.once('exit', code => resolve({ code, output, errors }));
    child.once('error', reject);
  });
  assert.equal(result.code, 1, 'an occupied port must not start a second origin');
  assert.match(result.errors, /端口.*占用/);
  assert.equal(result.output, '');
});
