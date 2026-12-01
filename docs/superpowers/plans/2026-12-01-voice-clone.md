# 克隆音色功能 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在本机完整版声叙中新增「网页录音 → 千问音色复刻 → 克隆音色入目录 → 指派角色配音」子系统，含列表与删除管理。

**Architecture:** 服务端新增克隆音色存储（data/cloned-voices.json）与三个同源 API（创建/列表/删除），创建请求内轮询平台审核；浏览器录音经 Web Audio 重采样为 24kHz 单声道 WAV 16-bit 后 Base64 直传；克隆音色合并进现有音色目录，合成链路零改动（voice ID 透传）。

**Tech Stack:** Node ≥20 原生 http/fs（无新依赖）、plain JS ESM 前端、MediaRecorder + AudioContext/OfflineAudioContext、playwright-core + 本机 Chrome（假麦克风旗标）、node:test。

**Spec:** `docs/superpowers/specs/2026-12-01-voice-clone-design.md`

## Global Constraints

- 零付费自动化：所有测试用 `tests/audio-fixture.mjs` 夹具回放；任何真实平台调用（含免费创建）必须先经用户明确授权；失败不自动重试。
- 密钥纪律：key 仅服务端持有；克隆 API 响应与日志不得含 key；浏览器只调同源 API。
-  NEVER 更新 git config；提交用环境变量身份：`GIT_AUTHOR_NAME=3067412414 GIT_AUTHOR_EMAIL=51852882+3067412414@users.noreply.github.com GIT_COMMITTER_NAME=3067412414 GIT_COMMITTER_EMAIL=51852882+3067412414@users.noreply.github.com git commit -m "…"`。
- 平台合同：customization 地址 = 当前 TTS endpoint 尾段 `SpeechSynthesizer` 替换为 `customization`；`model: "voice-enrollment"`；`target_model` 限 `['qwen-audio-3.1-tts-plus','qwen-audio-3.1-tts-flash','qwen-audio-3.0-tts-plus','qwen-audio-3.0-tts-flash']`；`prefix` = `sx`＋6 位随机小写字母数字；`language_hints: ["zh"]`；样本 WAV 16-bit、≥16kHz、10–60 秒、≤10MB。
- 审核三态：DEPLOYING / OK / UNDEPLOYED；UNDEPLOYED 不入库；轮询默认间隔 1000ms、上限 60 次（可注入测试值）。
- 界面文案全中文；错误提示可操作、不静默。
- 演示模式（服务端 demo=true 与静态站）不启用克隆：服务端克隆 API 返回 400；静态站隐藏音色库入口。
- AI 校对目录不含克隆音色（克隆仅人工指派）。
- 工作目录：`C:/Users/Administrator/Documents/Qoder/2026-11-18/9cc79bf4/voice-studio`（git 仓库 main）。所有相对路径基于此。

---

### Task 1: 服务端纯合同模块 voice-clone.mjs

**Files:**
- Create: `voice-clone.mjs`
- Modify: `web/voices.mjs`（追加导出 CLONE_TARGET_MODELS）
- Test: `tests/voice-clone.test.mjs`
- Modify: `package.json`（test 脚本加入新测试文件）

**Interfaces:**
- Consumes: 无（纯函数）
- Produces: `CLONE_TARGET_MODELS: string[]`（来自 web/voices.mjs）、`MAX_SAMPLE_BYTES: number`、`customizationEndpoint(ttsEndpoint: string): string|null`、`makePrefix(random?: () => number): string`、`decodeSampleUri(audio: unknown): Buffer|null`、`parseSampleWav(buffer: Buffer): { seconds, rate, channels }`（违例 throw Error(中文消息)）

- [ ] **Step 1: 写失败测试** `tests/voice-clone.test.mjs`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { customizationEndpoint, makePrefix, decodeSampleUri, parseSampleWav, MAX_SAMPLE_BYTES } from '../voice-clone.mjs';
import { CLONE_TARGET_MODELS } from '../web/voices.mjs';
import { fixtureWav } from './audio-fixture.mjs';

