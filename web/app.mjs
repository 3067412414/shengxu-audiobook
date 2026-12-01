import { uid, realAudio, audioState, issuesFor, assignVoice, editSegment, finishSegment, parseChapter, splitSegment, mergeSegments } from './model.mjs';
import { MODEL, voices as catalog, legacyVoices, MAX_SEGMENT_CHARACTERS, CHAT_MODELS, TTS_MODELS, CLONE_TARGET_MODELS } from './voices.mjs';
import { startRecording, wavDataUri } from './clone-audio.mjs';

const icons = {
  wave: '<path d="M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4"/>',
  book: '<path d="M4 3h13a2 2 0 0 1 2 2v16H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm0 14h15M7 3v14"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>', down: '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', close: '<path d="m6 6 12 12M6 18 18 6"/>',
  play: '<path d="m8 5 11 7-11 7Z" fill="currentColor" stroke-width="0"/>', pause: '<path d="M9 5v14M15 5v14" stroke-width="3"/>',
  check: '<path d="m5 12 4 4L19 6"/>', alert: '<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5m0 3v.1"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 7a7 7 0 0 1 11.7-1.2L20 9M4 15l2.2 3.2A7 7 0 0 0 17.9 17"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6"/>', download: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  headphones: '<path d="M4 14v-3a8 8 0 0 1 16 0v3M4 12h3v9H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2Zm16 0h-3v9h3a2 2 0 0 0 2-2v-5a2 2 0 0 0-2-2Z"/>',
  sliders: '<path d="M4 5h16M4 12h16M4 19h16"/><path d="M8 2v6M16 9v6M10 16v6" stroke-width="3"/>',
  back: '<path d="m14 5-7 7 7 7"/>', next: '<path d="m7 5 9 7-9 7ZM19 5v14"/>', previous: '<path d="m17 5-9 7 9 7ZM5 5v14"/>',
  shield: '<path d="m12 3 8 3v6c0 4-5 8-8 9-3-1-8-5-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  file: '<path d="M14 2H5v20h14V7l-5-5Zm0 0v6h5M8 12h8M8 16h6"/>',
  edit: '<path d="m15 4 5 5M4 16 16 4a2 2 0 0 1 4 4L8 20l-5 1 1-5Z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 8a3 3 0 0 1 6 0c0 2-3 2-3 5m0 3v.1"/>',
  folder: '<path d="M3 6h7l2 3h9v11H3V6Z"/>', split: '<path d="M12 3v18M3 7h5M3 17h5M16 7h5M16 17h5"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.file}</svg>`;
const e = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let voices = catalog;
let configuration = { configured: false, model: MODEL, endpoint: '', missing: [], error: '正在检查本地后端配置' };
let queueRunning = false, exportRunning = false, downloadUrl = null, aiRunning = false, undoAttribution = null, cloneRecording = null;
const audioElement = new Audio();
audioElement.preload = 'metadata';
const palette = { sage: ['#edf2e8', '#687b57'], rose: ['#f7ece9', '#af756d'], blue: ['#e9eff6', '#6484a4'], amber: ['#f7f0de', '#a78c4e'], unknown: ['#fbf1dc', '#a9853a'] };
const CLONE_PROMPT = '海风穿过码头，掀起我的衣角。我站在长堤尽头，看灯塔的光一遍遍扫过雾面，像在确认是否还有人等在塔下。今夜我终于决定推开那扇门，把多年未说出口的话，慢慢讲给门后的人听。';
const roleStyle = role => { const p = palette[role?.color] || palette.unknown; return `--role-bg:${p[0]};--role-color:${p[1]}`; };
const voiceName = id => voices.find(v => v.id === id)?.name || '未分配';
const voiceTone = id => voices.find(v => v.id === id)?.tone || '选择角色声音';
const time = seconds => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const wave = (seed = 0, accent = false, count = 38) => `<div class="waveform ${accent ? 'accent' : ''}" aria-label="示意波形，不代表真实音频">${Array.from({ length: count }, (_, i) => `<i style="height:${9 + Math.abs(Math.sin(i * 1.93 + seed) * Math.cos(i * .39)) * 32}px"></i>`).join('')}</div>`;

function makeDemo() {
  const roles = [{ id: 'n', name: '旁白', aliases: '', voice: 'calm', color: 'sage' }, { id: 'lin', name: '林晚', aliases: '小晚', voice: 'clear', color: 'rose' }, { id: 'shen', name: '沈砚', aliases: '阿砚', voice: 'warm', color: 'blue' }, { id: 'xu', name: '许姨', aliases: '许阿姨', voice: 'mature', color: 'amber' }];
  const rows = [
    ['n', '雾散得比平日更晚。林晚推开旧书店的门，铜铃轻响，惊醒了趴在柜台上的猫。'],
    ['lin', '“你真的要回去吗？那座灯塔，已经很多年没有亮过了。”'],
    ['n', '沈砚没有回答。他从外套里取出一封信，信封的边角被海水浸得发白。'],
    ['shen', '“有人还在那里等我。至少，我想亲自去看一眼。”'],
    [null, '“这封信……你是什么时候收到的？”'],
    ['n', '墙上的旧钟走过整点。窗外，一艘渡轮正缓缓驶离雾中的码头。'],
    ['xu', '“先别急着走。喝完这杯茶，我有件事要告诉你们。”'],
    ['n', '林晚抬起头。许姨站在楼梯尽头，手里拿着另一只一模一样的信封。'],
    ['lin', '“原来，你也收到了一封。”']
  ];
  roles.forEach(role => role.voice = legacyVoices[role.voice] || role.voice);
  const segments = rows.map(([role, text], i) => ({ id: `s${i + 1}`, original: text, text, role, confirmed: role !== null, pause: 300, status: 'idle', audio: null, previous: null }));
  return { version: 1, projects: [{ id: 'demo', title: '雾港来信', genre: '悬疑 · 治愈', roles, chapters: [{ id: 'chapter1', title: '第一章 · 雾中的来信', segments, exports: [] }, { id: 'chapter2', title: '第二章 · 灯塔守望者', segments: [{ id: 'c2s1', original: '第二天清晨，林晚沿着海堤走向灯塔。', text: '第二天清晨，林晚沿着海堤走向灯塔。', role: 'n', confirmed: false, pause: 300, status: 'idle', audio: null }], exports: [] }] }], projectId: 'demo', chapterId: 'chapter1', queue: null };
}

const storageKey = 'shengxu-prototype-v1';
const freshBoot = !localStorage.getItem(storageKey);
let demoSeeded = false;
let storageNotice = '', saveOk = true;
let store;
try {
  const raw = localStorage.getItem(storageKey);
  store = raw ? JSON.parse(raw) : makeDemo();
  if (store.version !== 1 || !Array.isArray(store.projects) || !store.projects.length || !store.projects.every(p => Array.isArray(p.roles) && Array.isArray(p.chapters) && p.chapters.length && p.chapters.every(c => Array.isArray(c.segments)))) throw new Error('invalid local state');
} catch { store = makeDemo(); storageNotice = '无法读取本地草稿，已打开演示样章；原存储未被删除。'; }
let migratedVoices = false;
for (const p of store.projects) {
  for (const role of p.roles) if (legacyVoices[role.voice]) { role.voice = legacyVoices[role.voice]; migratedVoices = true; }
  for (const c of p.chapters) for (const s of c.segments) {
    if (['queued', 'generating', 'unknown'].includes(s.status) && !s.requestId) s.status = 'idle';
  }
}
if (store.queue && !store.queue.requestId) store.queue = null;
if (migratedVoices) storageNotice = '台本已保留，示例音色已对应到千问音色；旧模拟音频不可播放，请检查音色后重新生成。';
const params = new URLSearchParams(location.search);
let view = ['projects', 'reader'].includes(params.get('view')) ? params.get('view') : 'studio';
let selectedId = null, filter = 'all', selected = new Set(), activeRole = null, modalState = null, toastTimer = null, playerTimer = null, readerOpen = null;
let player = { id: null, elapsed: 0, duration: 1, playing: false, sequence: false };
const app = document.getElementById('app'), dialog = document.getElementById('modal');
const project = () => store.projects.find(p => p.id === store.projectId) || store.projects[0];
const chapter = () => project().chapters.find(c => c.id === store.chapterId) || project().chapters[0];
const segment = () => chapter().segments.find(s => s.id === selectedId) || chapter().segments[1] || chapter().segments[0];
const filteredSegments = () => chapter().segments.filter(x => filter === 'all' || (filter === 'review' ? !x.role || !x.confirmed : audioState(x, project().roles) !== 'ready' || x.status === 'failed'));
function persist() { try { localStorage.setItem(storageKey, JSON.stringify(store)); saveOk = true; } catch { saveOk = false; toast('浏览器存储已满或不可用，本次修改尚未保存。'); } }
function toast(message) { const el = document.getElementById('toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 4300); }
function avatar(role, big = false) { return `<span class="role-avatar ${big ? 'big' : ''}" style="${roleStyle(role)}">${role?.id === 'n' ? icon('wave') : e(role?.name?.slice(0, 1) || '?')}</span>`; }
function status(s) {
  if (s.status === 'unknown') return ['结果待核对', 'amber'];
  if (s.status === 'generating') return ['生成中', 'accent'];
  if (s.status === 'queued') return ['排队中', ''];
  if (s.status === 'failed') return ['生成失败', 'red'];
  if (!s.role || !s.confirmed) return ['待校对', 'amber'];
  const a = audioState(s, project().roles);
  return a === 'ready' ? ['已就绪', 'green'] : a === 'stale' ? ['需重生成', 'amber'] : ['待生成', ''];
}
function statusBadge(s) { const [label, tone] = status(s); return `<span class="badge ${tone}"><i class="dot"></i>${label}</span>`; }
function header() {
  return `<header class="topbar"><button class="plain brand" data-action="projects" aria-label="声叙，返回我的书籍"><span class="brandmark">${icon('wave')}</span><span>声叙<div class="brand-sub">STORY TO VOICE</div></span></button><span class="top-divider"></span><nav class="top-nav" aria-label="主导航"><button class="${view === 'projects' ? 'active' : ''}" data-action="projects">我的书籍</button><button class="${view === 'studio' ? 'active' : ''}" data-action="studio">制作工作台</button></nav><div class="top-actions"><button class="btn small ${configuration.configured ? '' : 'ghost'}" data-action="help">千问 AI 平台 · ${configuration.demo ? '演示回放' : configuration.configured ? '已配置' : '未配置'}</button><span class="small muted save-status">${saveOk ? `${icon('check')} 已保存到此浏览器` : '保存失败'}</span><button class="icon-button" data-action="help" aria-label="查看原型说明">${icon('help')}</button><span class="avatar" title="单用户工作台">创</span></div></header>${configuration.demo ? `<div class="demo-strip" role="status">${icon('shield')}<span><strong>演示模式</strong> · 音频与 AI 校对结果均为千问真实模型的预生成回放，不产生实时调用与计费；内置样章《灯塔来信》可直接试听、校对与导出。实时合成请在本机运行完整版。</span></div>` : ''}`;
}
function render(preserveDraft = true) {
  if (player.id && !chapter().segments.some(s => s.id === player.id && s.status === 'idle' && audioState(s, project().roles) === 'ready')) stopPlayer(true);
  const scroll = document.getElementById('segments')?.scrollTop || 0;
  const editor = document.getElementById('edit-text');
  const draft = preserveDraft && hasDraft() ? {
    id: document.getElementById('inspector').dataset.segmentId,
    text: editor.value, role: document.getElementById('edit-role').value,
    focus: document.activeElement.id, start: editor.selectionStart, end: editor.selectionEnd
  } : null;
  app.innerHTML = view === 'projects' ? `${header()}${renderProjects()}` : view === 'reader' ? `${header()}${renderReader()}` : `<div class="shell">${header()}${renderStudio()}</div>`;
  const list = document.getElementById('segments'); if (list) list.scrollTo({ top: scroll, behavior: 'instant' });
  if (draft && document.getElementById('inspector')?.dataset.segmentId === draft.id) {
    const text = document.getElementById('edit-text');
    text.value = draft.text;
    text.setSelectionRange(draft.start, draft.end);
    document.getElementById('edit-role').value = draft.role;
    document.getElementById('edit-count').textContent = `${draft.text.length} 字符`;
    if (['edit-text', 'edit-role'].includes(draft.focus)) document.getElementById(draft.focus).focus({ preventScroll: true });
  }
  updatePlayer();
}
function renderReader() {
  const p = project(), c = chapter();
  const done = c.segments.filter(s => s.role && s.confirmed).length;
  return `<main class="reader"><div class="reader-head"><div><div class="eyebrow">READ &amp; CAST</div><h1>${e(p.title)}</h1><p class="muted small">${e(c.title)} · 点段落即可为它配一个角色，指派即完成校对。</p></div><div class="reader-tools"><span class="reader-progress badge">${icon('check')} 已配角色 ${done} / ${c.segments.length} 段</span><button class="btn small" data-action="reader-next">下一段未指派</button><button class="btn small" data-action="studio">回到工作台</button></div></div><div class="reader-body">${c.segments.map(s => {
    const role = p.roles.find(r => r.id === s.role);
    const assigned = Boolean(s.role && s.confirmed);
    const open = readerOpen === s.id;
    return `<section class="reader-para ${assigned ? 'assigned' : ''} ${open ? 'open' : ''}" data-reader="${e(s.id)}" ${assigned ? `style="${roleStyle(role)}"` : ''}><div class="reader-line" data-action="reader-open" data-id="${e(s.id)}" role="button" tabindex="0" aria-label="为这段选择角色">${assigned ? `<span class="reader-chip" style="${roleStyle(role)}"><i class="dot"></i>${e(role?.name || '')}</span>` : '<span class="reader-chip pending">待指派</span>'}<p class="reader-text">${e(s.original)}</p></div>${open ? `<div class="reader-picker" role="group" aria-label="为这段选择角色">${p.roles.map(r => `<button class="reader-role ${r.id === s.role ? 'active' : ''}" data-action="reader-assign" data-id="${e(s.id)}" data-role="${e(r.id)}" style="${roleStyle(r)}"><i class="dot"></i>${e(r.name)}<small>${voiceTone(r.voice)}</small></button>`).join('')}<button class="reader-role new" data-action="reader-new-role" data-id="${e(s.id)}">${icon('plus')} 新建角色…</button></div>` : ''}</section>`;
  }).join('')}</div><p class="reader-end">— ${e(c.title)} · 全文完 —</p></main>`;
}
function renderProjects() {
  return `<main class="projects"><div class="projects-header"><div><div class="eyebrow">YOUR STORY, MANY VOICES</div><h1>让故事，被听见。</h1><p class="muted" style="font-size:13px">从一章开始，为每个角色找到自己的声音。</p></div><button class="btn primary" data-action="new-project">${icon('plus')} 新建书籍</button></div><div class="row between" style="margin-bottom:17px"><h3>我的书籍 <span class="muted small">${store.projects.length}</span></h3><span class="small muted">仅保存在当前浏览器</span></div><div class="project-grid">${store.projects.map(p => { const total = p.chapters.reduce((n, c) => n + c.segments.length, 0), ready = p.chapters.reduce((n, c) => n + c.segments.filter(s => audioState(s, p.roles) === 'ready').length, 0); return `<button class="project-card" data-action="open-project" data-id="${e(p.id)}"><div class="project-cover"><div class="book-object"><h3>${e(p.title)}</h3><span>SHENGXU<br>ORIGINAL STORY</span></div><span class="badge" style="position:absolute;top:15px;right:15px;background:#ffffffb0">${p.id === 'demo' ? (configuration.demo ? '内置真实样章' : '原创演示样章') : '本地草稿'}</span></div><div class="project-card-body"><h2>${e(p.title)}</h2><p class="small muted">${p.chapters.length} 个章节 · ${p.roles.length} 个角色</p><div class="row between" style="margin-top:23px"><span class="small muted">${ready} / ${total} 段已就绪</span><span class="small" style="color:var(--site-accent)">继续制作 ${icon('chevron')}</span></div></div></button>`; }).join('')}<button class="new-project" data-action="new-project">${icon('plus')}<span>开始一个新故事</span><span class="small">支持粘贴文本与 TXT 导入</span></button></div><p class="project-footnote">${icon('shield')} 仅在确认生成后上传所选台词至千问 AI 平台；台本存于浏览器，音频存于本机，请注意备份。</p></main>`;
}
function renderStudio() {
  const p = project(), c = chapter(), s = segment();
  const unresolved = c.segments.filter(x => !x.role || !x.confirmed).length;
  const ready = c.segments.filter(x => audioState(x, p.roles) === 'ready' && x.status !== 'failed').length;
  return `<section class="contextbar"><div><div class="breadcrumb"><button class="plain" data-action="projects">我的书籍</button>${icon('chevron')}<span>${e(p.title)}</span>${icon('chevron')}<span>章节制作</span></div><div class="book-title"><h1>${e(p.title)}</h1><span class="badge">${e(p.genre || '原创故事')}</span><span class="top-divider" style="height:17px"></span><select class="chapter-select" aria-label="切换章节" id="chapter-select">${p.chapters.map(x => `<option value="${e(x.id)}" ${x.id === c.id ? 'selected' : ''}>${e(x.title)}</option>`).join('')}</select></div></div><div class="row">${configuration.demo ? '' : `<button class="btn" data-action="voice-library">${icon('headphones')} 音色库</button>`}<button class="btn" data-action="reader">${icon('edit')} 阅读</button><button class="btn" data-action="import">${icon('upload')} 导入章节</button><button class="btn" data-action="export">${icon('download')} 导出章节</button><button class="btn primary" data-action="generate" ${store.queue ? 'disabled' : ''}>${icon('wave')} 生成本章</button></div></section><main class="workspace"><aside class="roles-pane"><div class="pane-heading"><h2>角色与声音 <span class="muted small">${p.roles.length}</span></h2><button class="icon-button" data-action="role-new" aria-label="添加角色">${icon('plus')}</button></div><p class="roles-meta">一本书，一组始终如一的声音</p><div class="roles-list">${p.roles.map(r => `<button class="role-card ${r.id === (activeRole || s?.role) ? 'active' : ''}" data-action="role" data-id="${e(r.id)}">${avatar(r)}<span class="grow"><span class="row between"><span class="role-name">${e(r.name)}</span>${r.aiCreated ? `<span class="badge ai" title="${r.voice ? 'AI 校对自动创建并试配音色，可更换' : 'AI 校对自动创建，音色待选择'}">AI</span>` : ''}<span class="role-count">${c.segments.filter(x => x.role === r.id).length} 段</span></span><span class="role-voice">${icon('wave')}${voiceName(r.voice)} · ${voiceTone(r.voice).replace(/声$/, '')}</span></span></button>`).join('')}</div><button class="btn role-add" data-action="role-new">${icon('plus')} 添加角色</button><div class="side-note"><strong>${icon('shield')} 音色在全书中保持一致</strong>修改角色音色会影响关联章节。<br>我们会在修改前提醒你。</div></aside><section class="editor-pane"><div class="editor-toolbar"><div class="tabs" aria-label="台本状态筛选">${[['all', '全部台本', c.segments.length], ['review', '待校对', unresolved], ['audio', '待生成', c.segments.length - ready]].map(([v, label, n]) => `<button class="tab ${filter === v ? 'active' : ''}" data-action="filter" data-value="${v}">${label}<span>${n}</span></button>`).join('')}</div><span class="grow"></span><button class="btn ghost small" data-action="ai-review" ${store.queue || aiRunning ? 'disabled' : ''}>${icon('edit')} AI 校对</button>${undoAttribution && undoAttribution.projectId === p.id && undoAttribution.chapterId === c.id ? '<button class="btn ghost small" data-action="undo-ai-review">撤销 AI 校对</button>' : ''}<button class="btn ghost small" data-action="select-all">全选</button><button class="btn ghost small" data-action="confirm-all" ${store.queue ? 'disabled' : ''}>${icon('check')} 确认台本</button></div>${selected.size ? `<div class="batchbar"><strong>已选 ${selected.size} 段</strong><select class="field-input" id="batch-role" aria-label="批量指派说话人"><option value="">批量指派说话人…</option>${p.roles.map(r => `<option value="${e(r.id)}">${e(r.name)}${r.id === 'n' ? ' · 叙述者' : ''}</option>`).join('')}</select><button class="btn small primary" data-action="assign-confirm-selected" ${store.queue ? 'disabled' : ''}>指派并确认</button><button class="btn small" data-action="confirm-selected" ${store.queue ? 'disabled' : ''}>确认已选</button><button class="plain small" data-action="clear-selection">清除选择</button></div>` : ''}${unresolved ? `<div class="alertbar">${icon('alert')}<span>还有 ${unresolved} 段台词需要确认，校对后即可生成整章。</span><button class="plain" data-action="locate-review">去校对 ${icon('chevron')}</button></div>` : `<div class="alertbar" style="background:var(--green-soft);border-color:#dde9df;color:var(--green)">${icon('check')}<span>台本已确认，可以先试听单段，再生成整章。</span>${selected.size ? `<button class="plain" data-action="generate-selected">生成已选 ${selected.size} 段</button>` : ''}</div>`}<div class="segment-list" id="segments">${filteredSegments().map(x => renderSegment(x, c.segments.indexOf(x), s?.id)).join('') || `<div class="empty">${icon('check')}<h3>这里已经处理好了</h3><p class="small">切回全部台本，继续打磨你的故事。</p></div>`}<div class="editor-end">— ${e(c.title)} · ${c.segments.length} 段台本 —</div></div></section>${renderInspector(s)}</main>${renderPlayer(ready, c.segments.length)}`;
}
function renderSegment(s, index, current) {
  const role = project().roles.find(r => r.id === s.role);
  return `<article class="segment ${s.id === current ? 'selected' : ''}" data-segment="${e(s.id)}" tabindex="0" aria-label="第 ${index + 1} 段，${e(role?.name || '待确认角色')}"><div class="segment-num"><span>${String(index + 1).padStart(2, '0')}</span><input type="checkbox" data-check="${e(s.id)}" aria-label="选择第 ${index + 1} 段" ${selected.has(s.id) ? 'checked' : ''}></div><div class="grow"><div class="segment-head"><span class="speaker" style="${roleStyle(role)}">${role?.id === 'n' ? icon('wave') : '<i class="dot"></i>'}${e(role?.name || '待确认角色')}</span>${s.attributed ? '<span class="badge ai" title="说话人由 AI 校对判定，请抽查">AI</span>' : ''}${statusBadge(s)}<span class="segment-time mono">${s.audio ? time(s.audio.duration) : '—'}</span></div><p class="segment-content">${e(s.text)}</p>${!s.confirmed || s.original !== s.text ? `<p class="segment-original">原文 · ${e(s.original.trim())}</p>` : ''}</div><button class="segment-play" data-action="play" data-id="${e(s.id)}" aria-label="播放第 ${index + 1} 段" ${audioState(s, project().roles) !== 'ready' ? 'disabled' : ''}>${icon('play')}</button></article>`;
}
function renderInspector(s) {
  if (!s) return '<aside class="inspector"><div class="empty">导入章节后开始编辑</div></aside>';
  const p = project(), r = p.roles.find(x => x.id === s.role), busy = ['queued', 'generating', 'unknown'].includes(s.status), n = chapter().segments.indexOf(s) + 1;
  return `<aside class="inspector" id="inspector" data-segment-id="${e(s.id)}"><div class="pane-heading"><h2>片段编辑 <span class="muted mono small"> / ${String(n).padStart(2, '0')}</span></h2><button class="icon-button" data-action="close-inspector" aria-label="收起片段编辑">${icon('sliders')}</button></div><div class="inspector-body">${s.error ? `<div class="notice" role="alert" style="margin-bottom:16px">${e(s.error)}</div>` : ''}<div class="field"><label class="field-label" for="edit-role">说话角色 <span>${s.confirmed ? '已校对' : '待确认'}</span></label><select class="field-input" id="edit-role" ${busy ? 'disabled' : ''}><option value="">请选择说话人</option>${p.roles.map(x => `<option value="${e(x.id)}" ${x.id === s.role ? 'selected' : ''}>${e(x.name)}${x.id === 'n' ? ' · 叙述者' : ''}</option>`).join('')}<option value="__new__">＋ 新建角色…</option></select></div><div class="field"><div class="field-label">角色音色 <span>全书共用</span></div><div class="inspector-voice">${avatar(r)}<div class="grow"><strong>${voiceName(r?.voice)}</strong><div class="hint" style="margin-top:2px">${voiceTone(r?.voice)}</div></div><button class="btn ghost small" data-action="voice" data-id="${e(r?.id || '')}" ${!r || busy ? 'disabled' : ''}>更换</button></div></div><div class="field"><div class="field-label">原文对照 <span>保留原始内容</span></div><div class="original">${e(s.original)}</div></div><div class="field"><label class="field-label" for="edit-text">朗读文本 <span id="edit-count">${s.text.length} 字符</span></label><textarea id="edit-text" ${busy ? 'disabled' : ''}>${e(s.text)}</textarea><p class="hint">修改此处可调整读音；只需重新生成这一段。</p><div class="row between" style="margin-top:8px"><button class="btn ghost small" data-action="split" ${busy ? 'disabled' : ''}>${icon('split')} 拆分 / 合并</button><button class="btn small" data-action="save-segment" ${busy ? 'disabled' : ''}>保存修改</button></div></div><div class="field"><label class="field-label" for="edit-pause">段后停顿 <span>不影响已生成音频</span></label><div class="range-row"><input id="edit-pause" type="range" min="0" max="3000" step="100" value="${s.pause}" ${busy ? 'disabled' : ''}><output class="range-value mono" id="pause-output">${s.pause} ms</output></div></div>${!s.confirmed ? `<button class="btn full" data-action="confirm-segment" ${busy ? 'disabled' : ''}>${icon('check')} 保存并确认本段</button>` : ''}<div class="divider"></div><div class="field-label">片段试听 <span>本机音频 · 示意波形</span></div><div class="audio-preview">${wave(n, true)}<div class="row between" style="margin-top:8px"><button class="icon-button" data-action="play" data-id="${e(s.id)}" aria-label="试听当前段" ${audioState(s, p.roles) !== 'ready' ? 'disabled' : ''}>${icon('play')}</button><span class="small muted mono">${s.audio ? time(s.audio.duration) : '00:00'}</span>${statusBadge(s)}</div></div><button class="btn full" style="margin-top:12px" data-action="generate-one" ${store.queue ? 'disabled' : ''}>${icon(s.audio ? 'refresh' : 'wave')} ${s.audio ? '重新生成这一段' : '生成这一段'}</button>${s.previous ? `<button class="btn ghost full small" style="margin-top:6px" data-action="previous-version">查看上一版</button>` : ''}</div></aside>`;
}
function renderPlayer(ready, total) {
  const q = store.queue, r = project().roles.find(x => x.id === segment()?.role);
  return `<footer class="player"><div class="player-description">${avatar(r)}<div><div class="player-title" id="player-title">章节顺序试听</div><div class="player-subtitle">真实音频 · 按段后停顿顺序播放</div></div></div><div class="player-controls"><button class="icon-button" data-action="player-previous" aria-label="上一个片段">${icon('previous')}</button><button class="play-big" data-action="play-sequence" aria-label="顺序播放" id="master-play">${icon(player.playing ? 'pause' : 'play')}</button><button class="icon-button" data-action="player-next" aria-label="下一个片段">${icon('next')}</button></div><div class="player-track"><span class="player-time mono" id="elapsed">00:00</span><div class="progress-track"><div class="progress-fill" id="play-progress"></div></div><span class="player-time mono" id="duration">00:00</span></div><div class="player-status"><div class="row between"><span class="small muted">${q ? `${q.paused ? '结果待核对' : q.cancelRequested ? '等待当前片段结束' : '正在生成'} ${q.done} / ${q.ids.length}` : '本章音频准备进度'}</span>${q ? (q.paused ? '<button class="plain small" data-action="recover-job">检查结果</button>' : `<button class="plain small" data-action="cancel-job" ${q.cancelRequested ? 'disabled' : ''}>取消</button>`) : `<strong class="small mono">${ready} / ${total}</strong>`}</div><div class="progress-track"><div class="job-progress" style="width:${q ? q.done / q.ids.length * 100 : total ? ready / total * 100 : 0}%"></div></div></div></footer>`;
}

function modalHeading(title, sub, label = 'STORY WORKSHOP') { return `<div class="modal-heading"><div><div class="eyebrow">${label}</div><h2 id="modal-title">${title}</h2><p class="small muted">${sub}</p></div><button class="icon-button" data-action="close-modal" aria-label="关闭弹窗">${icon('close')}</button></div>`; }
function openModal(type, data = {}) {
  modalState = { type, ...data };
  renderModal();
  if (!dialog.open) dialog.showModal();
}
function closeModal() { if (exportRunning) { toast('正在本机合并音频，请等待导出结束。'); return; } if (aiRunning) { toast('AI 校对正在进行，请等待结果返回。'); return; } if (cloneRecording) { cloneRecording.cancel(); void cloneRecording.done.catch(() => {}); cloneRecording = null; } if (modalState?.type === 'clone' && modalState.blobUrl) URL.revokeObjectURL(modalState.blobUrl); dialog.close(); modalState = null; if (downloadUrl) { URL.revokeObjectURL(downloadUrl); downloadUrl = null; } }
function modalError(message) { const el = dialog.querySelector('.modal-error'); if (el) el.textContent = message; else toast(message); }
function renderModal() {
  const m = modalState;
  if (!m) return;
  const p = project(), c = chapter();
  let html = '';
  if (m.type === 'import' || m.type === 'new-project') {
    const isNew = m.type === 'new-project';
    html = `${modalHeading(isNew ? '开始一个新故事' : '导入新章节', '粘贴文本或选择 TXT，原文将被完整保留。')}<form id="import-form" class="modal-body"><div class="modal-error" role="alert"></div>${isNew ? '<div class="field"><label class="field-label" for="book-name">书籍名称</label><input id="book-name" type="text" name="book" placeholder="给你的故事起个名字" maxlength="60" required></div>' : ''}<div class="field"><label class="field-label" for="chapter-name">章节名称</label><input id="chapter-name" type="text" name="title" placeholder="例如：第三章 · 海风的方向" maxlength="80" required></div><label class="file-drop">${icon('upload')}<input type="file" id="txt-file" accept=".txt,text/plain" aria-label="选择 UTF-8 TXT 文件"></label><div class="field"><label class="field-label" for="import-text">章节正文 <span id="import-count">0 / 20,000</span></label><textarea id="import-text" name="text" style="min-height:160px" placeholder="把故事粘贴在这里……" required></textarea><p class="hint">按段落拆分，带引号的台词需手动指定角色；本应用生成时单段最多 500 字符，长段请手动拆分。</p></div><label class="check-label"><input type="checkbox" name="rights" required>我拥有这些文本的使用权；导入时只保存到当前浏览器，生成时会另行确认上传。</label></form><div class="modal-footer"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" type="submit" form="import-form">${icon('file')} 导入并校对</button></div>`;
  } else if (m.type === 'voice') {
    const r = p.roles.find(x => x.id === m.roleId);
    const value = m.value || r.voice;
    const affected = p.chapters.flatMap(ch => ch.segments.filter(s => s.role === r.id && s.audio)).length;
    const duplicate = p.roles.find(x => x.id !== r.id && x.voice === value);
    html = `${modalHeading(`为「${e(r.name)}」选择声音`, '千问官方预置音色；展示波形仅为示意，实际声音以生成结果为准。', 'VOICE CASTING')}<div class="modal-body"><div class="modal-error" role="alert"></div><div class="voice-list">${voices.map(v => `<button class="voice-option ${v.id === value ? 'selected' : ''}" data-action="pick-voice" data-id="${v.id}" aria-pressed="${v.id === value}" ${v.disabled ? 'disabled' : ''}><div class="row between"><h3>${v.name}</h3>${v.id === value ? icon('check') : icon('wave')}</div><p>${v.tone} · ${v.desc}</p>${wave(v.name.length + voices.indexOf(v))}</button>`).join('')}</div><div class="notice">${icon('alert')} ${affected ? `更换后，全书该角色的 ${affected} 段已有音频将标记为过期，需要重新生成。` : '这个声音将用于该角色在本书中的所有章节。'}${duplicate ? `<br>「${e(duplicate.name)}」也使用此音色，角色区分度可能降低；可明确确认后继续。` : ''}</div><p class="hint">确认音色后，可在片段编辑中先生成一小段试听；会另行确认上传与费用。</p></div><div class="modal-footer"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="apply-voice" data-id="${e(value)}">确认使用「${voiceName(value)}」</button></div>`;
  } else if (m.type === 'role' || m.type === 'role-new') {
    const r = p.roles.find(x => x.id === m.roleId);
    html = `${modalHeading(r ? `角色设置 · ${e(r.name)}` : '添加一个新角色', '角色名称和别名用于整理台词，音色在全书中共用。')}<form class="modal-body" id="role-form"><div class="modal-error" role="alert"></div><div class="field"><label class="field-label" for="role-name">角色名称</label><input id="role-name" name="name" type="text" value="${e(r?.name)}" maxlength="30" ${r?.id === 'n' ? 'readonly' : ''} required></div><div class="field"><label class="field-label" for="role-aliases">别名 <span>用逗号分隔</span></label><input id="role-aliases" name="aliases" type="text" value="${e(r?.aliases)}" placeholder="例如：小晚，林小姐" maxlength="120"></div><div class="field"><label class="field-label" for="role-voice">固定音色</label><select class="field-input" id="role-voice" name="voice">${voices.map(v => `<option value="${v.id}" ${v.id === r?.voice ? 'selected' : ''} ${v.disabled ? 'disabled' : ''}>${v.name} · ${v.tone}</option>`).join('')}</select><p class="hint">更换已有角色的音色会再提示跨章节影响。</p></div></form><div class="modal-footer"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" form="role-form" type="submit">保存角色</button></div>`;
  } else if (m.type === 'generate') {
    const requested = m.ids || c.segments.filter(s => audioState(s, p.roles) !== 'ready' || s.status === 'failed').map(s => s.id);
    const all = c.segments.filter(s => requested.includes(s.id));
    let parts = all, skippedIssues = [];
    if (m.deliver) {
      const ok = all.filter(s => !generationIssues(p, [s]).length);
      skippedIssues = all.filter(s => generationIssues(p, [s]).length).flatMap(s => generationIssues(p, [s]).map(i => ({ ...i, index: c.segments.indexOf(s) })));
      if (ok.length) { parts = ok; m.ids = ok.map(s => s.id); } else m.ids = requested;
    } else m.ids = requested;
    const issues = generationIssues(p, parts);
    const skippedCount = new Set(skippedIssues.map(i => i.segmentId)).size;
    const partial = !issues.length && skippedCount > 0;
    html = `${modalHeading(issues.length ? '生成前，再确认一下' : '准备好，让故事开口', issues.length ? '先处理以下台本问题，不会擅自猜测说话角色。' : `将为 ${parts.length} 段台词生成真实语音${partial ? `，跳过 ${skippedCount} 段待处理` : ''}。`)}<div class="modal-body"><div class="modal-error" role="alert"></div>${issues.length ? renderIssues(issues) : `<div class="row between" style="padding:10px 0 22px"><span class="muted">待处理文本</span><strong>${parts.reduce((n, s) => n + s.text.length, 0)} 字符</strong></div>${partial ? `<div class="notice" style="margin-bottom:14px">${icon('alert')} 以下 ${skippedCount} 段暂不生成，处理后再点「生成本章」会自动补生成：</div>${renderIssues(skippedIssues)}` : ''}${configuration.demo ? `<div class="notice">${icon('shield')} 演示模式：本次生成回放内置样章的预生成真实模型音频，不产生实时调用与计费；没有预生成结果的文本会被明确拒绝。</div>` : `<div class="notice">${icon('shield')} 所选台词将发送至千问 AI 平台，按账户实际用量计费。失败重试、重新生成可能再次计费；取消只停止尚未提交的片段。</div>`}<p class="hint">${e(configuration.model || MODEL)} · 本应用单段上限 ${MAX_SEGMENT_CHARACTERS} 字符。建议先生成一小段验证音色和账户权限。</p>${configuration.configured ? `<label class="check-label" style="margin-top:18px"><input type="checkbox" id="generation-consent">${configuration.demo ? '我确认拥有文本使用权，并知晓演示模式仅回放预生成结果、不产生调用费用。' : '我确认拥有文本使用权，同意发送所选台词至千问 AI 平台并承担调用费用。'}</label>` : `<div class="notice" style="margin-top:16px">本地接口尚未配置，暂不能生成。${e(configuration.error || '请在设置面板或本机 .env 中配置 API 密钥。')}</div><button class="btn small" style="margin-top:12px" data-action="help">查看安全配置方法</button>`}`}</div><div class="modal-footer"><button class="btn" data-action="close-modal">返回台本</button>${!issues.length && parts.length ? '<button class="btn primary" data-action="start-job" disabled>开始生成</button>' : ''}</div>`;
  } else if (m.type === 'ai-review') {
    const parts = c.segments.filter(s => !['queued', 'generating', 'unknown'].includes(s.status));
    const chars = parts.reduce((n, s) => n + s.text.length, 0);
    const estimate = (chars + 600) / 1e6 * 0.15 + (parts.length * 20 + 100) / 1e6 * 1.5;
    html = `${modalHeading('AI 校对 · 判定说话人', '云端模型优先使用已有角色，新说话人自动创建并试配音色；无法判断的台词保留手动校对。', 'AI PROOFREADING')}<div class="modal-body"><div class="modal-error" role="alert"></div><div class="row between" style="padding:10px 0 14px"><span class="muted">待上传文本</span><strong>${chars} 字符 · ${parts.length} 段</strong></div><div class="row between" style="padding:0 0 18px"><span class="muted">当前角色表</span><strong style="text-align:right">${p.roles.map(r => e(r.name)).join('、')}</strong></div>${p.roles.length === 1 ? `<div class="notice" style="margin-bottom:14px">${icon('alert')} 本书角色表目前只有「${e(p.roles[0].name)}」：AI 将按原文自动新建说话人角色并试配音色（可更换）。</div>` : ''}${configuration.demo ? `<div class="notice">${icon('shield')} 演示模式：本次校对回放内置样章《灯塔来信》的预生成校对回执（含真实模型用量记录），不产生实时调用与计费；改写过的章节会被明确拒绝。AI 优先使用已有角色，新说话人自动创建并试配音色（可更换）。</div>` : `<div class="notice">${icon('shield')} 本章文本将发送至千问 AI 平台（${e(configuration.chatModel || 'qwen-flash')}）判断说话人，按账户实际用量计费；估算约 ¥${estimate.toFixed(3)}（按刊例价估算，以实际账单为准）。此操作不生成音频。AI 优先使用已有角色（别名自动归并，已设音色不会被改动）；原文明确出现的新说话人会自动创建角色并试配音色（可更换），单次最多 12 个；尚未配音色的已有角色也会一并补配。</div>`}<p class="hint">匹配的片段会自动指派并确认，标注「AI」，请抽查结果；可一键「撤销 AI 校对」恢复原状。无法判断的片段仍待校对。</p>${configuration.configured ? `<label class="check-label" style="margin-top:18px"><input type="checkbox" id="ai-consent">${configuration.demo ? '我确认拥有文本使用权，并知晓演示模式仅回放预生成校对结果、不产生调用费用。' : '我确认拥有文本使用权，同意发送本章文本至千问 AI 平台并承担调用费用。'}</label>` : `<div class="notice" style="margin-top:16px">本地接口尚未配置，暂不能使用 AI 校对。${e(configuration.error || '请在设置面板或本机 .env 中配置 API 密钥。')}</div>`}</div><div class="modal-footer"><button class="btn" data-action="close-modal">返回台本</button><button class="btn primary" data-action="start-ai-review" disabled>开始 AI 校对</button></div>`;
  } else if (m.type === 'export') {
    const issues = issuesFor(p, c);
    html = `${modalHeading('导出这一章', issues.length ? `还有 ${new Set(issues.map(i => i.segmentId)).size} 个片段需要处理。` : '台本与音频状态已匹配，选择你的交付格式。', 'CHAPTER DELIVERY')}<div class="modal-body"><div class="modal-error" role="alert"></div>${issues.length ? renderIssues(issues) : `<div class="row between"><span class="muted">${e(c.title)}</span><span class="badge green">${icon('check')} 检查通过</span></div><div class="format-grid"><label class="format-option"><input type="radio" name="format" value="mp3">MP3<small>24 kHz · 单声道 · 96 kbps</small></label><label class="format-option"><input type="radio" name="format" value="wav" checked>WAV<small>24 kHz · 单声道 · 16-bit</small></label></div><label class="check-label"><input type="checkbox" id="reviewed">我已检查当前台本、角色和片段音频。</label><div class="notice" style="margin-top:17px">在本机按台本顺序拼接音频，保留每段设置的段后停顿；导出不再调用模型。</div>`}</div><div class="modal-footer"><button class="btn" data-action="close-modal">返回工作台</button>${!issues.length ? '<button class="btn primary" data-action="finish-export">导出并下载</button>' : ''}</div>`;
  } else if (m.type === 'export-done') {
    html = `${modalHeading('章节音频已生成', '已发起文件下载；也可以再次点击下方按钮保存。')}<div class="modal-body" style="text-align:center;padding:30px"><div class="success-mark">${icon('check')}</div><h2>${e(m.title)}</h2><p class="muted" style="margin:12px 0;font-size:13px">${e(m.format.toUpperCase())} · ${(m.bytes / 1024 / 1024).toFixed(2)} MB · 含段后停顿</p><a class="btn primary" id="chapter-download" href="${e(downloadUrl)}" download="${e(m.filename)}">${icon('download')} 保存章节音频</a></div><div class="modal-footer"><button class="btn" data-action="close-modal">返回继续制作</button></div>`;
  } else if (m.type === 'split') {
    const s = segment();
    html = `${modalHeading('调整片段边界', '拆分与合并会清除受影响的音频，并要求重新校对。')}<div class="modal-body"><div class="modal-error" role="alert"></div><p class="original" style="max-height:140px">${e(s.original)}</p><div class="field" style="margin-top:20px"><label class="field-label" for="split-at">在第几个字符后拆分</label><input id="split-at" type="number" min="1" max="${s.original.length - 1}" value="${Math.max(1, Math.floor(s.original.length / 2))}" class="field-input" style="padding:10px;width:100%"></div><label class="field-label" for="merge-role">合并后的角色</label><select class="field-input" id="merge-role">${p.roles.map(r => `<option value="${e(r.id)}" ${r.id === s.role ? 'selected' : ''}>${e(r.name)}</option>`).join('')}</select><p class="hint">仅可与下一段合并，原文顺序保持不变。</p></div><div class="modal-footer"><button class="btn" data-action="merge-next" ${c.segments.at(-1)?.id === s.id ? 'disabled' : ''}>与下一段合并</button><button class="btn primary" data-action="split-now">拆分本段</button></div>`;
  } else if (m.type === 'previous') {
    const s = segment(), valid = !['queued', 'generating', 'unknown'].includes(s.status) && realAudio(s.previous) && s.previous.voice === p.roles.find(r => r.id === s.role)?.voice;
    html = `${modalHeading('上一版片段', '仅保留当前版和上一版，回退不会修改全书音色。')}<div class="modal-body"><div class="original">${e(s.previous?.text)}</div><div class="notice" style="margin-top:15px">${valid ? '恢复后将同步恢复这段朗读文本和音频快照。' : '上一版音色与当前角色配置不一致，不能恢复为当前可导出片段。'}</div></div><div class="modal-footer"><button class="btn" data-action="close-modal">取消</button><button class="btn primary" data-action="restore-previous" ${!valid ? 'disabled' : ''}>恢复上一版</button></div>`;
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
  } else if (configuration.demo) {
    html = `${modalHeading('千问接口与本地数据', '公开演示版为预生成回放，接口配置不可修改。')}<div class="modal-body stack"><div class="notice">${icon('shield')} 演示模式的音频与 AI 校对结果均来自千问真实模型的预生成回执，不产生实时调用。如需接入自己的模型与密钥，请在本机运行完整版。</div><div class="notice">台本保存在当前浏览器；演示资产随站点分发，不上传任何内容。</div></div><div class="modal-footer"><button class="btn primary" data-action="close-modal">返回工作台</button></div>`;
  } else {
    const chatCustom = !CHAT_MODELS.includes(configuration.chatModel);
    const ttsCustom = !TTS_MODELS.includes(configuration.model);
    const keyHint = configuration.keySource === 'panel' ? '已保存在本机后端；输入新值可替换，留空保持不变' : configuration.keySource === 'env' ? '当前由 .env 提供；输入可在设置面板覆盖' : '尚未配置；填写后只保存在本机后端';
    const modelOptions = (presets, current, custom) => `${presets.map(m => `<option value="${m}" ${!custom && current === m ? 'selected' : ''}>${m}</option>`).join('')}<option value="__custom__" ${custom ? 'selected' : ''}>自定义…</option>`;
    html = `${modalHeading('接口与模型设置', '选择角色校对的大语言模型与语音合成的 TTS 模型；密钥只存本机后端，不会返回浏览器。')}<div class="modal-body stack"><div class="modal-error" role="alert"></div><div class="notice"><strong>${configuration.configured ? '配置已读取（不代表账户权限已验证）' : '尚未配置 API 密钥'}</strong><br>密钥来源：${configuration.keySource === 'panel' ? '设置面板' : configuration.keySource === 'env' ? '.env 文件' : '未配置'} · 校对模型：${e(configuration.chatModel || 'qwen-flash')} · TTS 模型：${e(configuration.model || MODEL)}</div><div class="field"><label class="field-label" for="set-chat-model">角色校对 · 大语言模型</label><select class="field-input" id="set-chat-model">${modelOptions(CHAT_MODELS, configuration.chatModel, chatCustom)}</select></div><div class="field"><label class="field-label" for="set-chat-model-custom">自定义校对模型名（填写后优先于下拉）</label><input class="field-input" id="set-chat-model-custom" type="text" maxlength="64" value="${chatCustom ? e(configuration.chatModel) : ''}" placeholder="例如 qwen-max-latest"></div><div class="field"><label class="field-label" for="set-chat-endpoint">校对接口地址（https，返回千问同格式 JSON）</label><input class="field-input" id="set-chat-endpoint" type="url" maxlength="500" value="${e(configuration.chatEndpoint || 'https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions')}"></div><div class="field"><label class="field-label" for="set-tts-model">语音合成 · TTS 模型</label><select class="field-input" id="set-tts-model">${modelOptions(TTS_MODELS, configuration.model, ttsCustom)}</select></div><div class="field"><label class="field-label" for="set-tts-model-custom">自定义 TTS 模型名（填写后优先于下拉）</label><input class="field-input" id="set-tts-model-custom" type="text" maxlength="64" value="${ttsCustom ? e(configuration.model) : ''}" placeholder="例如 my-tts-v2"></div><div class="field"><label class="field-label" for="set-tts-endpoint">TTS 接口地址（https，返回千问同格式音频下载地址）</label><input class="field-input" id="set-tts-endpoint" type="url" maxlength="500" value="${e(configuration.endpoint || 'https://maas.qianwenaiapi.com/api/v1/services/audio/tts/SpeechSynthesizer')}"></div><div class="field"><label class="field-label" for="set-api-key">API 密钥</label><input class="field-input" id="set-api-key" type="password" maxlength="200" autocomplete="off" placeholder="${keyHint}"><p class="hint">密钥保存于本机 data/config.json（仅当前用户可读），界面与接口响应都不会回显；也可继续用 .env 的 DASHSCOPE_API_KEY。不要把密钥放进 web 目录、截图或聊天。</p></div><div class="notice">自定义接口需兼容千问响应格式；默认地址保持官方结果域校验。保存后立即生效，无需重启。</div></div><div class="modal-footer"><button class="btn" data-action="reset" ${store.queue ? 'disabled' : ''}>重置演示数据</button><button class="btn" data-action="reset-settings">恢复默认</button><button class="btn" data-action="check-config">重新检查配置</button><button class="btn primary" data-action="save-settings">保存设置</button></div>`;
  }
  dialog.innerHTML = html;
}
function renderIssues(issues) { return `<div class="issue-list">${issues.map(i => `<button class="issue" data-action="locate-issue" data-id="${e(i.segmentId)}"><span class="number">${String((i.index || 0) + 1).padStart(2, '0')}</span><span>${e(i.message)}</span>${icon('chevron')}</button>`).join('')}</div>`; }
function hasDraft() { const el = document.getElementById('edit-text'), s = segment(); return el && s && (el.value !== s.text || document.getElementById('edit-role').value !== (s.role || '')); }
function leaveEditor() { if (hasDraft()) { toast('当前片段有未保存修改，请先点击“保存修改”。'); return false; } return true; }
function saveSegment(confirm = false) {
  const s = segment();
  editSegment(s, { text: document.getElementById('edit-text').value, role: document.getElementById('edit-role').value || null, pause: document.getElementById('edit-pause').value });
  if (confirm) { if (!s.role) throw new Error('请先选择说话角色'); s.confirmed = true; }
  persist(); render(); toast(confirm ? '本段已确认，可以生成声音了。' : '修改已保存；文本或音色变化只需重做受影响片段。');
}
function goStudio(pId, cId) { if (!leaveEditor()) return; stopPlayer(true); store.projectId = pId || project().id; store.chapterId = cId || project().chapters[0].id; selectedId = null; selected.clear(); filter = 'all'; view = 'studio'; history.replaceState(null, '', location.pathname); persist(); render(); }
function selectSegment(id) { if (!leaveEditor()) return; selectedId = id; render(); document.getElementById('inspector')?.classList.add('mobile-open'); }
function locate(id) { if (!leaveEditor()) return; if (dialog.open) closeModal(); filter = 'all'; selectedId = id; render(); document.querySelector(`[data-segment="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); document.getElementById('inspector')?.classList.add('mobile-open'); }
async function api(path, body, binary = false, timeout = binary ? 180000 : 15000) {
  if (window.__SHENGXU_STATIC_DEMO__ === true) {
    const { staticApi } = await import('./demo-static.mjs');
    return staticApi(path, body, binary);
  }
  const response = await fetch(path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
  if (!response.ok) {
    const data = await response.json();
    throw Object.assign(new Error(data.error || '本地服务请求失败'), { status: response.status });
  }
  return binary ? response.blob() : response.json();
}
function mergeVoices(config) {
  const list = config.cloned || [];
  const ok = list.filter(v => v.status === 'OK').map(v => ({ id: v.id, name: v.name, tone: '克隆音色', desc: '我的复刻声音', cloned: true }));
  const deploying = list.filter(v => v.status === 'DEPLOYING').map(v => ({ id: v.id, name: v.name, tone: '克隆音色 · 审核中', desc: '审核通过后可用', cloned: true, disabled: true }));
  return [...config.voices, ...ok, ...deploying];
}
async function loadConfiguration() {
  try { configuration = await api('/api/config'); voices = mergeVoices(configuration); }
  catch { configuration = { ...configuration, configured: false, error: '未连接到本地后端，请使用项目的 npm start 启动地址。' }; }
  if (configuration.demo && freshBoot && !demoSeeded) {
    try { store = await api('/api/demo-seed'); demoSeeded = true; selectedId = null; persist(); render(false); }
    catch { configuration = { ...configuration, demo: false }; }
  }
  render();
  if (modalState && ['help', 'generate', 'ai-review'].includes(modalState.type)) renderModal();
}
function generationIssues(p, parts) {
  const issues = issuesFor(p, { segments: parts }, false);
  for (const [index, s] of parts.entries()) {
    const role = p.roles.find(r => r.id === s.role);
    if (role?.voice && !voices.some(v => v.id === role.voice && !v.disabled)) issues.push({ segmentId: s.id, index, kind: 'voice', message: '角色音色已失效（被删除或审核中），请重新指派音色' });
  }
  return issues;
}
function startQueue(ids, deliver = false) {
  if (store.queue) throw new Error('已有任务未完成，请先查询结果');
  if (!configuration.configured) throw new Error('请先配置本地千问 AI 平台接口');
  if (!document.getElementById('generation-consent')?.checked) throw new Error('请先确认文本上传与调用计费');
  const p = project(), c = chapter(), parts = c.segments.filter(s => ids.includes(s.id));
  if (generationIssues(p, parts).length) throw new Error('请先完成台本与角色校对');
  if (parts.some(s => s.id === player.id)) stopPlayer(true);
  const oldStatuses = parts.map(s => s.status);
  parts.forEach(s => s.status = 'queued');
  store.queue = { projectId: p.id, chapterId: c.id, ids: parts.map(s => s.id), done: 0, requestId: null, cancelRequested: false, deliver: !!deliver };
  persist();
  if (!saveOk) { store.queue = null; parts.forEach((s, i) => s.status = oldStatuses[i]); throw new Error('无法保存任务标识，未提交任何收费请求'); }
  closeModal(); render(); void runQueue();
}
async function runQueue(recoverOnly = false) {
  if (queueRunning || !store.queue) return;
  const q = store.queue, p = store.projects.find(x => x.id === q.projectId), c = p?.chapters.find(x => x.id === q.chapterId);
  if (!c) { store.queue = null; persist(); return; }
  queueRunning = true; q.paused = false;
  if (recoverOnly) q.cancelRequested = true;
  let current;
  try {
    while (q.done < q.ids.length) {
      current = c.segments.find(s => s.id === q.ids[q.done]);
      if (!current || (q.cancelRequested && !q.requestId)) break;
      let result;
      if (q.requestId) result = await api(`/api/jobs/${q.requestId}`);
      else {
        q.requestId = uid(); current.requestId = q.requestId; current.status = 'generating';
        delete current.error; persist(); render();
        if (!saveOk) { current.status = 'idle'; q.requestId = null; throw Object.assign(new Error('任务标识未保存，未提交生成'), { status: 400 }); }
        result = await api('/api/jobs', { id: q.requestId, text: current.text, voice: p.roles.find(r => r.id === current.role).voice, consent: true });
      }
      const deadline = Date.now() + 210000;
      while (result.status === 'generating') {
        if (Date.now() > deadline) throw new Error('查询超时');
        await new Promise(resolve => setTimeout(resolve, 400));
        result = await api(`/api/jobs/${q.requestId}`);
      }
      if (result.status !== 'completed') { current.status = 'failed'; current.error = result.error || '生成未完成，请核对千问 AI 平台用量后重试'; q.cancelRequested = true; toast(current.error); break; }
      finishSegment(current, p.roles, result.audio);
      q.done++; q.requestId = null; persist(); render();
      if (!saveOk) { q.cancelRequested = true; break; }
    }
    c.segments.forEach(s => { if (s.status === 'queued') s.status = 'idle'; });
    const deliver = q.deliver && !q.cancelRequested && current?.status !== 'failed';
    store.queue = null; persist(); render();
    if (deliver) { playChapter(); toast('整章合成完成，已开始顺序试听；需要文件可点“导出章节”。'); }
    else toast(current?.status === 'failed' ? current.error : q.cancelRequested ? '已停止后续提交，已完成片段保留；剩余台词需手动开始生成。' : '音频已生成并保存到本机，可以试听与导出。');
  } catch (error) {
    c.segments.forEach(s => { if (s.status === 'queued') s.status = 'idle'; });
    if (error.status && error.status < 500) {
      if (current) { current.status = 'failed'; current.error = error.message; }
      store.queue = null;
    } else {
      if (current) { current.status = 'unknown'; current.error = '连接中断，结果尚未确认；请点击“检查结果”，不要重复提交。'; }
      q.paused = true; q.cancelRequested = true;
    }
    persist(); render(); toast(current?.error || error.message);
  } finally { queueRunning = false; }
}
function cancelQueue() {
  if (!store.queue) return;
  store.queue.cancelRequested = true;
  persist(); render();
  toast('已停止后续提交；当前片段可能已计费，将等待结果并保留音频。');
}
function stopPlayer(reset = false) {
  clearTimeout(playerTimer); audioElement.pause(); player.playing = false;
  if (reset) { audioElement.removeAttribute('src'); audioElement.load(); player = { id: null, elapsed: 0, duration: 1, playing: false, sequence: false }; }
  updatePlayer();
}
async function playSegment(id, sequence = false) {
  const s = chapter().segments.find(x => x.id === id);
  if (!s || audioState(s, project().roles) !== 'ready' || s.status !== 'idle') { stopPlayer(); toast('此片段尚无可用音频，请先完成校对和生成。'); return; }
  clearTimeout(playerTimer);
  const resume = player.id === id && audioElement.getAttribute('src') === s.audio.url && audioElement.currentTime < s.audio.duration;
  if (!resume) { audioElement.src = s.audio.url; audioElement.currentTime = 0; }
  player = { id, elapsed: resume ? audioElement.currentTime : 0, duration: s.audio.duration, playing: true, sequence };
  updatePlayer();
  try { await audioElement.play(); }
  catch (error) { if (player.id !== id || error.name === 'AbortError') return; stopPlayer(); toast(error.name === 'NotAllowedError' ? '请再次点击播放，允许浏览器播放声音。' : '音频无法播放，请检查本地音频文件。'); }
}
function playChapter() { const first = chapter().segments.find(s => audioState(s, project().roles) === 'ready' && s.status === 'idle'); if (first) void playSegment(first.id, true); }
audioElement.addEventListener('timeupdate', () => { if (player.id) { player.elapsed = audioElement.currentTime; updatePlayer(); } });
audioElement.addEventListener('ended', () => {
  const i = chapter().segments.findIndex(s => s.id === player.id), s = chapter().segments[i], next = chapter().segments[i + 1];
  if (player.sequence && next) playerTimer = setTimeout(() => void playSegment(next.id, true), s.pause);
  else stopPlayer();
});
audioElement.addEventListener('error', () => {
  if (!audioElement.getAttribute('src') || !player.id) return;
  const s = chapter().segments.find(s => s.id === player.id);
  stopPlayer();
  if (s && audioElement.error?.code !== 1) { s.status = 'failed'; s.error = '本地音频文件缺失或不可播放，请检查文件后重新生成。'; persist(); render(); toast(s.error); }
});
function updatePlayer() {
  const progress = document.getElementById('play-progress');
  if (!progress) return;
  progress.style.width = `${player.elapsed / player.duration * 100}%`;
  document.getElementById('elapsed').textContent = time(player.elapsed);
  document.getElementById('duration').textContent = player.id ? time(player.duration) : '00:00';
  document.getElementById('master-play').innerHTML = icon(player.playing ? 'pause' : 'play');
  const n = chapter().segments.findIndex(s => s.id === player.id);
  document.getElementById('player-title').textContent = n >= 0 ? `正在预览 · 第 ${String(n + 1).padStart(2, '0')} 段` : '章节顺序试听';
}

const actions = {
  projects() { if (!leaveEditor()) return; stopPlayer(true); view = 'projects'; history.replaceState(null, '', '?view=projects'); render(); },
  studio() { goStudio(store.projectId, store.chapterId); },
  reader() { if (!leaveEditor()) return; stopPlayer(true); view = 'reader'; readerOpen = null; history.replaceState(null, '', '?view=reader'); render(); },
  'reader-open'(button) { const id = button.dataset.id; readerOpen = readerOpen === id ? null : id; render(); if (readerOpen) document.querySelector(`[data-reader="${CSS.escape(readerOpen)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); },
  'reader-assign'(button) { const s = chapter().segments.find(x => x.id === button.dataset.id); editSegment(s, { role: button.dataset.role, confirmed: true }); persist(); readerOpen = null; render(); toast('已为这段指派角色并完成校对。'); },
  'reader-new-role'(button) { openModal('role-new', { assignSegmentId: button.dataset.id, readerAssign: true }); },
  'reader-next'() { const next = chapter().segments.find(s => !s.role || !s.confirmed); if (!next) { toast('本章段落都已配好角色。'); return; } readerOpen = next.id; render(); document.querySelector(`[data-reader="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); },
  'open-project'(b) { goStudio(b.dataset.id); },
  import() { if (leaveEditor()) openModal('import'); },
  'new-project'() { if (leaveEditor()) openModal('new-project'); },
  help() { openModal('help'); },
  'close-modal': closeModal,
  role(b) { if (leaveEditor()) { activeRole = b.dataset.id; openModal('role', { roleId: b.dataset.id }); } },
  'role-new'() { openModal('role-new'); },
  voice(b) { if (leaveEditor() && b.dataset.id) openModal('voice', { roleId: b.dataset.id }); },
  'pick-voice'(b) { modalState.value = b.dataset.id; renderModal(); },
  'check-config': loadConfiguration,
  async 'save-settings'() {
    const value = id => document.getElementById(id).value.trim();
    try {
      const pick = (selectId, customId) => {
        const custom = value(customId);
        if (custom) return custom;
        const selected = value(selectId);
        if (selected === '__custom__') throw new Error('选择「自定义…」时请填写模型名。');
        return selected;
      };
      const body = { chatModel: pick('set-chat-model', 'set-chat-model-custom'), ttsModel: pick('set-tts-model', 'set-tts-model-custom'), chatEndpoint: value('set-chat-endpoint'), ttsEndpoint: value('set-tts-endpoint') };
      const key = document.getElementById('set-api-key').value;
      if (key.trim()) body.apiKey = key.trim();
      configuration = await api('/api/settings', body);
      voices = mergeVoices(configuration);
      toast('设置已保存，立即生效。'); render(); renderModal();
    } catch (error) { modalError(error.message); }
  },
  async 'reset-settings'() {
    try {
      configuration = await api('/api/settings', { reset: true });
      voices = mergeVoices(configuration);
      toast('已恢复默认接口与模型。'); render(); renderModal();
    } catch (error) { modalError(error.message); }
  },
  'recover-job'() { return runQueue(true); },
  'apply-voice'(b) { assignVoice(project(), modalState.roleId, b.dataset.id); persist(); closeModal(); render(); toast('固定音色已更新，受影响的已有片段已标记为需重生成。'); },
  filter(b) { if (!leaveEditor()) return; filter = b.dataset.value; render(); },
  'locate-review'() { const s = chapter().segments.find(x => !x.role || !x.confirmed); if (s) locate(s.id); },
  'locate-issue'(b) { locate(b.dataset.id); },
  'save-segment'() { saveSegment(); },
  'confirm-segment'() { saveSegment(true); },
  'confirm-all'() { if (!leaveEditor()) return; if (chapter().segments.some(s => !s.role)) { toast('请先为所有待确认台词指定说话人，系统不会替你猜测。'); actions['locate-review'](); return; } chapter().segments.forEach(s => s.confirmed = true); persist(); render(); toast('本章台本已确认。'); },
  'ai-review'() {
    if (!leaveEditor()) return;
    if (store.queue) { toast('请等待生成任务结束后再使用 AI 校对。'); return; }
    openModal('ai-review');
  },
  'select-all'() { const ids = filteredSegments().map(s => s.id); const all = ids.length && ids.every(id => selected.has(id)); ids.forEach(id => all ? selected.delete(id) : selected.add(id)); render(); },
  async 'start-ai-review'(button) {
    if (aiRunning) return;
    if (!document.getElementById('ai-consent')?.checked) throw new Error('请先确认文本上传与调用计费');
    const p = project(), c = chapter();
    const parts = c.segments.filter(s => !['queued', 'generating', 'unknown'].includes(s.status));
    if (!parts.length) throw new Error('没有可校对的台本');
    aiRunning = true; button.disabled = true; button.textContent = 'AI 校对中…';
    try {
      const result = await api('/api/attribute', { consent: true, roles: p.roles.map(r => r.name), uncast: p.roles.filter(r => !r.voice).map(r => r.name), usedVoices: p.roles.map(r => r.voice).filter(Boolean), segments: parts.map(s => ({ id: s.id, text: s.text })) }, false, 120000);
      const byId = new Map(result.attributions.map(a => [a.id, a]));
      const changes = []; const createdRoleIds = []; const voiceFills = []; let matched = 0;
      const aliasTokens = r => (r.aliases || '').split(/[,，]/).map(x => x.trim()).filter(Boolean);
      for (const s of parts) {
        const attribution = byId.get(s.id);
        const name = attribution?.role;
        if (!name) continue;
        let role = p.roles.find(r => r.name === name) || p.roles.find(r => aliasTokens(r).includes(name));
        if (!role) {
          if (createdRoleIds.length >= 12) continue;
          role = { id: uid(), name, aliases: '', voice: attribution.voice || null, color: ['rose', 'blue', 'amber', 'sage'][p.roles.length % 4], aiCreated: true };
          p.roles.push(role); createdRoleIds.push(role.id);
        } else if (!role.voice && attribution.voice) { role.voice = attribution.voice; voiceFills.push(role.id); }
        changes.push({ id: s.id, role: s.role, confirmed: s.confirmed, attributed: !!s.attributed });
        editSegment(s, { role: role.id, confirmed: true });
        s.attributed = true; matched++;
      }
      undoAttribution = { projectId: p.id, chapterId: c.id, changes, createdRoleIds, voiceFills };
      aiRunning = false;
      persist(); closeModal(); render(false);
      toast(`AI 已校对并确认 ${matched} 段${createdRoleIds.length ? `，新建角色 ${createdRoleIds.length} 个（已试配音色，可更换）` : ''}${voiceFills.length ? `，为 ${voiceFills.length} 个未配音色角色补配音色` : ''}${parts.length - matched ? `，${parts.length - matched} 段仍需手动确认` : ''}；可点「撤销 AI 校对」恢复。${result.receiptSaved === false ? '注意：用量回执未能写入本机磁盘。' : ''}`);
    } catch (error) { aiRunning = false; button.disabled = false; button.textContent = '开始 AI 校对'; throw error; }
  },
  'undo-ai-review'() {
    if (!leaveEditor()) return;
    const u = undoAttribution, c = chapter();
    if (!u || u.projectId !== project().id || u.chapterId !== c.id) return;
    for (const ch of u.changes) {
      const s = c.segments.find(x => x.id === ch.id);
      if (!s || ['queued', 'generating', 'unknown'].includes(s.status)) continue;
      s.role = ch.role; s.confirmed = ch.confirmed;
      if (ch.attributed) s.attributed = true; else delete s.attributed;
    }
    if (u.createdRoleIds?.length) {
      const p = project(), used = new Set(p.chapters.flatMap(x => x.segments).map(s => s.role));
      p.roles = p.roles.filter(r => !u.createdRoleIds.includes(r.id) || used.has(r.id));
    }
    for (const roleId of u.voiceFills || []) { const r = project().roles.find(x => x.id === roleId); if (r) r.voice = null; }
    undoAttribution = null; persist(); render(false); toast('已恢复 AI 校对前的角色与确认状态。');
  },
  'clear-selection'() { selected.clear(); render(); },
  'confirm-selected'() {
    if (!leaveEditor()) return;
    const parts = chapter().segments.filter(s => selected.has(s.id));
    const missing = parts.filter(s => !s.role).length;
    if (missing) { toast(`还有 ${missing} 段未指派说话人，可先批量指派。`); return; }
    let n = 0, skipped = 0;
    for (const s of parts) { if (['queued', 'generating', 'unknown'].includes(s.status) || !s.text.trim()) { skipped++; continue; } editSegment(s, { confirmed: true }); n++; }
    selected.clear(); persist(); render(false); toast(`已确认 ${n} 段${skipped ? `，${skipped} 段生成中或为空已跳过` : ''}。`);
  },
  'assign-confirm-selected'() {
    if (!leaveEditor()) return;
    const roleId = document.getElementById('batch-role')?.value;
    if (!roleId) { toast('请先选择要指派的说话人。'); return; }
    let n = 0, skipped = 0;
    for (const s of chapter().segments.filter(s => selected.has(s.id))) { if (['queued', 'generating', 'unknown'].includes(s.status) || !s.text.trim()) { skipped++; continue; } editSegment(s, { role: roleId, confirmed: true }); n++; }
    selected.clear(); persist(); render(false); toast(`已指派并确认 ${n} 段${skipped ? `，${skipped} 段生成中或为空已跳过` : ''}。`);
  },
  'close-inspector'() { document.getElementById('inspector').classList.remove('mobile-open'); },
  generate() {
    if (!leaveEditor()) return;
    const p = project(), c = chapter();
    const pending = c.segments.filter(s => audioState(s, p.roles) !== 'ready' || s.status === 'failed');
    if (!pending.length) {
      if (issuesFor(p, c).length) openModal('export');
      else { playChapter(); toast('本章音频已就绪，正在顺序试听；需要文件可点“导出章节”。'); }
      return;
    }
    openModal('generate', { deliver: true });
  },
  'generate-one'() { if (leaveEditor()) openModal('generate', { ids: [segment().id] }); },
  'generate-selected'() { if (leaveEditor()) openModal('generate', { ids: [...selected] }); },
  'start-job'() { startQueue(modalState.ids, modalState.deliver); },
  'cancel-job': cancelQueue,
  export() { if (leaveEditor()) openModal('export'); },
  async 'finish-export'(button) {
    if (exportRunning) return;
    if (!document.getElementById('reviewed').checked) { modalError('请先确认已检查当前台本与片段状态。'); return; }
    const p = project(), c = chapter();
    if (issuesFor(p, c).length) { renderModal(); return; }
    const format = dialog.querySelector('[name="format"]:checked').value;
    const segments = c.segments.map(s => ({ audioId: s.audio.id, text: s.text, voice: p.roles.find(r => r.id === s.role).voice, confirmed: s.confirmed, pause: s.pause }));
    exportRunning = true; button.disabled = true; button.textContent = '正在合并音频…';
    try {
      const blob = await api('/api/export', { format, segments }, true);
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
      downloadUrl = URL.createObjectURL(blob);
      const filename = `${c.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}.${format}`;
      c.exports ||= []; c.exports.push({ at: Date.now(), format, bytes: blob.size }); persist();
      exportRunning = false;
      openModal('export-done', { format, title: c.title, filename, bytes: blob.size });
      document.getElementById('chapter-download').click();
    } finally { exportRunning = false; button.disabled = false; button.textContent = '导出并下载'; }
  },
  play(b) { if (player.playing && player.id === b.dataset.id) stopPlayer(); else playSegment(b.dataset.id); },
  'play-sequence'() { if (player.playing) stopPlayer(); else playSegment(player.id || chapter().segments[0]?.id, true); },
  'player-next'() { const i = chapter().segments.findIndex(s => s.id === player.id); const s = chapter().segments[i + 1]; if (s) playSegment(s.id); },
  'player-previous'() { const i = chapter().segments.findIndex(s => s.id === player.id); const s = chapter().segments[Math.max(0, i - 1)]; if (s) playSegment(s.id); },
  split() { if (leaveEditor()) openModal('split'); },
  'split-now'() { const at = Number(document.getElementById('split-at').value), s = segment(); splitSegment(chapter(), s.id, at); selected.clear(); selectedId = null; persist(); closeModal(); render(); },
  'merge-next'() { mergeSegments(chapter(), segment().id, document.getElementById('merge-role').value); selected.clear(); selectedId = null; persist(); closeModal(); render(); },
  'previous-version'() { if (leaveEditor()) openModal('previous'); },
  'restore-previous'() { const s = segment(); if (!realAudio(s.previous) || ['queued', 'generating', 'unknown'].includes(s.status) || s.previous.voice !== project().roles.find(r => r.id === s.role)?.voice) return; stopPlayer(true); const old = s.audio; s.text = s.previous.text; s.audio = s.previous; s.previous = old; s.status = 'idle'; delete s.error; persist(); closeModal(); render(); },
  reset() { openModal('reset-confirm'); dialog.innerHTML = `${modalHeading('重置演示数据？', '这会移除本浏览器中原型的书籍与修改，请先确认。')}<div class="modal-body notice">仅影响此原型保存的本地数据，不会操作电脑上的文件。</div><div class="modal-footer"><button class="btn" data-action="close-modal">保留我的修改</button><button class="btn primary" data-action="reset-confirm">确认重置</button></div>`; },
  'reset-confirm'() { if (store.queue) throw new Error('请先等待任务结束或检查未确认结果'); stopPlayer(true); store = makeDemo(); selected.clear(); selectedId = null; activeRole = null; filter = 'all'; view = 'studio'; persist(); closeModal(); render(false); toast('已恢复原创演示样章。'); },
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
};

document.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (button && !button.disabled) {
    const report = error => { if (dialog.open) modalError(error.message); else toast(error.message); };
    try { Promise.resolve(actions[button.dataset.action]?.(button)).catch(report); } catch (error) { report(error); }
    return;
  }
  if (event.target.matches('[data-check]')) return;
  const item = event.target.closest('[data-segment]'); if (item) selectSegment(item.dataset.segment);
});
document.addEventListener('keydown', event => { if (event.key === 'Enter' && event.target.matches('[data-segment]')) selectSegment(event.target.dataset.segment); });
document.addEventListener('input', event => {
  if (event.target.id === 'edit-text') document.getElementById('edit-count').textContent = `${event.target.value.length} 字符`;
  if (event.target.id === 'import-text') document.getElementById('import-count').textContent = `${event.target.value.length.toLocaleString()} / 20,000`;
  if (event.target.id === 'edit-pause') document.getElementById('pause-output').textContent = `${event.target.value} ms`;
  if (event.target.id === 'clone-name') document.getElementById('clone-submit').disabled = !event.target.value.trim();
});
document.addEventListener('change', async event => {
  const el = event.target;
  if (el.id === 'generation-consent') dialog.querySelector('[data-action="start-job"]').disabled = !el.checked || !configuration.configured;
  if (el.id === 'ai-consent') dialog.querySelector('[data-action="start-ai-review"]').disabled = !el.checked || !configuration.configured;
  if (el.id === 'clone-consent') dialog.querySelector('[data-action="clone-record"]').disabled = !el.checked;
  if (el.matches('[data-check]')) { el.checked ? selected.add(el.dataset.check) : selected.delete(el.dataset.check); if (!hasDraft()) render(); }
  if (el.id === 'chapter-select') goStudio(project().id, el.value);
  if (el.id === 'edit-pause') { try { editSegment(segment(), { pause: el.value }); persist(); } catch (error) { toast(error.message); } }
  if (el.id === 'edit-role' && el.value === '__new__') { const s = segment(); el.value = s.role || ''; openModal('role-new', { assignSegmentId: s.id }); }
  if (el.id === 'txt-file' && el.files[0]) {
    const file = el.files[0];
    try {
      if (!file.name.toLowerCase().endsWith('.txt')) throw new Error('请选择 UTF-8 编码的 TXT 文件');
      if (file.size > 120000) throw new Error('文件过大，单章最多 20,000 字符');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (text.length > 20000) throw new Error('单章正文不能超过 20,000 字符');
      document.getElementById('import-text').value = text;
      document.getElementById('import-count').textContent = `${text.length.toLocaleString()} / 20,000`;
      if (!document.getElementById('chapter-name').value) document.getElementById('chapter-name').value = file.name.replace(/\.txt$/i, '');
    } catch (error) { modalError(error instanceof TypeError ? '文件不是有效的 UTF-8 编码，请转换后重新导入。' : error.message); }
  }
});
document.addEventListener('submit', event => {
  event.preventDefault();
  const data = new FormData(event.target);
  try {
    if (event.target.id === 'import-form') {
      if (!data.get('rights')) throw new Error('请先确认文本使用权');
      const c = parseChapter(data.get('title'), data.get('text'));
      if (modalState.type === 'new-project') {
        const title = data.get('book').trim(); if (!title) throw new Error('请输入书籍名称');
        const p = { id: uid(), title, genre: '原创故事', roles: [{ id: 'n', name: '旁白', aliases: '', voice: voices[0].id, color: 'sage' }], chapters: [c] }; store.projects.push(p); store.projectId = p.id;
      } else project().chapters.push(c);
      stopPlayer(true); store.chapterId = c.id; selectedId = null; selected.clear(); filter = 'all'; view = 'studio'; history.replaceState(null, '', location.pathname); persist(); closeModal(); render(); toast('已按段落导入，请手动校对角色；原文未发送到任何外部服务。');
    }
    if (event.target.id === 'role-form') {
      const name = data.get('name').trim(), aliases = data.get('aliases').trim(), voice = data.get('voice');
      if (!name) throw new Error('请输入角色名称');
      const existing = project().roles.find(r => r.id === modalState.roleId);
      const tokens = [name, ...aliases.split(/[,，]/).map(x => x.trim()).filter(Boolean)];
      if (new Set(tokens).size !== tokens.length || project().roles.some(r => r.id !== existing?.id && [r.name, ...(r.aliases || '').split(/[,，]/).map(x => x.trim()).filter(Boolean)].some(v => tokens.includes(v)))) throw new Error('角色名称或别名与已有角色重复，请使用不同的名称');
      if (existing) {
        existing.name = name; existing.aliases = aliases;
        if (existing.voice !== voice) { persist(); openModal('voice', { roleId: existing.id, value: voice }); render(); return; }
      } else {
        const role = { id: uid(), name, aliases, voice, color: ['rose', 'blue', 'amber', 'sage'][project().roles.length % 4] };
        project().roles.push(role);
        const assignId = modalState.assignSegmentId;
        if (assignId) {
          const target = chapter().segments.find(x => x.id === assignId);
          if (target) editSegment(target, modalState.readerAssign ? { role: role.id, confirmed: true } : { role: role.id });
        }
        persist(); closeModal(); render();
        if (assignId && document.getElementById('inspector')?.dataset.segmentId === assignId) document.getElementById('edit-role').value = role.id;
        toast(assignId ? '角色已创建并赋给当前台词，请校对后生成。' : '角色设置已保存。');
        return;
      }
      persist(); closeModal(); render(); toast('角色设置已保存。');
    }
  } catch (error) { modalError(error.message); }
});
dialog.addEventListener('cancel', event => { event.preventDefault(); closeModal(); });
dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeModal(); } });
window.addEventListener('beforeunload', event => { if (hasDraft() || !saveOk) { event.preventDefault(); event.returnValue = ''; } });
render();
await loadConfiguration();
if (store.queue) void runQueue(true);
if (storageNotice) toast(storageNotice);
if (params.get('modal') === 'import') openModal('import');
if (params.get('modal') === 'voices') openModal('voice', { roleId: project().roles[1]?.id || 'n' });
if (params.get('modal') === 'export') openModal('export');
