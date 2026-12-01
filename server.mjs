import http from 'node:http';
import { readFile, writeFile, mkdir, rename, copyFile, unlink } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { MODEL, MAX_SEGMENT_CHARACTERS, voices, TTS_ENDPOINT, CHAT_ENDPOINT, CHAT_MODEL, CLONE_TARGET_MODELS } from './web/voices.mjs';
import { mapAttributions } from './web/attribution.mjs';
import { parseWav, makeWav, encodeMp3 } from './audio.mjs';
import { customizationEndpoint, makePrefix, decodeSampleUri, parseSampleWav } from './voice-clone.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']], ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']], ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/model.mjs', ['model.mjs', 'text/javascript; charset=utf-8']], ['/voices.mjs', ['voices.mjs', 'text/javascript; charset=utf-8']],
  ['/clone-audio.mjs', ['clone-audio.mjs', 'text/javascript; charset=utf-8']]
]);
const fail = (status, message) => Object.assign(new Error(message), { status });
async function readLimited(stream, limit) {
  const chunks = []; let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) throw fail(413, '数据过大，请缩短片段或章节');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
async function readJsonRequest(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw fail(415, '需要 JSON 请求');
  const limit = req.url === '/api/export' ? 2 * 1024 * 1024 : req.url === '/api/attribute' ? 256 * 1024 : req.url === '/api/voices/clone' ? 14 * 1024 * 1024 : 64 * 1024;
  if (Number(req.headers['content-length']) > limit) throw fail(413, '数据过大，请缩短片段或章节');
  const data = await readLimited(req, limit);
  try { return JSON.parse(data.toString('utf8')); } catch { throw fail(400, '无效的 JSON 数据'); }
}
async function writeJson(path, data) {
  await writeFile(`${path}.tmp`, JSON.stringify(data), { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

export function createStudioServer({ env = process.env, dataDir = join(root, 'data'), fetchImpl = fetch, demo = env.SHENGXU_DEMO === '1', clonePollMs = 1000, clonePollTries = 60 } = {}) {
  const envKey = env.DASHSCOPE_API_KEY?.trim() || '';
  const settingsPath = join(dataDir, 'config.json');
  let settings = {};
  try { settings = JSON.parse(readFileSync(settingsPath, 'utf8')); } catch {}
  const panelKey = () => typeof settings.apiKey === 'string' && settings.apiKey.trim() ? settings.apiKey.trim() : '';
  const current = () => ({
    key: panelKey() || envKey,
    endpoint: settings.ttsEndpoint || TTS_ENDPOINT,
    model: settings.ttsModel || MODEL,
    chatEndpoint: settings.chatEndpoint || CHAT_ENDPOINT,
    chatModel: settings.chatModel || CHAT_MODEL
  });
  const isConfigured = () => demo || Boolean(current().key);
  const configPayload = () => {
    const cfg = current();
    return { demo: Boolean(demo), configured: isConfigured(), missing: isConfigured() ? [] : ['DASHSCOPE_API_KEY'], error: '', model: cfg.model, endpoint: cfg.endpoint, chatModel: cfg.chatModel, chatEndpoint: cfg.chatEndpoint, keySource: panelKey() ? 'panel' : envKey ? 'env' : 'none', voices: voiceCatalog, cloned: cloned.filter(v => v.targetModel === cfg.model), maxSegmentCharacters: MAX_SEGMENT_CHARACTERS };
  };
  const voiceCatalog = voices.filter(v => !v.international).map(({ id, name, tone, desc }) => ({ id, name, tone, desc }));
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
  const jobsDir = join(dataDir, 'jobs'), audioDir = join(dataDir, 'audio'), attributionsDir = join(dataDir, 'attributions');
  const jobs = new Map(); let activeId = null, submissions = Promise.resolve(), exporting = false, attributing = false;
  const demoManifest = demo ? JSON.parse(readFileSync(join(root, 'demo-assets', 'manifest.json'), 'utf8')) : null;
  const demoPairs = demo ? new Map(demoManifest.jobs.map(job => [JSON.stringify([job.input.voice, job.input.text.trim()]), job])) : null;
  const demoReady = demo ? (async () => {
    await mkdir(audioDir, { recursive: true }); await mkdir(jobsDir, { recursive: true });
    for (const job of demoManifest.jobs) {
      await copyFile(join(root, 'demo-assets', 'audio', `${job.audio.id}.wav`), join(audioDir, `${job.audio.id}.wav`));
      await writeJson(join(jobsDir, `${job.id}.json`), job);
    }
  })() : Promise.resolve();
  const upstreamMessage = status => [401, 403].includes(status) ? '请检查千问 AI 平台密钥及模型调用权限。' : status === 429 ? '千问 AI 平台限流或额度不足，请检查账户后手动重试。' : status === 400 ? '千问 AI 平台未接受请求，请检查文本与音色配置。' : '千问 AI 平台服务暂时不可用，请稍后核对用量并手动重试。';
  const publicJob = job => ({ id: job.id, status: job.status, audio: job.audio, error: job.error });
  async function getJob(id) {
    if (!uuid.test(id)) throw fail(400, '任务 ID 无效');
    if (jobs.has(id)) return jobs.get(id);
    try {
      const job = JSON.parse(await readFile(join(jobsDir, `${id}.json`), 'utf8'));
      if (job.status === 'generating') { job.status = 'unknown'; job.error = '服务曾中断，无法确认上次调用结果；请在千问 AI 平台核对用量，重试可能重复计费。'; }
      jobs.set(id, job); return job;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function synthesize(job) {
    const cfg = current();
    try {
      const response = await fetchImpl(cfg.endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
        headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, input: { text: job.input.text, voice: job.input.voice, format: 'wav', sample_rate: 24000, language_hints: ['zh'] } })
      });
      if (!response.ok) {
        await response.body?.cancel();
        const message = upstreamMessage(response.status);
        throw fail(502, message);
      }
      const result = JSON.parse((await readLimited(response.body, 2 * 1024 * 1024)).toString('utf8'));
      const address = new URL(result.output?.audio?.url);
      const allowedHost = 'dashscope-result-bj.oss-cn-beijing.aliyuncs.com';
      if (!['https:', 'http:'].includes(address.protocol) || address.username || address.password || address.port || (cfg.endpoint === TTS_ENDPOINT && address.hostname !== allowedHost)) throw fail(502, '音频下载地址不在已验证的千问结果域中，未下载或重试合成。');
      address.protocol = 'https:';
      const download = await fetchImpl(address.href, { redirect: 'error', signal: AbortSignal.timeout(60000) });
      if (!download.ok) { await download.body?.cancel(); throw fail(502, '千问 AI 平台已响应，但音频下载失败；重试合成可能再次计费。'); }
      const wav = await readLimited(download.body, 32 * 1024 * 1024), { duration } = parseWav(wav);
      await mkdir(audioDir, { recursive: true });
      await writeFile(join(audioDir, `${job.id}.wav`), wav, { flag: 'wx', mode: 0o600 });
      job.audio = { id: job.id, url: `/api/audio/${job.id}.wav`, provider: 'dashscope', model: cfg.model, endpoint: cfg.endpoint, text: job.input.text, voice: job.input.voice, duration, createdAt: Date.now(), requestId: result.request_id, usage: result.usage };
      job.status = 'completed';
    } catch (error) {
      job.status = 'failed';
      job.error = error.status ? error.message : '生成或保存未完成，调用可能已经计费；请检查网络、磁盘与千问 AI 平台用量后手动重试。';
    }
    try { await writeJson(join(jobsDir, `${job.id}.json`), job); }
    catch { job.status = 'unknown'; job.error = '任务结果未能写入本地磁盘；请勿直接重复生成，先检查磁盘及千问 AI 平台用量。'; }
    finally { activeId = null; }
  }
  async function submit(input) {
    if (!isConfigured()) throw fail(503, '请先在设置面板或本机 .env 中配置 DASHSCOPE_API_KEY。');
    if (!input || !uuid.test(input.id) || input.consent !== true || typeof input.text !== 'string' || !input.text.trim() || input.text.length > MAX_SEGMENT_CHARACTERS || !(voices.some(v => v.id === input.voice) || cloneVoiceAllowed(input.voice))) throw fail(400, `请确认上传和计费、有效音色及非空文本；本应用单段上限 ${MAX_SEGMENT_CHARACTERS} 字符。`);
    const existing = await getJob(input.id);
    if (existing) {
      if (existing.input.text !== input.text || existing.input.voice !== input.voice) throw fail(409, '任务 ID 已用于其他文本或音色');
      return existing;
    }
    if (activeId) throw fail(409, '已有一个片段正在合成，请等待完成后再试');
    if (demo) {
      const source = demoPairs.get(JSON.stringify([input.voice, input.text.trim()]));
      if (!source) throw fail(400, '演示模式只回放内置样章的预生成音频：这段文本与音色的组合没有预生成结果。请恢复样章原文，或在本机运行完整版进行实时合成。');
      const audioId = input.id;
      const job = { id: input.id, input: { text: input.text, voice: input.voice }, status: 'completed', createdAt: Date.now(), audio: { ...source.audio, id: audioId, url: `/api/audio/${audioId}.wav`, requestId: input.id, createdAt: Date.now() } };
      await mkdir(jobsDir, { recursive: true }); await mkdir(audioDir, { recursive: true });
      await copyFile(join(root, 'demo-assets', 'audio', `${source.audio.id}.wav`), join(audioDir, `${audioId}.wav`));
      await writeJson(join(jobsDir, `${job.id}.json`), job);
      jobs.set(job.id, job);
      return job;
    }
    const job = { id: input.id, input: { text: input.text, voice: input.voice }, status: 'generating', createdAt: Date.now() };
    await mkdir(jobsDir, { recursive: true });
    await writeJson(join(jobsDir, `${job.id}.json`), job);
    activeId = job.id; jobs.set(job.id, job);
    void synthesize(job);
    return job;
  }
  async function exportChapter(input) {
    if (!input || !['wav', 'mp3'].includes(input.format) || !Array.isArray(input.segments) || !input.segments.length || input.segments.length > 2000) throw fail(400, '请选择 WAV 或 MP3，并提供有效章节');
    const parts = []; let totalBytes = 0, characters = 0;
    for (const part of input.segments) {
      if (!part || !uuid.test(part.audioId) || part.confirmed !== true || typeof part.text !== 'string' || !part.text.trim() || !Number.isInteger(part.pause) || part.pause < 0 || part.pause > 3000) throw fail(400, '章节含未校对或无效片段');
      characters += part.text.length;
      if (characters > 20000) throw fail(400, '单章上限 20,000 字符');
      const job = await getJob(part.audioId);
      if (job?.status !== 'completed' || job.audio.text !== part.text || job.audio.voice !== part.voice || typeof job.audio.model !== 'string' || !job.audio.model) throw fail(409, '章节音频缺失或已过期，请重新生成对应片段');
      totalBytes += Math.round(job.audio.duration * 48000) + part.pause * 48;
      if (totalBytes > 256 * 1024 * 1024) throw fail(413, '音频过长，请拆成较短章节导出');
      parts.push(part);
    }
    const chunks = [];
    for (const part of parts) {
      const { pcm } = parseWav(await readFile(join(audioDir, `${part.audioId}.wav`)));
      chunks.push(pcm, Buffer.alloc(part.pause * 48));
    }
    const pcm = Buffer.concat(chunks);
    return input.format === 'wav' ? makeWav(pcm) : encodeMp3(pcm);
  }
  async function attribute(input) {
    if (!isConfigured()) throw fail(503, '请先在设置面板或本机 .env 中配置 DASHSCOPE_API_KEY。');
    if (!input || input.consent !== true || !Array.isArray(input.roles) || !input.roles.length || input.roles.length > 40 || input.roles.some(r => typeof r !== 'string' || !r.trim() || r.length > 30) || new Set(input.roles).size !== input.roles.length || !Array.isArray(input.segments) || !input.segments.length || input.segments.length > 2000) throw fail(400, '请确认上传与计费，并提供有效的角色名单与台本');
    if (input.usedVoices !== undefined && (!Array.isArray(input.usedVoices) || input.usedVoices.length > 40 || input.usedVoices.some(v => typeof v !== 'string' || v.length > 64))) throw fail(400, '已用音色列表无效');
    if (input.uncast !== undefined && (!Array.isArray(input.uncast) || input.uncast.length > 40 || input.uncast.some(v => typeof v !== 'string' || v.length > 30))) throw fail(400, '待配音色角色名单无效');
    let characters = 0; const ids = new Set();
    for (const s of input.segments) {
      if (!s || typeof s.id !== 'string' || !s.id || s.id.length > 64 || ids.has(s.id) || typeof s.text !== 'string' || !s.text.trim() || s.text.length > MAX_SEGMENT_CHARACTERS) throw fail(400, '台本含无效或重复片段');
      ids.add(s.id); characters += s.text.length;
    }
    if (characters > 20000) throw fail(400, '单章上限 20,000 字符');
    let result, parsed;
    const cfg = current();
    if (demo) {
      const texts = input.segments.map(s => s.text.trim());
      const matches = texts.length === demoManifest.paragraphs.length && texts.every((text, i) => text === demoManifest.paragraphs[i].trim());
      if (!matches) throw fail(502, '演示模式仅回放内置样章《灯塔来信》的预生成校对结果：请导入该样章原文后再试，或在本机运行完整版进行实时校对。');
      result = { choices: [{ message: { content: demoManifest.attribution.rawContent } }], usage: demoManifest.attribution.usage };
      parsed = JSON.parse(result.choices[0].message.content);
    } else try {
      const response = await fetchImpl(cfg.chatEndpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
        headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: cfg.chatModel, enable_thinking: false, response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: '你是中文有声书的说话人标注与配音助手。用户消息是 JSON：roles 角色名单、uncast 已有但尚未配音色的角色名单、usedVoices 本书已用音色、voices 音色目录、segments 按原文顺序的台本（每段 id 是从 1 开始的序号字符串，text 是原文）。对每一段都必须输出 id、speaker、voice 三个字段：id 原样返回输入序号；speaker 是说话人，优先取 roles 中完全一致的名称（不要写别名或近义词），不带引号的叙述、旁白选「旁白」（若名单中有），不在 roles 中但原文有明确名字（如“××说”、对话称呼、信件落款）就输出该名字本身，无法确定时输出 "unknown"；voice 是配音音色 id，当 speaker 是 roles 之外的新名字、或 speaker 属于 uncast 名单时，按原文人物的性别、年龄、气质从 voices 目录中选一个 id（只能选目录内的 id，优先选不在 usedVoices 中的音色，不同人物尽量用不同音色），其余情况（已有音色的角色或 unknown）输出空字符串 ""。不要改写文本。只输出 JSON：{"segments":[{"id":"序号","speaker":"角色名或unknown","voice":"音色id或空字符串"}]}，每个输入片段都必须返回一条，id 必须与输入序号完全一致，每条都必须含 id、speaker、voice 三个字段，不得省略 voice。' },
            { role: 'user', content: JSON.stringify({ roles: input.roles, uncast: input.uncast || [], usedVoices: input.usedVoices || [], voices: voiceCatalog, segments: input.segments.map((s, i) => ({ id: String(i + 1), text: s.text })) }) }
          ]
        })
      });
      if (!response.ok) { await response.body?.cancel(); throw fail(502, upstreamMessage(response.status)); }
      result = JSON.parse((await readLimited(response.body, 2 * 1024 * 1024)).toString('utf8'));
      parsed = JSON.parse(result.choices[0].message.content);
      if (!parsed || !Array.isArray(parsed.segments)) throw new Error('bad shape');
    } catch (error) { throw error.status ? error : fail(502, 'AI 校对结果未能解析，台本未被改动；调用可能已计费，请核对千问 AI 平台用量后手动重试。'); }
    const attributions = mapAttributions(parsed, input, new Set(voiceCatalog.map(v => v.id)));
    let receiptSaved = true;
    try {
      await mkdir(attributionsDir, { recursive: true });
      await writeJson(join(attributionsDir, `${randomUUID()}.json`), { at: Date.now(), model: cfg.chatModel, endpoint: cfg.chatEndpoint, characters, segments: input.segments.length, roles: input.roles, matched: attributions.filter(a => a.role).length, rawContent: result.choices[0].message.content, usage: result.usage });
    } catch { receiptSaved = false; }
    return { attributions, usage: result.usage, model: cfg.chatModel, receiptSaved };
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'");
    const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
    try {
      await demoReady;
      const host = `127.0.0.1:${server.address().port}`, origin = `http://${host}`;
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin) || req.headers['sec-fetch-site'] === 'cross-site') throw fail(403, '仅允许本机同源访问');
      const path = new URL(req.url, origin).pathname;
      if (req.method === 'POST') {
        if (req.headers.origin !== origin) throw fail(403, '仅允许本机同源提交');
        const input = await readJsonRequest(req);
        if (path === '/api/jobs') {
          const submission = submissions.then(() => submit(input)); submissions = submission.catch(() => {});
          const job = await submission; json(job.status === 'generating' ? 202 : 200, publicJob(job)); return;
        }
        if (path === '/api/export') {
          if (exporting) throw fail(409, '已有章节正在导出');
          exporting = true;
          try {
            const data = await exportChapter(input);
            res.writeHead(200, { 'Content-Type': input.format === 'wav' ? 'audio/wav' : 'audio/mpeg', 'Content-Length': data.length, 'Content-Disposition': `attachment; filename="chapter.${input.format}"` }); res.end(data);
          } finally { exporting = false; }
          return;
        }
        if (path === '/api/attribute') {
          if (attributing) throw fail(409, '已有 AI 校对正在进行，请等待结束');
          attributing = true;
          try { json(200, await attribute(input)); } finally { attributing = false; }
          return;
        }
        if (path === '/api/settings') {
          if (demo) throw fail(400, '演示模式不支持修改接口配置；请在本机运行完整版。');
          if (activeId) throw fail(409, '有片段正在合成，请等待完成后再修改配置。');
          if (input && input.reset === true) {
            settings = {};
            try { await unlink(settingsPath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
            json(200, configPayload()); return;
          }
          if (!input || typeof input !== 'object') throw fail(400, '无效的设置数据');
          const next = { ...settings };
          for (const field of ['ttsModel', 'chatModel']) {
            if (input[field] === undefined) continue;
            if (typeof input[field] !== 'string' || !/^[A-Za-z0-9._:\-]{1,64}$/.test(input[field].trim())) throw fail(400, '模型名需为 1–64 位字母、数字、点、下划线、冒号或连字符。');
            next[field] = input[field].trim();
          }
          for (const field of ['ttsEndpoint', 'chatEndpoint']) {
            if (input[field] === undefined) continue;
            if (typeof input[field] !== 'string' || !input[field].trim() || input[field].length > 500) throw fail(400, '接口地址需为完整的 https URL。');
            let address;
            try { address = new URL(input[field].trim()); } catch { throw fail(400, '接口地址需为完整的 https URL。'); }
            if (address.protocol !== 'https:' || address.username || address.password) throw fail(400, '接口地址需为不含凭据的 https URL。');
            next[field] = input[field].trim();
          }
          if (input.apiKey !== undefined) {
            if (typeof input.apiKey !== 'string' || input.apiKey.length > 200) throw fail(400, '密钥格式无效。');
            if (input.apiKey.trim()) next.apiKey = input.apiKey.trim(); else delete next.apiKey;
          }
          await mkdir(dataDir, { recursive: true });
          await writeJson(settingsPath, next);
          settings = next;
          json(200, configPayload()); return;
        }
        if (path === '/api/voices/clone') { json(200, await createClone(input)); return; }
        throw fail(404, '接口不存在');
      }
      if (req.method === 'DELETE') {
        if (req.headers.origin !== origin) throw fail(403, '仅允许本机同源提交');
        const match = path.match(/^\/api\/voices\/cloned\/([^/]+)$/);
        if (!match) throw fail(404, '接口不存在');
        json(200, await deleteCloned(match[1])); return;
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw fail(405, '不支持此请求方式');
      if (path === '/api/config') { json(200, configPayload()); return; }
      if (path === '/api/voices/cloned') { json(200, await listCloned()); return; }
      if (path === '/api/demo-seed') { if (!demo) throw fail(404, '接口不存在'); json(200, demoManifest.seed); return; }
      const jobMatch = path.match(/^\/api\/jobs\/([^/]+)$/);
      if (jobMatch) { const job = await getJob(jobMatch[1]); if (!job) throw fail(404, '未找到本地任务记录；请先核对千问 AI 平台用量'); json(200, publicJob(job)); return; }
      const audioMatch = path.match(/^\/api\/audio\/([a-f0-9-]+)\.wav$/);
      if (audioMatch && uuid.test(audioMatch[1])) {
        const job = await getJob(audioMatch[1]); if (job?.status !== 'completed') throw fail(404, '音频尚未完成');
        const data = await readFile(join(audioDir, `${audioMatch[1]}.wav`));
        let start = 0, end = data.length - 1, status = 200;
        if (req.headers.range) {
          const match = req.headers.range.match(/^bytes=(\d*)-(\d*)$/);
          if (!match || (!match[1] && !match[2])) throw fail(416, '音频范围无效');
          if (!match[1]) start = Math.max(0, data.length - Number(match[2]));
          else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
          if (start > end || start >= data.length) throw fail(416, '音频范围无效');
          status = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${data.length}`);
        }
        res.writeHead(status, { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
        res.end(req.method === 'HEAD' ? undefined : data.subarray(start, end + 1)); return;
      }
      const file = staticFiles.get(path);
      if (!file) throw fail(404, '未找到资源');
      const data = await readFile(join(root, 'web', file[0]));
      res.writeHead(200, { 'Content-Type': file[1], 'Content-Length': data.length }); res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) { if (!res.headersSent) json(error.status || (error.code === 'ENOENT' ? 404 : 500), { error: error.status ? error.message : '本地服务无法完成请求，请检查配置、音频文件和可用磁盘空间。' }); else res.end(); }
  });
  server.requestTimeout = 30000; server.headersTimeout = 10000;
  return server;
}
