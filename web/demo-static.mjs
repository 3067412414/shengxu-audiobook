import { MODEL, MAX_SEGMENT_CHARACTERS, voices, TTS_ENDPOINT, CHAT_ENDPOINT, CHAT_MODEL } from './voices.mjs';
import { mapAttributions } from './attribution.mjs';

const jobsKey = 'shengxu-demo-static-jobs';
const receiptsKey = 'shengxu-demo-static-receipts';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const fail = (status, message) => Object.assign(new Error(message), { status });
const publicJob = job => ({ id: job.id, status: job.status, audio: job.audio, error: job.error });
const voiceCatalog = voices.filter(v => !v.international).map(({ id, name, tone, desc }) => ({ id, name, tone, desc }));

let manifestPromise = null;
function loadManifest() {
  manifestPromise ||= fetch('manifest.json').then(response => {
    if (!response.ok) throw fail(503, '演示资产未能加载，请刷新页面重试。');
    return response.json();
  }).then(manifest => {
    manifest.pairs = new Map(manifest.jobs.map(job => [JSON.stringify([job.input.voice, job.input.text.trim()]), job]));
    return manifest;
  });
  return manifestPromise;
}
function readJobs() {
  try { return JSON.parse(localStorage.getItem(jobsKey)) || []; } catch { return []; }
}
function saveJob(job) {
  const jobs = readJobs().filter(j => j.id !== job.id);
  jobs.push(job);
  while (jobs.length > 400) jobs.shift();
  localStorage.setItem(jobsKey, JSON.stringify(jobs));
}

async function submit(input, manifest) {
  if (!input || !uuid.test(input.id) || input.consent !== true || typeof input.text !== 'string' || !input.text.trim() || input.text.length > MAX_SEGMENT_CHARACTERS || !voices.some(v => v.id === input.voice)) throw fail(400, `请确认上传和计费、有效音色及非空文本；本应用单段上限 ${MAX_SEGMENT_CHARACTERS} 字符。`);
  const existing = readJobs().find(j => j.id === input.id);
  if (existing) {
    if (existing.input.text !== input.text || existing.input.voice !== input.voice) throw fail(409, '任务 ID 已用于其他文本或音色');
    return publicJob(existing);
  }
  const source = manifest.pairs.get(JSON.stringify([input.voice, input.text.trim()]));
  if (!source) throw fail(400, '演示模式只回放内置样章的预生成音频：这段文本与音色的组合没有预生成结果。请恢复样章原文，或在本机运行完整版进行实时合成。');
  const job = { id: input.id, input: { text: input.text, voice: input.voice }, status: 'completed', createdAt: Date.now(), audio: { ...source.audio, url: `audio/${source.audio.id}.wav`, requestId: input.id, createdAt: Date.now() } };
  saveJob(job);
  return publicJob(job);
}

async function attribute(input, manifest) {
  if (!input || input.consent !== true || !Array.isArray(input.roles) || !input.roles.length || input.roles.length > 40 || input.roles.some(r => typeof r !== 'string' || !r.trim() || r.length > 30) || new Set(input.roles).size !== input.roles.length || !Array.isArray(input.segments) || !input.segments.length || input.segments.length > 2000) throw fail(400, '请确认上传与计费，并提供有效的角色名单与台本');
  const texts = input.segments.map(s => s.text.trim());
  const matches = texts.length === manifest.paragraphs.length && texts.every((text, i) => text === manifest.paragraphs[i].trim());
  if (!matches) throw fail(502, '演示模式仅回放内置样章《灯塔来信》的预生成校对结果：请导入该样章原文后再试，或在本机运行完整版进行实时校对。');
  const parsed = JSON.parse(manifest.attribution.rawContent);
  const attributions = mapAttributions(parsed, input, new Set(voiceCatalog.map(v => v.id)));
  let receiptSaved = true;
  try {
    const receipts = JSON.parse(localStorage.getItem(receiptsKey) || '[]');
    receipts.push({ at: Date.now(), model: CHAT_MODEL, endpoint: CHAT_ENDPOINT, segments: input.segments.length, roles: input.roles, matched: attributions.filter(a => a.role).length, usage: manifest.attribution.usage });
    while (receipts.length > 5) receipts.shift();
    localStorage.setItem(receiptsKey, JSON.stringify(receipts));
  } catch { receiptSaved = false; }
  return { attributions, usage: manifest.attribution.usage, model: CHAT_MODEL, receiptSaved };
}

