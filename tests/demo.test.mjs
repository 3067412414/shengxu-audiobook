import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { providerFixture } from './audio-fixture.mjs';
import { createStudioServer } from '../server.mjs';
import { parseWav } from '../audio.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(join(root, 'demo-assets', 'manifest.json'), 'utf8'));
const seedProject = manifest.seed.projects[0];
const seedSegments = seedProject.chapters[0].segments;
const voiceOf = id => seedProject.roles.find(r => r.id === id).voice;

async function setup(t, { demo = true, env = {}, dataDir } = {}) {
  const dir = dataDir || await mkdtemp(join(tmpdir(), 'shengxu-demo-'));
  const provider = providerFixture();
  const server = createStudioServer({ env, dataDir: dir, fetchImpl: provider.fetchImpl, demo });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); if (!dataDir) await rm(dir, { recursive: true, force: true }); });
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { base, post, dir, calls: provider.calls };
}

test('demo mode is configured without any key and exposes the seeded real chapter', async t => {
  const s = await setup(t);
  const config = await (await fetch(s.base + '/api/config')).json();
  assert.equal(config.demo, true);
  assert.equal(config.configured, true);
  assert.deepEqual(config.missing, []);
  const seed = await (await fetch(s.base + '/api/demo-seed')).json();
  assert.equal(seed.version, 1);
  assert.equal(seed.projects[0].chapters[0].segments.length, 69);
  assert.equal(seed.projects[0].roles.length, 5);
  for (const segment of seed.projects[0].chapters[0].segments) {
    assert.equal(segment.confirmed, true);
    assert.equal(segment.audio.provider, 'dashscope');
    assert.ok(segment.audio.duration > 0);
    assert.equal(segment.audio.text, segment.text);
    assert.equal(segment.audio.voice, seed.projects[0].roles.find(r => r.id === segment.role).voice);
  }
  assert.equal(s.calls.length, 0);
});

test('full mode keeps demo endpoints closed', async t => {
  const s = await setup(t, { demo: false, env: { DASHSCOPE_API_KEY: 'local-test-secret' } });
  const config = await (await fetch(s.base + '/api/config')).json();
  assert.ok(!config.demo);
  assert.equal((await fetch(s.base + '/api/demo-seed')).status, 404);
});

test('demo synthesis replays recorded Qwen audio instantly with zero upstream calls', async t => {
  const s = await setup(t);
  const segment = seedSegments[3];
  const input = { id: randomUUID(), text: segment.text, voice: segment.audio.voice, consent: true };
  const response = await s.post('/api/jobs', input);
  assert.equal(response.status, 200);
  const job = await response.json();
  assert.equal(job.status, 'completed');
  assert.equal(job.audio.text, segment.text);
  assert.equal(job.audio.voice, segment.audio.voice);
  assert.equal(job.audio.duration, segment.audio.duration);
  assert.notEqual(job.audio.id, segment.audio.id);
  const wav = await fetch(`${s.base}/api/audio/${job.audio.id}.wav`);
  assert.equal(wav.status, 200);
  const bytes = Buffer.from(await wav.arrayBuffer());
  assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
  const original = await readFile(join(root, 'demo-assets', 'audio', `${segment.audio.id}.wav`));
  assert.ok(bytes.equals(original));
  const again = await (await s.post('/api/jobs', input)).json();
  assert.equal(again.id, job.id);
  assert.equal(s.calls.length, 0);
});

test('demo synthesis refuses text without a recorded pair and explains why', async t => {
  const s = await setup(t);
  const response = await s.post('/api/jobs', { id: randomUUID(), text: '这段文字从来没有合成过。', voice: 'longshu_v3.1', consent: true });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(body.error, /演示/);
  assert.equal(s.calls.length, 0);
});

test('demo AI proofread replays the recorded receipt with real usage and saves a local receipt', async t => {
  const s = await setup(t);
  const input = {
    consent: true,
    roles: ['旁白'],
    usedVoices: ['longshu_v3.1'],
    uncast: [],
    segments: seedSegments.map(segment => ({ id: segment.id, text: segment.text }))
  };
  const response = await s.post('/api/attribute', input);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.attributions.length, 69);
  assert.deepEqual(result.usage, manifest.attribution.usage);
  const created = result.attributions.filter(a => a.role && a.role !== '旁白');
  assert.ok(created.length >= 30);
  for (const item of created) assert.ok(item.voice, `${item.role} 应带回放音色`);
  assert.equal(result.attributions[0].role, '旁白');
  assert.equal(result.attributions[0].voice, null);
  const receipts = await readdir(join(s.dir, 'attributions'));
  assert.equal(receipts.length, 1);
  const receipt = JSON.parse(await readFile(join(s.dir, 'attributions', receipts[0]), 'utf8'));
  assert.equal(receipt.rawContent, manifest.attribution.rawContent);
  assert.equal(receipt.matched, 69);
  assert.equal(s.calls.length, 0);
});

test('demo AI proofread refuses edited chapters without touching the upstream', async t => {
  const s = await setup(t);
  const segments = seedSegments.map(segment => ({ id: segment.id, text: segment.text }));
  segments[10].text = '被改写过的一句台词。';
  const response = await s.post('/api/attribute', { consent: true, roles: ['旁白'], segments });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /演示/);
  await assert.rejects(readdir(join(s.dir, 'attributions')), { code: 'ENOENT' });
  assert.equal(s.calls.length, 0);
});

test('demo chapter export concatenates the recorded WAVs', async t => {
  const s = await setup(t);
  const segments = seedSegments.map(segment => ({ audioId: segment.audio.id, confirmed: true, text: segment.text, voice: voiceOf(segment.role), pause: 300 }));
  const response = await s.post('/api/export', { format: 'wav', segments });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/wav');
  const { pcm } = parseWav(Buffer.from(await response.arrayBuffer()));
  const expected = seedSegments.reduce((total, segment) => total + Math.round(segment.audio.duration * 48000) + 300 * 48, 0);
  assert.equal(pcm.length, expected);
  assert.equal(s.calls.length, 0);
});

test('demo assets survive a restart on the same data directory', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'shengxu-demo-restart-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const first = await setup(t, { dataDir: dir });
  const segment = seedSegments[0];
  const job = await (await first.post('/api/jobs', { id: randomUUID(), text: segment.text, voice: segment.audio.voice, consent: true })).json();
  await new Promise(resolve => setTimeout(resolve, 20));
  const provider = providerFixture();
  const second = createStudioServer({ env: {}, dataDir: dir, fetchImpl: provider.fetchImpl, demo: true });
  second.listen(0, '127.0.0.1'); await once(second, 'listening');
  t.after(() => new Promise(resolve => second.close(resolve)));
  const base = `http://127.0.0.1:${second.address().port}`;
  const restarted = await (await fetch(`${base}/api/jobs/${job.id}`)).json();
  assert.equal(restarted.status, 'completed');
  assert.equal((await fetch(`${base}/api/audio/${job.audio.id}.wav`)).status, 200);
  assert.equal(provider.calls.length, 0);
});