function wavAt(rate, seconds, channels = 1) {
  const count = Math.round(seconds * rate), data = Buffer.alloc(44 + count * channels * 2);
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(channels, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * channels * 2, 28); data.writeUInt16LE(channels * 2, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(count * channels * 2, 40);
  return data;
}
const uri = buffer => 'data:audio/wav;base64,' + buffer.toString('base64');

test('customization endpoint derives from the platform TTS mirror and rejects foreign shapes', () => {
  assert.equal(customizationEndpoint('https://maas.qianwenaiapi.com/api/v1/services/audio/tts/SpeechSynthesizer'), 'https://maas.qianwenaiapi.com/api/v1/services/audio/tts/customization');
  assert.equal(customizationEndpoint('https://example.com/v1/tts'), null);
  assert.equal(customizationEndpoint('http://maas.qianwenaiapi.com/api/v1/services/audio/tts/SpeechSynthesizer'), null);
  assert.equal(customizationEndpoint(undefined), null);
});
test('prefix is sx plus six lowercase alphanumerics', () => {
  assert.match(makePrefix(() => 0), /^sx[a-z0-9]{6}$/);
  assert.equal(makePrefix(() => 0), 'sxaaaaaa');
  assert.match(makePrefix(), /^sx[a-z0-9]{6}$/);
});
test('sample data URI decodes only the WAV base64 shape', () => {
  const wav = fixtureWav(12);
  assert.deepEqual(decodeSampleUri(uri(wav)), wav);
  assert.equal(decodeSampleUri('data:audio/mp3;base64,AAAA'), null);
  assert.equal(decodeSampleUri('https://example.com/a.wav'), null);
  assert.equal(decodeSampleUri(undefined), null);
});
test('sample WAV accepts 10-60 seconds of 16-bit >=16kHz audio', () => {
  assert.equal(parseSampleWav(fixtureWav(12)).seconds, 12);
  assert.equal(parseSampleWav(wavAt(16000, 10)).seconds, 10);
  assert.equal(parseSampleWav(wavAt(48000, 30, 2)).channels, 2);
  assert.throws(() => parseSampleWav(fixtureWav(5)), /10–60|10 到 60/);
  assert.throws(() => parseSampleWav(wavAt(24000, 61)), /10–60|10 到 60/);
  assert.throws(() => parseSampleWav(wavAt(8000, 12)), /16kHz|16 kHz/);
  assert.throws(() => parseSampleWav(Buffer.alloc(MAX_SAMPLE_BYTES + 1)), /10MB|10 MB/);
  assert.throws(() => parseSampleWav(Buffer.from('not a wav at all ....................')), /WAV/);
});
test('supported clone target models include the project default', () => {
  assert(CLONE_TARGET_MODELS.includes('qwen-audio-3.1-tts-flash'));
  assert.equal(CLONE_TARGET_MODELS.length, 4);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/voice-clone.test.mjs`
Expected: FAIL（`ERR_MODULE_NOT_FOUND: voice-clone.mjs`）

- [ ] **Step 3: 实现** `voice-clone.mjs`

```js
export const MAX_SAMPLE_BYTES = 10 * 1024 * 1024;
export function customizationEndpoint(ttsEndpoint) {
  if (typeof ttsEndpoint !== 'string' || !ttsEndpoint.endsWith('/SpeechSynthesizer')) return null;
  const base = ttsEndpoint.slice(0, -'/SpeechSynthesizer'.length);
  try {
    const address = new URL(`${base}/customization`);
    if (address.protocol !== 'https:' || address.username || address.password) return null;
    return address.href;
  } catch { return null; }
}
export function makePrefix(random = Math.random) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = 'sx';
  for (let i = 0; i < 6; i++) out += alphabet[Math.floor(random() * alphabet.length)];
  return out;
}
export function decodeSampleUri(audio) {
  const prefix = 'data:audio/wav;base64,';
  if (typeof audio !== 'string' || !audio.startsWith(prefix)) return null;
  return Buffer.from(audio.slice(prefix.length), 'base64');
}
export function parseSampleWav(buffer) {
  if (buffer.length < 44 || buffer.length > MAX_SAMPLE_BYTES) throw new Error('样本需为不超过 10MB 的 WAV 音频');
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') throw new Error('样本不是有效的 WAV 音频');
  let format = null, dataBytes = 0;
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const name = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > buffer.length) throw new Error('样本 WAV 数据不完整');
    if (name === 'fmt ') format = buffer.subarray(start, start + size);
    if (name === 'data') dataBytes = size;
    offset = start + size + (size % 2);
  }
  if (!format || format.length < 16 || !dataBytes) throw new Error('样本 WAV 缺少音频数据');
  const channels = format.readUInt16LE(2), rate = format.readUInt32LE(4), bits = format.readUInt16LE(14);
  if (format.readUInt16LE(0) !== 1 || bits !== 16 || ![1, 2].includes(channels)) throw new Error('样本需为 16-bit PCM 单声道或双声道 WAV');
  if (rate < 16000) throw new Error('样本采样率需不低于 16kHz');
  const seconds = dataBytes / (rate * channels * 2);
  if (seconds < 10 || seconds > 60) throw new Error('样本时长需在 10–60 秒之间');
  return { seconds, rate, channels };
}
```

`web/voices.mjs` 末尾追加：

```js
export const CLONE_TARGET_MODELS = ['qwen-audio-3.1-tts-plus', 'qwen-audio-3.1-tts-flash', 'qwen-audio-3.0-tts-plus', 'qwen-audio-3.0-tts-flash'];
```

- [ ] **Step 4: 运行确认通过**

Run: `node --test tests/voice-clone.test.mjs`
Expected: PASS（6 tests）

- [ ] **Step 5: 把新测试挂进 npm test**

`package.json` 的 `test` 脚本改为：
`node --test tests/model.test.mjs tests/audio.test.mjs tests/server.test.mjs tests/server-settings.test.mjs tests/demo.test.mjs tests/voice-clone.test.mjs`
Run: `npm test`
Expected: 全绿（原 56 + 6）

- [ ] **Step 6: Commit**

```bash
git add voice-clone.mjs web/voices.mjs tests/voice-clone.test.mjs package.json
GIT_AUTHOR_NAME=3067412414 GIT_AUTHOR_EMAIL=51852882+3067412414@users.noreply.github.com GIT_COMMITTER_NAME=3067412414 GIT_COMMITTER_EMAIL=51852882+3067412414@users.noreply.github.com git commit -m "克隆音色：平台合同纯函数与样本 WAV 校验（TDD）"
```

---

### Task 2: 浏览器音频纯函数 web/clone-audio.mjs

**Files:**
- Create: `web/clone-audio.mjs`（本任务只含纯函数；录音编排 startRecording 在 Task 5 追加）
- Test: `tests/clone-audio.test.mjs`
- Modify: `package.json`（test 脚本追加）

**Interfaces:**
- Consumes: 无
- Produces: `downmixResample(channels: Float32Array[], fromRate: number, toRate?: number): Float32Array`（默认 24000，线性插值）、`encodeWav16Mono(samples: Float32Array, sampleRate?: number): Uint8Array`（44 头＋PCM16）、`wavDataUri(bytes: Uint8Array): string`

- [ ] **Step 1: 写失败测试** `tests/clone-audio.test.mjs`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { downmixResample, encodeWav16Mono, wavDataUri } from '../web/clone-audio.mjs';
import { parseWav } from '../audio.mjs';

test('downmix averages channels and resamples linearly to 24kHz', () => {
  const left = new Float32Array([0, 1, 0, 1]), right = new Float32Array([1, 0, 1, 0]);
  const mono = downmixResample([left, right], 48000);
  assert.equal(mono.length, 2);
  assert.deepEqual([...mono], [0.5, 0.5]);
  const ramp = new Float32Array([0, 1, 2, 3]);
  assert.deepEqual([...downmixResample([ramp], 24000)], [0, 1, 2, 3]);
  const half = downmixResample([new Float32Array([0, 1])], 48000);
  assert.equal(half.length, 1); assert.equal(half[0], 0);
});
test('encoded WAV is a playable 24kHz mono 16-bit file with measured duration', () => {
  const samples = new Float32Array(24000 * 12);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 50) * 0.5;
  const bytes = encodeWav16Mono(samples);
  const { duration } = parseWav(Buffer.from(bytes));
  assert.equal(duration, 12);
  const clipped = encodeWav16Mono(new Float32Array([2, -2]));
  const view = new DataView(clipped.buffer, clipped.byteOffset, clipped.byteLength);
  assert.equal(view.getInt16(44, true), 32767);
  assert.equal(view.getInt16(46, true), -32768);
});
test('data URI round-trips through base64 with the WAV mime prefix', () => {
  const bytes = encodeWav16Mono(new Float32Array(24000));
  const uri = wavDataUri(bytes);
  assert(uri.startsWith('data:audio/wav;base64,'));
  assert.deepEqual(Buffer.from(uri.slice('data:audio/wav;base64,'.length), 'base64'), Buffer.from(bytes));
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/clone-audio.test.mjs`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** `web/clone-audio.mjs`