function parseWav(buffer) {
  const view = new DataView(buffer);
  const tag = offset => String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
  if (view.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw fail(409, '演示音频文件损坏，请重新生成对应片段');
  let offset = 12, format = null, data = null;
  while (offset + 8 <= view.byteLength) {
    const id = tag(offset), size = view.getUint32(offset + 4, true);
    if (id === 'fmt ') format = { channels: view.getUint16(offset + 10, true), rate: view.getUint32(offset + 12, true), bits: view.getUint16(offset + 22, true) };
    if (id === 'data') data = new Uint8Array(buffer, offset + 8, Math.min(size, view.byteLength - offset - 8));
    offset += 8 + size + (size % 2);
  }
  if (!format || format.channels !== 1 || format.rate !== 24000 || format.bits !== 16 || !data) throw fail(409, '演示音频格式不受支持');
  return data;
}
function makeWav(pcm) {
  const header = new ArrayBuffer(44), view = new DataView(header);
  const write = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
  write(0, 'RIFF'); view.setUint32(4, 36 + pcm.length, true); write(8, 'WAVE'); write(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 24000, true); view.setUint32(28, 48000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, 'data'); view.setUint32(40, pcm.length, true);
  return new Blob([header, pcm], { type: 'audio/wav' });
}
async function encodeMp3(pcm) {
  const { Mp3Encoder } = await import('./vendor/lamejs.js');
  const encoder = new Mp3Encoder(1, 24000, 96);
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  const chunks = [];
  for (let offset = 0, block = 0; offset < samples.length; offset += 1152, block++) {
    const encoded = encoder.encodeBuffer(samples.subarray(offset, Math.min(offset + 1152, samples.length)));
    if (encoded.length) chunks.push(new Uint8Array(encoded));
    if (block % 200 === 199) await new Promise(resolve => setTimeout(resolve, 0));
  }
  const tail = encoder.flush();
  if (tail.length) chunks.push(new Uint8Array(tail));
  return new Blob(chunks, { type: 'audio/mpeg' });
}
async function exportChapter(input, manifest) {
  if (!input || !['wav', 'mp3'].includes(input.format) || !Array.isArray(input.segments) || !input.segments.length || input.segments.length > 2000) throw fail(400, '请选择 WAV 或 MP3，并提供有效章节');
  const jobs = readJobs();
  const parts = []; let characters = 0;
  for (const part of input.segments) {
    if (!part || !uuid.test(part.audioId) || part.confirmed !== true || typeof part.text !== 'string' || !part.text.trim() || !Number.isInteger(part.pause) || part.pause < 0 || part.pause > 3000) throw fail(400, '章节含未校对或无效片段');
    characters += part.text.length;
    if (characters > 20000) throw fail(400, '单章上限 20,000 字符');
    const matchesAudio = j => j.audio && j.audio.id === part.audioId && j.audio.text === part.text && j.audio.voice === part.voice && j.audio.model === MODEL;
    const job = jobs.find(matchesAudio) || manifest.jobs.find(matchesAudio);
    if (!job) throw fail(409, '章节音频缺失或已过期，请重新生成对应片段');
    parts.push(part);
  }
  const chunks = []; let totalBytes = 0;
  for (const part of parts) {
    const response = await fetch(`audio/${part.audioId}.wav`);
    if (!response.ok) throw fail(409, '章节音频缺失或已过期，请重新生成对应片段');
    const pcm = parseWav(await response.arrayBuffer());
    totalBytes += pcm.length + part.pause * 48;
    if (totalBytes > 256 * 1024 * 1024) throw fail(413, '音频过长，请拆成较短章节导出');
    chunks.push(pcm, new Uint8Array(part.pause * 48));
  }
  const pcm = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) { pcm.set(chunk, offset); offset += chunk.length; }
  return input.format === 'wav' ? makeWav(pcm) : encodeMp3(pcm);
}

export async function staticApi(path, body, binary = false) {
  if (path === '/api/config') return { demo: true, configured: true, missing: [], error: '', model: MODEL, endpoint: TTS_ENDPOINT, chatModel: CHAT_MODEL, chatEndpoint: CHAT_ENDPOINT, voices: voiceCatalog, maxSegmentCharacters: MAX_SEGMENT_CHARACTERS };
  const manifest = await loadManifest();
  if (path === '/api/demo-seed' && !body) return manifest.seed;
  if (path === '/api/jobs' && body) return submit(body, manifest);
  const jobMatch = /^\/api\/jobs\/([a-f0-9-]{36})$/.exec(path);
  if (jobMatch && !body) {
    const job = readJobs().find(j => j.id === jobMatch[1]);
    if (!job) throw fail(404, '任务不存在或已被清理');
    return publicJob(job);
  }
  if (path === '/api/attribute' && body) return attribute(body, manifest);
  if (path === '/api/export' && body) return exportChapter(body, manifest);
  throw fail(404, '接口不存在');
}