import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createStudioServer } from '../server.mjs';
import { fixtureWav, providerFixture, testEnvironment } from './audio-fixture.mjs';

const uri = buffer => 'data:audio/wav;base64,' + buffer.toString('base64');
const sample = () => uri(fixtureWav(12));
async function setup(t, provider = providerFixture(), env = testEnvironment, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'shengxu-clone-'));
  const server = createStudioServer({ env, dataDir, fetchImpl: provider.fetchImpl, ...options });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(dataDir, { recursive: true, force: true }); });
  const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const cloneInput = () => ({ name: '我的声音', audio: sample(), consent: true });
  return { base, post, cloneInput, dataDir, ...provider };
}

test('create sends the documented enrollment contract and stores an OK voice', async t => {
  const s = await setup(t);
  const response = await s.post('/api/voices/clone', s.cloneInput());
  assert.equal(response.status, 200);
  const record = await response.json();
  assert.equal(record.name, '我的声音');
  assert.equal(record.targetModel, 'qwen-audio-3.1-tts-flash');
  assert.equal(record.status, 'OK');
  assert.match(record.id, /^qwen-audio-3\.1-tts-flash-sx[a-z0-9]{6}-fixture01$/);
  assert.equal(s.calls[0].address, 'https://maas.qianwenaiapi.com/api/v1/services/audio/tts/customization');
  const body = JSON.parse(s.calls[0].options.body);
  assert.equal(body.model, 'voice-enrollment');
  assert.equal(body.input.action, 'create_voice');
  assert.equal(body.input.target_model, 'qwen-audio-3.1-tts-flash');
  assert.match(body.input.prefix, /^sx[a-z0-9]{6}$/);
  assert.equal(body.input.audio, s.cloneInput().audio);
  assert.deepEqual(body.input.language_hints, ['zh']);
  assert.equal(s.calls[0].options.headers.Authorization, 'Bearer local-test-secret');
  assert.equal(JSON.parse(s.calls[1].options.body).input.action, 'query_voice');
  const saved = JSON.parse(await readFile(join(s.dataDir, 'cloned-voices.json'), 'utf8'));
  assert.equal(saved.length, 1);
  assert(!JSON.stringify(saved).includes('local-test-secret'));
  assert(!JSON.stringify(record).includes('local-test-secret'));
});
test('create refuses without consent, valid name, WAV shape or duration before any call', async t => {
  const s = await setup(t);
  assert.equal((await s.post('/api/voices/clone', { ...s.cloneInput(), consent: false })).status, 400);
  assert.equal((await s.post('/api/voices/clone', { ...s.cloneInput(), name: ' ' })).status, 400);
  assert.equal((await s.post('/api/voices/clone', { ...s.cloneInput(), name: '名'.repeat(13) })).status, 400);
  assert.equal((await s.post('/api/voices/clone', { ...s.cloneInput(), audio: 'data:audio/mp3;base64,AAAA' })).status, 400);
  assert.equal((await s.post('/api/voices/clone', { ...s.cloneInput(), audio: uri(fixtureWav(5)) })).status, 400);
  assert.equal((await s.post('/api/voices/clone', { ...s.cloneInput(), audio: uri(fixtureWav(61)) })).status, 400);
  assert.equal((await s.post('/api/voices/clone', s.cloneInput(), { origin: 'http://attacker.invalid' })).status, 403);
  assert.equal(s.calls.length, 0);
});
test('unconfigured backend and unsupported model or endpoint refuse before any call', async t => {
  const unconfigured = await setup(t, providerFixture(), {});
  assert.equal((await unconfigured.post('/api/voices/clone', unconfigured.cloneInput())).status, 503);
  assert.equal(unconfigured.calls.length, 0);
  const s = await setup(t);
  await s.post('/api/settings', { ttsModel: 'my-custom-tts' });
  assert.equal((await s.post('/api/voices/clone', s.cloneInput())).status, 400);
  await s.post('/api/settings', { ttsModel: 'qwen-audio-3.1-tts-flash', ttsEndpoint: 'https://example.com/v1/tts' });
  assert.equal((await s.post('/api/voices/clone', s.cloneInput())).status, 400);
  assert.equal(s.calls.length, 0);
});
test('UNDEPLOYED sample is rejected with re-record guidance and never stored', async t => {
  const s = await setup(t, providerFixture({ clone: { status: 'UNDEPLOYED' } }));
  const response = await s.post('/api/voices/clone', s.cloneInput());
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /审核/);
  await assert.rejects(readFile(join(s.dataDir, 'cloned-voices.json'), 'utf8'), { code: 'ENOENT' });
});
test('review timeout stores DEPLOYING after exhausting the poll budget', async t => {
  const s = await setup(t, providerFixture({ clone: { sequence: Array(4).fill('DEPLOYING') } }), testEnvironment, { clonePollMs: 5, clonePollTries: 3 });
  const record = await (await s.post('/api/voices/clone', s.cloneInput())).json();
  assert.equal(record.status, 'DEPLOYING');
  assert.equal(s.calls.filter(c => JSON.parse(c.options.body).input.action === 'query_voice').length, 3);
});
test('quota exhaustion and upstream auth failure are actionable and never auto-retried', async t => {
  const quota = await setup(t, providerFixture({ clone: { createStatus: 400, createCode: 'VoiceQuotaExceeded' } }));
  const response = await quota.post('/api/voices/clone', quota.cloneInput());
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /配额/);
  assert.equal(quota.calls.length, 1);
  const auth = await setup(t, providerFixture({ clone: { createStatus: 401 } }));
  const authResponse = await auth.post('/api/voices/clone', auth.cloneInput());
  assert.equal(authResponse.status, 502);
  assert.match((await authResponse.json()).error, /密钥/);
  assert.equal(auth.calls.length, 1);
});
test('demo mode refuses clone creation', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'shengxu-clone-demo-'));
  const server = createStudioServer({ env: testEnvironment, dataDir, demo: true, fetchImpl: providerFixture().fetchImpl });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(base + '/api/voices/clone', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ name: '我的声音', audio: sample(), consent: true }) });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /演示/);
});