```js
export function downmixResample(channels, fromRate, toRate = 24000) {
  const mono = new Float32Array(channels[0].length);
  for (let i = 0; i < mono.length; i++) {
    let sum = 0;
    for (const channel of channels) sum += channel[i];
    mono[i] = sum / channels.length;
  }
  if (fromRate === toRate) return mono;
  const ratio = fromRate / toRate, length = Math.floor(mono.length / ratio), out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const position = i * ratio, left = Math.floor(position), fraction = position - left;
    const a = mono[left] ?? 0, b = mono[left + 1] ?? a;
    out[i] = a + (b - a) * fraction;
  }
  return out;
}
export function encodeWav16Mono(samples, sampleRate = 24000) {
  const bytes = new Uint8Array(44 + samples.length * 2), view = new DataView(bytes.buffer);
  const text = (offset, value) => { for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}
export function wavDataUri(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:audio/wav;base64,' + btoa(binary);
}
```

- [ ] **Step 4: 运行确认通过**

Run: `node --test tests/clone-audio.test.mjs`
Expected: PASS（3 tests）

- [ ] **Step 5: 挂进 npm test 并全量回归**

`package.json` test 脚本追加 `tests/clone-audio.test.mjs`。
Run: `npm test`
Expected: 全绿

- [ ] **Step 6: Commit**

```bash
git add web/clone-audio.mjs tests/clone-audio.test.mjs package.json
GIT_AUTHOR_NAME=3067412414 GIT_AUTHOR_EMAIL=51852882+3067412414@users.noreply.github.com GIT_COMMITTER_NAME=3067412414 GIT_COMMITTER_EMAIL=51852882+3067412414@users.noreply.github.com git commit -m "克隆音色：浏览器重采样与 WAV16 编码纯函数（TDD）"
```

---

### Task 3: 服务端创建克隆音色 API（含审核轮询）

**Files:**
- Modify: `server.mjs`（import、readJsonRequest 限额、createStudioServer 参数、存储与 createClone、POST 路由）
- Modify: `tests/audio-fixture.mjs`（providerFixture 增加 clone 分支）
- Test: `tests/server-clone.test.mjs`（新建）
- Modify: `package.json`（test 脚本追加）

**Interfaces:**
- Consumes: Task 1 的 `customizationEndpoint / makePrefix / decodeSampleUri / parseSampleWav`（import 自 `./voice-clone.mjs`）、`CLONE_TARGET_MODELS`（import 自 `./web/voices.mjs`）
- Produces: `POST /api/voices/clone` body `{ name, audio, consent }` → 200 记录 `{ id, name, prefix, targetModel, status, createdAt }`；`createStudioServer` 新可选参数 `clonePollMs = 1000, clonePollTries = 60`；夹具 `providerFixture({ clone: { status?, sequence?, createStatus?, createCode?, deleteStatus? } })`；服务端内部 `cloned: Array`、`cloneCall(endpoint, input)`、`cloneVoiceAllowed(id)`（Task 4 复用）

- [ ] **Step 1: 夹具扩展** `tests/audio-fixture.mjs`：`providerFixture` 参数加 `clone = {}`；在 chat 分支之后、合成 POST 分支之前插入：

```js
    if (String(address).includes('/customization')) {
      const body = JSON.parse(options.body);
      const action = body.input?.action;
      if (action === 'create_voice' && clone.createStatus && clone.createStatus !== 200) return Response.json({ code: clone.createCode || 'InternalError', message: 'fixture rejection' }, { status: clone.createStatus });
      if (action === 'create_voice') return Response.json({ request_id: 'clone-test', output: { voice_id: `${body.input.target_model}-${body.input.prefix}-fixture01` }, usage: { count: 1 } });
      if (action === 'query_voice') {
        const status = clone.sequence?.length ? clone.sequence.shift() : (clone.status ?? 'OK');
        return Response.json({ request_id: 'clone-test', output: { voice_id: body.input.voice_id, status, target_model: 'qwen-audio-3.1-tts-flash', gmt_create: '2026-12-01 00:00:00', gmt_modified: '2026-12-01 00:00:00' }, usage: { count: 1 } });
      }
      if (action === 'delete_voice') {
        if (clone.deleteStatus && clone.deleteStatus !== 200) return Response.json({ code: 'InternalError', message: 'fixture rejection' }, { status: clone.deleteStatus });
        return Response.json({ request_id: 'clone-test', output: {}, usage: { count: 1 } });
      }
      return Response.json({ request_id: 'clone-test', output: { voice_list: [] }, usage: { count: 1 } });
    }
```

- [ ] **Step 2: 写失败测试** `tests/server-clone.test.mjs`

```js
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
  assert.equal((await (await fetch(s.base + '/api/voices/cloned')).json()).length, 0);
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
```

- [ ] **Step 3: 运行确认失败**

Run: `node --test tests/server-clone.test.mjs`
Expected: FAIL（404 接口不存在 / 断言失败）

- [ ] **Step 4: 实现 server.mjs 改动**

import 行（server.mjs:7-9 区域）追加：
```js
import { CLONE_TARGET_MODELS } from './web/voices.mjs';
import { customizationEndpoint, makePrefix, decodeSampleUri, parseSampleWav } from './voice-clone.mjs';
```
（CLONE_TARGET_MODELS 可与现有 voices.mjs import 合并为一行。）

`readJsonRequest` 限额行（server.mjs:30）改为：
```js
  const limit = req.url === '/api/export' ? 2 * 1024 * 1024 : req.url === '/api/attribute' ? 256 * 1024 : req.url === '/api/voices/clone' ? 14 * 1024 * 1024 : 64 * 1024;
```

`createStudioServer` 签名（server.mjs:40）追加参数：
```js
export function createStudioServer({ env = process.env, dataDir = join(root, 'data'), fetchImpl = fetch, demo = env.SHENGXU_DEMO === '1', clonePollMs = 1000, clonePollTries = 60 } = {}) {
```

