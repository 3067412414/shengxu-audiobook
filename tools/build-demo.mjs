import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseChapter } from '../web/model.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const RECEIPT = '07e64632-d355-4512-b5b8-89abc8e95bd5';
const ROLE_VOICE = { 旁白: 'longshu_v3.1', 许伯: 'longjin_v3.1', 沈砚: 'longxiaocheng_v3.1', 林晚: 'anxiaolan_v3.1', 海事处值班员: 'xieshurou_v3.1' };
const ROLE_META = [
  ['n', '旁白', 'sage'], ['xu', '许伯', 'amber'], ['shen', '沈砚', 'blue'], ['lin', '林晚', 'rose'], ['duty', '海事处值班员', 'sage']
];

const raw = await readFile(join(root, '测试章节-灯塔来信.txt'), 'utf8');
const chapter = parseChapter('第一章 · 灯塔来信', raw);
const receipt = JSON.parse(await readFile(join(root, 'data', 'attributions', `${RECEIPT}.json`), 'utf8'));
if (!receipt.rawContent) throw new Error('回执缺少 rawContent，无法用于演示回放');
const parsed = JSON.parse(receipt.rawContent);
const speakerAt = new Map(parsed.segments.map(s => [String(s.id), s.speaker]));
const receiptVoice = new Map();
for (const s of parsed.segments) if (s.voice && !receiptVoice.has(s.speaker)) receiptVoice.set(s.speaker, s.voice);

const jobs = [];
for (const name of await readdir(join(root, 'data', 'jobs'))) {
  if (!name.endsWith('.json')) continue;
  const job = JSON.parse(await readFile(join(root, 'data', 'jobs', name), 'utf8'));
  if (job.status === 'completed' && job.audio?.id) jobs.push(job);
}
const pairs = new Map();
for (const job of jobs) {
  const key = JSON.stringify([job.input.voice, job.input.text.trim()]);
  const prev = pairs.get(key);
  if (!prev || (job.createdAt || 0) > (prev.createdAt || 0)) pairs.set(key, job);
}
const pairFor = (text, voice) => pairs.get(JSON.stringify([voice, String(text).trim()]));

const roleId = new Map(ROLE_META.map(([id, name]) => [name, id]));
const roles = ROLE_META.map(([id, name, color]) => ({ id, name, aliases: '', voice: ROLE_VOICE[name], color }));
const chosen = new Map();
const segments = chapter.segments.map((piece, i) => {
  const speaker = speakerAt.get(String(i + 1));
  if (!speaker || !ROLE_VOICE[speaker]) throw new Error(`第 ${i + 1} 段说话人无法映射: ${speaker}`);
  const job = pairFor(piece.original, ROLE_VOICE[speaker]);
  if (!job) throw new Error(`第 ${i + 1} 段缺少 ${speaker} / ${ROLE_VOICE[speaker]} 的真实音频`);
  chosen.set(job.id, job);
  const replayVoice = receiptVoice.get(speaker);
  if (replayVoice) {
    const replayJob = pairFor(piece.original, replayVoice);
    if (!replayJob) throw new Error(`第 ${i + 1} 段缺少回放音色 ${speaker} / ${replayVoice} 的真实音频`);
    chosen.set(replayJob.id, replayJob);
  }
  return { id: `s${i + 1}`, original: piece.original, text: job.input.text, role: roleId.get(speaker), confirmed: true, attributed: true, pause: 300, status: 'idle', audio: job.audio, previous: null };
});

const seed = {
  version: 1,
  projects: [{ id: 'demo', title: '灯塔来信', genre: '悬疑 · 治愈', roles, chapters: [{ id: 'chapter1', title: '第一章 · 灯塔来信', segments, exports: [] }] }],
  projectId: 'demo', chapterId: 'chapter1', queue: null
};
const manifest = {
  version: 1,
  builtAt: new Date().toISOString(),
  source: { chapter: '测试章节-灯塔来信.txt', receipt: RECEIPT },
  paragraphs: chapter.segments.map(s => s.original),
  seed,
  attribution: { rawContent: receipt.rawContent, usage: receipt.usage, model: receipt.model, endpoint: receipt.endpoint, roles: receipt.roles, matched: receipt.matched, at: receipt.at },
  jobs: [...chosen.values()].map(j => ({ id: j.id, input: j.input, status: 'completed', createdAt: j.createdAt, audio: j.audio }))
};

const outDir = join(root, 'demo-assets');
await mkdir(join(outDir, 'audio'), { recursive: true });
let bytes = 0;
for (const job of chosen.values()) {
  const src = join(root, 'data', 'audio', `${job.audio.id}.wav`);
  const buf = await readFile(src);
  bytes += buf.length;
  await copyFile(src, join(outDir, 'audio', `${job.audio.id}.wav`));
}
await writeFile(join(outDir, 'manifest.json'), JSON.stringify(manifest));
console.log(JSON.stringify({ paragraphs: segments.length, roles: roles.map(r => `${r.name}=${r.voice}`), jobs: manifest.jobs.length, audioMB: +(bytes / 1048576).toFixed(1), receiptVoices: [...receiptVoice.entries()] }));