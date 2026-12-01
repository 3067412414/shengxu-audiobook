import { readFile, writeFile, mkdir, rm, copyFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const web = join(root, 'web');
const assets = join(root, 'demo-assets');
const out = join(root, 'demo-site', 'public');

await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'audio'), { recursive: true });
await mkdir(join(out, 'vendor'), { recursive: true });

for (const name of ['styles.css', 'app.mjs', 'voices.mjs', 'attribution.mjs', 'demo-static.mjs']) {
  await copyFile(join(web, name), join(out, name));
}

const model = await readFile(join(web, 'model.mjs'), 'utf8');
const needle = 'audio.url === `/api/audio/${audio.id}.wav`';
if (!model.includes(needle)) throw new Error('model.mjs realAudio URL anchor not found');
await writeFile(join(out, 'model.mjs'), model.replace(needle, '(audio.url === `/api/audio/${audio.id}.wav` || audio.url === `audio/${audio.id}.wav`)'));

let html = await readFile(join(web, 'index.html'), 'utf8');
html = html.replace('声叙，多角色有声书制作工作台交互原型。校对台本、为角色选声音、逐句打磨，再完成章节交付。', '声叙 · 多角色有声书工作台公开演示。内置千问真实模型预生成的《灯塔来信》样章：AI 校对、角色配音、整章试听与章节导出均可在浏览器内直接体验。');
html = html.replace('<title>声叙 · 多角色有声书工作台</title>', '<title>声叙 · 多角色有声书工作台（公开演示）</title>');
html = html.replace('此工作台需要启用 JavaScript 并运行本地后端；请先校对台本，再确认上传至千问 AI 平台生成声音。', '此演示站需要启用 JavaScript。音频与 AI 校对结果均为千问真实模型的预生成回放，不产生实时调用与计费。');
html = html.replace('<script type="module" src="./app.mjs"></script>', '<script>window.__SHENGXU_STATIC_DEMO__ = true;</script>\n  <script type="module" src="./app.mjs"></script>');
if (!html.includes('__SHENGXU_STATIC_DEMO__')) throw new Error('index.html flag injection failed');
await writeFile(join(out, 'index.html'), html);

const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
const rewrite = audio => { if (audio) audio.url = `audio/${audio.id}.wav`; };
for (const project of manifest.seed.projects) for (const chapter of project.chapters) for (const segment of chapter.segments) rewrite(segment.audio);
for (const job of manifest.jobs) rewrite(job.audio);
await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest));

const wavs = (await readdir(join(assets, 'audio'))).filter(name => name.endsWith('.wav'));
for (const name of wavs) await copyFile(join(assets, 'audio', name), join(out, 'audio', name));
await copyFile(join(root, 'node_modules', '@breezystack', 'lamejs', 'dist', 'lamejs.js'), join(out, 'vendor', 'lamejs.js'));

console.log(JSON.stringify({ out: 'demo-site/public', wavs: wavs.length, seedProjects: manifest.seed.projects.length, jobs: manifest.jobs.length }));