在 `const voiceCatalog = …`（server.mjs:58）之后插入存储与合同调用：
```js
  const clonedPath = join(dataDir, 'cloned-voices.json');
  let cloned = [];
  try {
    const raw = JSON.parse(readFileSync(clonedPath, 'utf8'));
    if (Array.isArray(raw)) cloned = raw.filter(v => v && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.targetModel === 'string' && ['OK', 'DEPLOYING'].includes(v.status));
  } catch {}
  let cloning = false;
  const saveCloned = () => writeJson(clonedPath, cloned);
  const cloneVoiceAllowed = id => cloned.some(v => v.id === id && v.status === 'OK' && v.targetModel === current().model);
  async function cloneCall(endpoint, input) {
    const cfg = current();
    const response = await fetchImpl(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'voice-enrollment', input })
    });
    if (!response.ok) {
      const text = (await readLimited(response.body, 64 * 1024)).toString('utf8');
      let code = '';
      try { code = JSON.parse(text).code || ''; } catch {}
      throw fail(502, /quota|limit|exceed/i.test(code) ? '自定义音色配额已满（每账号 1000 个），请先在音色库删除不再使用的克隆音色再重试。' : upstreamMessage(response.status));
    }
    return JSON.parse((await readLimited(response.body, 1024 * 1024)).toString('utf8'));
  }
  async function createClone(input) {
    if (demo) throw fail(400, '演示模式不支持克隆音色；请在本机运行完整版。');
    if (!isConfigured()) throw fail(503, '请先在设置面板或本机 .env 中配置 DASHSCOPE_API_KEY。');
    if (!input || input.consent !== true || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 12) throw fail(400, '请确认声音权利授权，并提供 1–12 字的克隆音色名称。');
    const buffer = decodeSampleUri(input.audio);
    if (!buffer) throw fail(400, '样本需为网页内录制的 WAV Base64 Data URI。');
    try { parseSampleWav(buffer); } catch (error) { throw fail(400, error.message); }
    const cfg = current();
    if (!CLONE_TARGET_MODELS.includes(cfg.model)) throw fail(400, `当前 TTS 模型 ${cfg.model} 不支持音色复刻；请在设置中切换为 qwen-audio-3.1-tts-flash 等支持模型。`);
    const endpoint = customizationEndpoint(cfg.endpoint);
    if (!endpoint) throw fail(400, '当前 TTS 接口不支持音色复刻；请在设置中恢复默认千问 TTS 接口。');
    if (cloning) throw fail(409, '已有克隆音色正在创建，请等待完成');
    cloning = true;
    try {
      const prefix = makePrefix();
      const created = await cloneCall(endpoint, { action: 'create_voice', target_model: cfg.model, prefix, audio: input.audio, language_hints: ['zh'] });
      const id = created.output?.voice_id;
      if (typeof id !== 'string' || !id) throw fail(502, '千问 AI 平台未返回音色 ID，创建结果未确认；请先在平台核对音色列表后再重试。');
      let status = 'DEPLOYING';
      for (let i = 0; i < clonePollTries; i++) {
        await new Promise(resolve => setTimeout(resolve, clonePollMs));
        const queried = await cloneCall(endpoint, { action: 'query_voice', voice_id: id });
        status = queried.output?.status || 'DEPLOYING';
        if (status === 'OK') break;
        if (status === 'UNDEPLOYED') throw fail(400, '样本未通过平台审核（常见原因：噪声、多人声、敏感内容），请安静环境重录。');
      }
      const record = { id, name: input.name.trim(), prefix, targetModel: cfg.model, status, createdAt: Date.now() };
      cloned.push(record);
      await saveCloned();
      return record;
    } finally { cloning = false; }
  }
```

POST 路由分支（`if (path === '/api/settings') {…}` 之后、`throw fail(404, '接口不存在')` 之前）插入：
```js
        if (path === '/api/voices/clone') { json(200, await createClone(input)); return; }
```

- [ ] **Step 5: 运行确认通过**

Run: `node --test tests/server-clone.test.mjs`
Expected: PASS（7 tests；注意 UNDEPLOYED 用例依赖 Task 4 的 GET 列表路由——若本任务先跑该断言会 404，则把该断言改为读 `join(s.dataDir,'cloned-voices.json')` 不存在或空数组：`await assert.rejects(readFile(join(s.dataDir, 'cloned-voices.json'), 'utf8'), { code: 'ENOENT' })`，Task 4 再改回 GET 断言）

- [ ] **Step 6: 全量回归**

Run: `npm test`（先把 `tests/server-clone.test.mjs` 加入 test 脚本）
Expected: 全绿

- [ ] **Step 7: Commit**

```bash
git add server.mjs tests/audio-fixture.mjs tests/server-clone.test.mjs package.json
GIT_AUTHOR_NAME=3067412414 GIT_AUTHOR_EMAIL=51852882+3067412414@users.noreply.github.com GIT_COMMITTER_NAME=3067412414 GIT_COMMITTER_EMAIL=51852882+3067412414@users.noreply.github.com git commit -m "克隆音色：创建 API 与审核轮询（TDD，夹具零付费）"
```

---

### Task 4: 列表/删除 API 与现有链路接合

**Files:**
- Modify: `server.mjs`（listCloned/deleteCloned、GET/DELETE 路由、configPayload.cloned、submit 校验）
- Test: `tests/server-clone.test.mjs`（追加用例；把 Task 3 的 ENOENT 断言改回 GET 列表断言）

**Interfaces:**
- Consumes: Task 3 的 `cloned / saveCloned / cloneCall / cloneVoiceAllowed / customizationEndpoint`
- Produces: `GET /api/voices/cloned` → 200 记录数组（DEPLOYING 顺带免费刷新；刷新得 UNDEPLOYED 则移除记录）；`DELETE /api/voices/cloned/:id` → 200 `{ deleted: id }`（平台先、本地后）；`/api/config` 增加 `cloned` 字段（仅 targetModel === 当前模型）；生成校验接受 OK 且模型匹配的克隆 id

- [ ] **Step 1: 写失败测试**（追加到 tests/server-clone.test.mjs）

```js
test('list refreshes DEPLOYING voices for free and drops UNDEPLOYED ones', async t => {
  const s = await setup(t, providerFixture({ clone: { sequence: [...Array(3).fill('DEPLOYING'), 'OK'] } }), testEnvironment, { clonePollMs: 5, clonePollTries: 3 });
  const record = await (await s.post('/api/voices/clone', s.cloneInput())).json();
  assert.equal(record.status, 'DEPLOYING');
  const list = await (await fetch(s.base + '/api/voices/cloned')).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].status, 'OK');
  const saved = JSON.parse(await readFile(join(s.dataDir, 'cloned-voices.json'), 'utf8'));
  assert.equal(saved[0].status, 'OK');
});
test('config exposes only clones bound to the current TTS model', async t => {
  const s = await setup(t);
  await s.post('/api/voices/clone', s.cloneInput());
  const config = await (await fetch(s.base + '/api/config')).json();
  assert.equal(config.cloned.length, 1);
  await s.post('/api/settings', { ttsModel: 'qwen-audio-3.1-tts-plus' });
  const switched = await (await fetch(s.base + '/api/config')).json();
  assert.deepEqual(switched.cloned, []);
});
test('generation accepts OK clones, rejects deploying/unknown/mismatched voices', async t => {
  const s = await setup(t, providerFixture({ delay: 20 }));
  const record = await (await s.post('/api/voices/clone', s.cloneInput())).json();
  const submit = voice => s.post('/api/jobs', { id: randomUUID(), text: '雨停了。', voice, consent: true });
  assert.equal((await submit(record.id)).status, 202);
  assert.equal((await submit('qwen-audio-3.1-tts-flash-sxzzzzzz-none')).status, 400);
  await s.post('/api/settings', { ttsModel: 'qwen-audio-3.1-tts-plus' });
  assert.equal((await submit(record.id)).status, 400);
});
test('deploying clones cannot generate', async t => {
  const s = await setup(t, providerFixture({ clone: { sequence: Array(3).fill('DEPLOYING') } }), testEnvironment, { clonePollMs: 5, clonePollTries: 3 });
  const record = await (await s.post('/api/voices/clone', s.cloneInput())).json();
  assert.equal(record.status, 'DEPLOYING');
  assert.equal((await s.post('/api/jobs', { id: randomUUID(), text: '雨停了。', voice: record.id, consent: true })).status, 400);
});
test('delete calls the platform first and keeps local state on platform failure', async t => {
  const s = await setup(t);
  const record = await (await s.post('/api/voices/clone', s.cloneInput())).json();
  const failing = await setup(t, providerFixture({ clone: { deleteStatus: 500 } }));
  const kept = await (await failing.post('/api/voices/clone', failing.cloneInput())).json();
  const response = await fetch(`${failing.base}/api/voices/cloned/${kept.id}`, { method: 'DELETE', headers: { origin: failing.base } });
  assert.equal(response.status, 502);
  assert.equal((await (await fetch(failing.base + '/api/voices/cloned')).json()).length, 1);
  const ok = await fetch(`${s.base}/api/voices/cloned/${record.id}`, { method: 'DELETE', headers: { origin: s.base } });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { deleted: record.id });
  const last = JSON.parse(s.calls.at(-1).options.body);
  assert.equal(last.input.action, 'delete_voice');
  assert.equal(last.input.voice_id, record.id);
  assert.deepEqual(await (await fetch(s.base + '/api/voices/cloned')).json(), []);
  assert.equal((await fetch(`${s.base}/api/voices/cloned/${record.id}`, { method: 'DELETE', headers: { origin: s.base } })).status, 404);
  assert.equal((await fetch(`${s.base}/api/voices/cloned/${record.id}`, { method: 'DELETE', headers: { origin: 'http://attacker.invalid' } })).status, 403);
});
test('AI attribution catalog never includes cloned voices', async t => {
  const s = await setup(t, providerFixture({ chat: { content: '{"segments":[]}' } }));
  const record = await (await s.post('/api/voices/clone', s.cloneInput())).json();
  await s.post('/api/attribute', { consent: true, roles: ['旁白'], segments: [{ id: 'a', text: '夜色漫过码头。' }] });
  const payload = JSON.parse(JSON.parse(s.calls.at(-1).options.body).messages.at(-1).content);
  assert(!payload.voices.some(v => v.id === record.id));
});
```

（文件顶部 import 追加 `import { randomUUID } from 'node:crypto';`。）

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/server-clone.test.mjs`
Expected: 新增用例 FAIL（404/405/断言失败）

- [ ] **Step 3: 实现 server.mjs 改动**

在 `createClone` 之后追加：
```js
  async function listCloned() {
    if (demo) throw fail(400, '演示模式不支持克隆音色；请在本机运行完整版。');
    const endpoint = customizationEndpoint(current().endpoint);
    let changed = false;
    for (const record of cloned) {
      if (record.status !== 'DEPLOYING' || !endpoint) continue;
      try {
        const queried = await cloneCall(endpoint, { action: 'query_voice', voice_id: record.id });
        const status = queried.output?.status;
        if (status === 'OK') { record.status = 'OK'; changed = true; }
        if (status === 'UNDEPLOYED') { record.status = 'UNDEPLOYED'; changed = true; }
      } catch {}
    }
    if (cloned.some(record => record.status === 'UNDEPLOYED')) { cloned = cloned.filter(record => record.status !== 'UNDEPLOYED'); changed = true; }
    if (changed) await saveCloned();
    return cloned;
  }
  async function deleteCloned(id) {
    if (demo) throw fail(400, '演示模式不支持克隆音色；请在本机运行完整版。');
    const record = cloned.find(v => v.id === id);
    if (!record) throw fail(404, '克隆音色不存在或已删除');
    const endpoint = customizationEndpoint(current().endpoint);
    if (!endpoint) throw fail(400, '当前 TTS 接口不支持音色管理；请在设置中恢复默认千问 TTS 接口。');
    await cloneCall(endpoint, { action: 'delete_voice', voice_id: id });
    cloned = cloned.filter(v => v.id !== id);
    await saveCloned();
    return { deleted: id };
  }
```

`configPayload`（server.mjs:56）返回对象追加字段：`cloned: cloned.filter(v => v.targetModel === cfg.model),`

`submit` 校验（server.mjs:116）中 `!voices.some(v => v.id === input.voice)` 替换为：
`!(voices.some(v => v.id === input.voice) || cloneVoiceAllowed(input.voice))`

路由：GET 分支（`if (path === '/api/config') …` 之后）插入：
```js
      if (path === '/api/voices/cloned') { json(200, await listCloned()); return; }
```
在 `if (!['GET', 'HEAD'].includes(req.method)) throw fail(405, …)` 之前插入 DELETE 分支：
```js
      if (req.method === 'DELETE') {
        if (req.headers.origin !== origin) throw fail(403, '仅允许本机同源提交');
        const match = path.match(/^\/api\/voices\/cloned\/([^/]+)$/);
        if (!match) throw fail(404, '接口不存在');
        json(200, await deleteCloned(match[1])); return;
      }
```

- [ ] **Step 4: 运行确认通过＋全量回归**

Run: `node --test tests/server-clone.test.mjs` → PASS（13 tests）
Run: `npm test` → 全绿
Run: `node tests/browser-api.mjs` 无需启动额外服务（自带夹具服务端）→ 保持绿（确认 submit 校验改动无回归）

- [ ] **Step 5: Commit**

```bash
git add server.mjs tests/server-clone.test.mjs
GIT_AUTHOR_NAME=3067412414 GIT_AUTHOR_EMAIL=51852882+3067412414@users.noreply.github.com GIT_COMMITTER_NAME=3067412414 GIT_COMMITTER_EMAIL=51852882+3067412414@users.noreply.github.com git commit -m "克隆音色：列表/删除 API 与目录、生成校验接合（TDD）"
```

---

### Task 5: 前端录音编排、音色库与克隆弹窗

**Files:**
- Modify: `web/clone-audio.mjs`（追加 startRecording）
- Modify: `web/app.mjs`（import、mergeVoices、工具栏入口、三个 modal 分支、actions、change/input/closeModal 联动、generationIssues 文案）
- Modify: `web/styles.css`（追加克隆样式块）
- Modify: `server.mjs`（staticFiles 增加 `/clone-audio.mjs`）

**Interfaces:**
- Consumes: Task 2 纯函数；Task 3/4 API（`POST /api/voices/clone`、`GET /api/voices/cloned`、`DELETE /api/voices/cloned/:id`、`config.cloned`）
- Produces: `startRecording({ maxSeconds?, onTick? }): { stop(), cancel(), done: Promise<{ bytes: Uint8Array, seconds: number, blobUrl: string }> }`；UI data-action：`voice-library / clone-new / clone-record / clone-stop / clone-submit / clone-delete / clone-delete-confirm`；modal type：`voice-library / clone / clone-delete`

- [ ] **Step 1: 追加 startRecording 到 web/clone-audio.mjs**

```js
export function startRecording({ maxSeconds = 60, onTick = () => {} } = {}) {
  let recorder = null, stream = null, timer = null, startedAt = 0, stopped = false, cancelled = false;
  const chunks = [];
  function stop() { if (!stopped && recorder && recorder.state !== 'inactive') { stopped = true; recorder.stop(); } }
  function cancel() { cancelled = true; stop(); }
  const done = (async () => {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    if (cancelled) { stream.getTracks().forEach(track => track.stop()); throw new Error('录音已取消'); }
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    const finished = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start(250);
    startedAt = Date.now();
    timer = setInterval(() => {
      const seconds = (Date.now() - startedAt) / 1000;
      onTick(seconds);
      if (seconds >= maxSeconds) stop();
    }, 200);
    await finished;
    clearInterval(timer);
    stream.getTracks().forEach(track => track.stop());
    if (cancelled) throw new Error('录音已取消');
    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
    const context = new AudioContext();
    try {
      const decoded = await context.decodeAudioData(await blob.arrayBuffer());
      const channels = [];
      for (let i = 0; i < decoded.numberOfChannels; i++) channels.push(decoded.getChannelData(i));
      const samples = downmixResample(channels, decoded.sampleRate);
      const bytes = encodeWav16Mono(samples);
      return { bytes, seconds: samples.length / 24000, blobUrl: URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })) };
    } finally { await context.close(); }
  })();
  return { stop, cancel, done };
}
```

- [ ] **Step 2: server.mjs staticFiles 增加一行**

`staticFiles` Map（server.mjs:13-17）追加条目：`['/clone-audio.mjs', ['clone-audio.mjs', 'text/javascript; charset=utf-8']],`

- [ ] **Step 3: app.mjs 改动**

import 区追加：
```js
import { CLONE_TARGET_MODELS } from './voices.mjs';
import { startRecording, wavDataUri } from './clone-audio.mjs';
```
（CLONE_TARGET_MODELS 可并入现有 voices.mjs import。）

模块变量（`let queueRunning = …` 行附近）追加：`let cloneRecording = null;`
常量（palette 附近）追加：
```js
const CLONE_PROMPT = '海风穿过码头，掀起我的衣角。我站在长堤尽头，看灯塔的光一遍遍扫过雾面，像在确认是否还有人等在塔下。今夜我终于决定推开那扇门，把多年未说出口的话，慢慢讲给门后的人听。';
```
mergeVoices 函数（loadConfiguration 之前）：
```js
function mergeVoices(config) {
  const list = config.cloned || [];
  const ok = list.filter(v => v.status === 'OK').map(v => ({ id: v.id, name: v.name, tone: '克隆音色', desc: '我的复刻声音', cloned: true }));
  const deploying = list.filter(v => v.status === 'DEPLOYING').map(v => ({ id: v.id, name: v.name, tone: '克隆音色 · 审核中', desc: '审核通过后可用', cloned: true, disabled: true }));
  return [...config.voices, ...ok, ...deploying];
}
```
`loadConfiguration`、`save-settings`、`reset-settings` 三处 `voices = configuration.voices;` 全部改为 `voices = mergeVoices(configuration);`

`generationIssues`（app.mjs:255）条件与文案改为：
```js
    if (role?.voice && !voices.some(v => v.id === role.voice && !v.disabled)) issues.push({ segmentId: s.id, index, kind: 'voice', message: '角色音色已失效（被删除或审核中），请重新指派音色' });
```

`renderStudio` contextbar 按钮行（`<div class="row"><button class="btn" data-action="reader">…` 处）在 reader 按钮前插入：
```js
${configuration.demo ? '' : `<button class="btn" data-action="voice-library">${icon('headphones')} 音色库</button>`}
```

`voice` modal 的 voice-option 按钮追加禁用态：`<button class="voice-option …" … ${v.disabled ? 'disabled' : ''}>`；`role`/`role-new` modal 的 select option 追加 `${v.disabled ? 'disabled' : ''}`。

`renderModal` 在 `m.type === 'previous'` 分支之后、`configuration.demo` 分支之前插入三个分支：
```js
  } else if (m.type === 'voice-library') {
    const list = configuration.cloned || [];
    const supported = !configuration.demo && configuration.configured && CLONE_TARGET_MODELS.includes(configuration.model) && /\/SpeechSynthesizer$/.test(configuration.endpoint || '');
    html = `${modalHeading('音色库 · 克隆音色', '克隆音色绑定创建时的 TTS 模型；切换模型后旧克隆仅在原模型下可用。', 'VOICE LIBRARY')}<div class="modal-body"><div class="modal-error" role="alert"></div>${list.length ? `<div class="clone-list">${list.map(v => `<div class="clone-row"><div class="grow"><strong>${e(v.name)}</strong><div class="hint">${e(v.id)}</div></div><span class="badge ${v.status === 'OK' ? 'green' : 'amber'}">${v.status === 'OK' ? '可用' : '审核中'}</span>${v.targetModel !== configuration.model ? '<span class="badge">当前模型不可用</span>' : ''}<button class="btn ghost small" data-action="clone-delete" data-id="${e(v.id)}">删除</button></div>`).join('')}</div>` : '<div class="empty">还没有克隆音色。录一段 10–60 秒的样本，创建第一个属于你的声音。</div>'}<div class="notice">${icon('shield')} 创建与审核克隆音色免费；使用克隆音色合成按当前 TTS 模型计费，与官方音色相同。样本将上传千问 AI 平台审核。</div>${supported ? '' : `<div class="notice" style="margin-top:10px">${configuration.demo ? '演示模式不支持克隆音色；请在本机运行完整版。' : !configuration.configured ? '尚未配置 API 密钥，暂不能克隆。' : '当前 TTS 模型或接口不支持音色复刻；请在设置中切换为 qwen-audio-3.1-tts-flash 与默认千问接口。'}</div>`}</div><div class="modal-footer"><button class="btn" data-action="close-modal">关闭</button><button class="btn primary" data-action="clone-new" ${supported ? '' : 'disabled'}>${icon('plus')} 克隆新音色</button></div>`;
  } else if (m.type === 'clone') {
    const step = m.step || 'consent';
    if (step === 'consent') {
      html = `${modalHeading('克隆一个新音色', '用你自己的声音，或已获授权的声音，为角色配音。', 'VOICE CLONING')}<div class="modal-body"><div class="modal-error" role="alert"></div><div class="notice">${icon('shield')} 创建与审核免费；使用克隆音色合成按当前 TTS 模型计费，与现有生成流程相同、沿用每次生成确认。样本与克隆音色保存在你的千问账号下，长期有效、可删除。</div><label class="check-label" style="margin-top:16px"><input type="checkbox" id="clone-consent">样本为本人声音或已获声音权利人明确授权；我知悉样本将上传千问 AI 平台审核并用于合成。</label></div><div class="modal-footer"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="clone-record" disabled>${icon('wave')} 开始录音</button></div>`;
    } else if (step === 'record') {
      html = `${modalHeading('录制声音样本', '安静环境、正常语速朗读下面这段话；至少 10 秒，最长 60 秒。', 'VOICE CLONING')}<div class="modal-body"><div class="modal-error" role="alert"></div><p class="clone-prompt">${CLONE_PROMPT}</p><div class="clone-timer-row"><span class="record-dot"></span><span class="mono" id="clone-timer">00:00</span><span class="hint">满 10 秒后才能停止提交；60 秒自动停止。</span></div></div><div class="modal-footer"><button class="btn" data-action="close-modal">放弃</button><button class="btn primary" data-action="clone-stop" id="clone-stop" disabled>停止并预听</button></div>`;
    } else {
      html = `${modalHeading('预听样本并提交', '本地预听不产生任何费用；提交后平台审核通常几秒完成。', 'VOICE CLONING')}<div class="modal-body clone-review"><div class="modal-error" role="alert"></div><audio controls src="${e(m.blobUrl)}"></audio><div class="field"><label class="field-label" for="clone-name">克隆音色名称 <span>1–12 字</span></label><input class="field-input" id="clone-name" type="text" maxlength="12" placeholder="例如：我的旁白"></div><p class="hint">样本约 ${Math.round(m.seconds)} 秒 · 24kHz 单声道 WAV。</p></div><div class="modal-footer"><button class="btn" data-action="clone-record">重录</button><button class="btn primary" data-action="clone-submit" id="clone-submit" disabled>提交创建</button></div>`;
    }
  } else if (m.type === 'clone-delete') {
    const record = (configuration.cloned || []).find(v => v.id === m.id);
    html = `${modalHeading('删除克隆音色？', '平台侧音色将被删除并释放配额；引用它的角色指派会回退为未配音。')}<div class="modal-body notice">${e(record?.name || m.id)} · 此操作不可撤销。</div><div class="modal-footer"><button class="btn" data-action="close-modal">保留</button><button class="btn primary" data-action="clone-delete-confirm" data-id="${e(m.id)}">确认删除</button></div>`;
  }
```

actions 追加（`'voice-library'` 等）：
```js
  async 'voice-library'() {
    if (!leaveEditor()) return;
    if (!configuration.demo && configuration.configured) {
      try { configuration.cloned = await api('/api/voices/cloned'); voices = mergeVoices(configuration); } catch { /* 保留上次列表 */ }
    }
    openModal('voice-library');
  },
  'clone-new'() { openModal('clone', { step: 'consent' }); },
  'clone-record'() {
    if (modalState?.type === 'clone' && modalState.step === 'consent' && !document.getElementById('clone-consent')?.checked) { modalError('请先确认声音权利授权'); return; }
    if (cloneRecording) { modalError('正在录音，请先停止'); return; }
    if (modalState?.blobUrl) URL.revokeObjectURL(modalState.blobUrl);
    openModal('clone', { step: 'record' });
    const rec = startRecording({ onTick: seconds => {
      const timer = document.getElementById('clone-timer');
      if (timer) timer.textContent = time(seconds);
      const stop = document.getElementById('clone-stop');
      if (stop) stop.disabled = seconds < 10;
    } });
    cloneRecording = rec;
    rec.done.then(result => {
      cloneRecording = null;
      if (modalState?.type !== 'clone') { URL.revokeObjectURL(result.blobUrl); return; }
      modalState = { type: 'clone', step: 'review', ...result };
      renderModal();
    }).catch(error => {
      cloneRecording = null;
      if (error.message === '录音已取消') return;
      if (modalState?.type === 'clone') {
        openModal('clone', { step: 'consent' });
        modalError(error.name === 'NotAllowedError' ? '麦克风权限被拒绝；请在浏览器地址栏允许麦克风后重试。' : `录音失败：${error.message}`);
      }
    });
  },
  'clone-stop'() { cloneRecording?.stop(); },
  async 'clone-submit'(button) {
    const name = document.getElementById('clone-name')?.value.trim();
    if (!name) { modalError('请输入克隆音色名称'); return; }
    button.disabled = true; button.textContent = '审核中…';
    try {
      const record = await api('/api/voices/clone', { name, audio: wavDataUri(modalState.bytes), consent: true }, false, 90000);
      configuration.cloned = [...(configuration.cloned || []).filter(v => v.id !== record.id), record];
      voices = mergeVoices(configuration);
      URL.revokeObjectURL(modalState.blobUrl);
      openModal('voice-library'); render();
      toast(record.status === 'OK' ? `克隆音色「${record.name}」已就绪，可为角色指派。` : '样本已提交，审核中；音色库列表会自动刷新状态。');
    } catch (error) { button.disabled = false; button.textContent = '提交创建'; modalError(error.message); }
  },
  'clone-delete'(b) { openModal('clone-delete', { id: b.dataset.id }); },
  async 'clone-delete-confirm'(b) {
    const id = b.dataset.id;
    const response = await fetch(`/api/voices/cloned/${encodeURIComponent(id)}`, { method: 'DELETE', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Object.assign(new Error((await response.json()).error || '删除失败'), { status: response.status });
    configuration.cloned = (configuration.cloned || []).filter(v => v.id !== id);
    voices = mergeVoices(configuration);
    let cleared = 0;
    for (const p of store.projects) for (const r of p.roles) if (r.voice === id) { r.voice = null; cleared++; }
    persist(); closeModal(); render();
    toast(cleared ? `克隆音色已删除，${cleared} 个角色指派回退为未配音。` : '克隆音色已删除。');
  },
```

`closeModal` 开头追加录音取消与预听 URL 回收：
```js
  if (cloneRecording) { cloneRecording.cancel(); void cloneRecording.done.catch(() => {}); cloneRecording = null; }
  if (modalState?.type === 'clone' && modalState.blobUrl) URL.revokeObjectURL(modalState.blobUrl);
```
（放在 exportRunning/aiRunning 守卫之后、`dialog.close()` 之前。）

change 监听追加：
```js
  if (el.id === 'clone-consent') dialog.querySelector('[data-action="clone-record"]').disabled = !el.checked;
```
input 监听追加：
```js
  if (el.id === 'clone-name') document.getElementById('clone-submit').disabled = !el.value.trim();
```

- [ ] **Step 4: styles.css 末尾追加**

```css
.clone-list { display: flex; flex-direction: column; gap: 10px; margin-bottom: 16px; }
.clone-row { display: flex; align-items: center; gap: 10px; border: 1px solid var(--site-border); border-radius: 8px; padding: 12px; background: var(--site-surface); }
.clone-row .hint { font-size: 10px; color: var(--site-muted); word-break: break-all; }
.clone-prompt { font-family: 'Noto Serif SC', 'Songti SC', 'SimSun', serif; font-size: calc(15px * var(--site-type)); line-height: 2; background: var(--site-bg); border-radius: 8px; padding: 14px 16px; margin-bottom: 14px; }
.clone-timer-row { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
.clone-timer-row .mono { font-size: 20px; }
.record-dot { width: 10px; height: 10px; border-radius: 50%; background: #c0564f; animation: clone-pulse 1.2s infinite; }
@keyframes clone-pulse { 50% { opacity: .35; } }
.clone-review audio { width: 100%; margin-bottom: 14px; }
```

- [ ] **Step 5: 手工冒烟（夹具服务端，零付费）**

Run: `node --test tests/server-clone.test.mjs`（确认服务端未回归）
用一次性脚本启动夹具服务端并打开浏览器目视检查入口与弹窗（不录音真提交）：可复用 Task 6 的浏览器测试代替目视；本步至少运行 `npm test` 与 `node tests/browser.mjs <url>`（需先 `node preview.mjs` 未配置启动）确认无 console 错误、音色库按钮可见、克隆弹窗授权门禁生效。

- [ ] **Step 6: Commit**

```bash
git add web/clone-audio.mjs web/app.mjs web/styles.css server.mjs
GIT_AUTHOR_NAME=3067412414 GIT_AUTHOR_EMAIL=51852882+3067412414@users.noreply.github.com GIT_COMMITTER_NAME=3067412414 GIT_COMMITTER_EMAIL=51852882+3067412414@users.noreply.github.com git commit -m "克隆音色：录音编排、音色库面板与克隆/删除弹窗"
```

---

### Task 6: 假麦克风浏览器端到端测试与全量回归

**Files:**
- Create: `tests/browser-clone.mjs`
- Modify: `package.json`（新增 `test:browser:clone` 脚本）
- Modify: `README.md`（测试命令清单加一行）

**Interfaces:**
- Consumes: Task 3/4 API、Task 5 UI data-action 与 modal、`providerFixture({ clone })`
- Produces: 可重复运行的零付费端到端证据；`npm run test:browser:clone`

- [ ] **Step 1: 写测试** `tests/browser-clone.mjs`

```js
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
```

- [ ] **Step 2: 运行（预期先红后绿即为本任务 TDD 循环：UI 已在 Task 5 实现，本测试首跑若红则修 UI/测试至绿）**

Run: `node tests/browser-clone.mjs`
Expected: PASS，passed 5 条，consoleErrors/externalRequests 为空

- [ ] **Step 3: 挂脚本与 README**

`package.json` scripts 追加：`"test:browser:clone": "node tests/browser-clone.mjs"`
README.md 测试清单追加一行：`npm run test:browser:clone`（假麦克风克隆链路，零付费）。

- [ ] **Step 4: 全量回归**

Run: `npm test`
Run: `node tests/browser-api.mjs`
Run: `node tests/browser-settings.mjs`
Run: `node tests/browser-reader.mjs`
Run: `node tests/browser-demo.mjs`
Run: `node tests/browser-demo-static.mjs`
（browser.mjs 需未配置服务端：另起 `node preview.mjs`（无 .env 时）后 `node tests/browser.mjs http://127.0.0.1:54230`；若本机 .env 有 key，则用 `DASHSCOPE_API_KEY= node preview.mjs` 启动未配置实例再跑。）
Expected: 全部绿

- [ ] **Step 5: Commit**

```bash
git add tests/browser-clone.mjs package.json README.md
GIT_AUTHOR_NAME=3067412414 GIT_AUTHOR_EMAIL=51852882+3067412414@users.noreply.github.com GIT_COMMITTER_NAME=3067412414 GIT_COMMITTER_EMAIL=51852882+3067412414@users.noreply.github.com git commit -m "克隆音色：假麦克风端到端浏览器测试与全量回归"
```

---

### Task 7: 真实验收（仅用户授权后执行，不自动化）

**Files:** 无代码改动；产出为验收结论与（如需）截图证据。

**Interfaces:**
- Consumes: Task 1–6 全部交付物
- Produces: 真实平台克隆音色一条＋一句合成试听结论

- [ ] **Step 1: 向用户请求授权**：说明「一次真实创建（官方免费，但占用账号配额）＋一句合成（付费，约几分钱）」，取得明确同意后才继续；未同意则停在本步。
- [ ] **Step 2: 启动本机完整版**：`npm start`（读取用户 .env），浏览器打开 http://127.0.0.1:54230 。
- [ ] **Step 3: 用户本人录音**：音色库 → 克隆新音色 → 勾选授权 → 朗读提示文案 10–20 秒 → 预听 → 命名提交；观察审核态转 OK。若 UNDEPLOYED/超时，按界面提示处理，不自动重试。
- [ ] **Step 4: 一句合成试听**：把克隆音色指派给一个角色，生成一段短台词（走现有生成确认弹窗），人工听相似度与自然度。
- [ ] **Step 5: 核对回执**：检查 `data/jobs/*.json` 的 usage 与 `data/cloned-voices.json` 记录；向用户报告结论与费用口径；如不满意，删除该克隆音色释放配额（经用户确认）。
- [ ] **Step 6: 收尾**：不提交任何含真实音频/密钥的文件；如用户要求留证据截图，存仓库外或经 .gitignore 排除。

---

## Self-Review 结论（写计划时已执行）

- Spec 覆盖：§2.1 存储→Task 3/4；§2.2 三 API→Task 3/4；§2.3 接合（status.cloned、生成校验、AI 目录排除、删除回退、设置联动）→Task 4/5；§3 交互与授权→Task 5；§4 错误→Task 3/4/5 各提示文案；§5 测试→Task 1/2/3/4/6；§6 YAGNI→无对应任务（正确）。
- 占位符扫描：无 TBD/TODO；所有代码步含完整代码。
- 类型一致：`cloned` 记录字段 `{id,name,prefix,targetModel,status,createdAt}` 全计划统一；`mergeVoices` 输出 `{id,name,tone,desc,cloned,disabled?}` 与 voice modal/generationIssues 消费一致；`startRecording` 返回 `{bytes,seconds,blobUrl}` 与 clone-submit/review 消费一致；夹具 `clone.sequence` .shift 语义在 Task 3/4/6 一致。
- 已知取舍：Task 3 的 UNDEPLOYED 断言在 GET 路由落地前用 ENOENT 替代（Task 4 改回），避免跨任务红测试歧义。