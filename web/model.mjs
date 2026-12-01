import { MAX_SEGMENT_CHARACTERS } from './voices.mjs';
export const uid = () => crypto.randomUUID();
export const realAudio = audio => audio?.provider === 'dashscope' && typeof audio.model === 'string' && /^[A-Za-z0-9._:\-]{1,64}$/.test(audio.model) && /^[a-f0-9-]{36}$/.test(audio.id) && audio.url === `/api/audio/${audio.id}.wav` && Number.isFinite(audio.duration) && audio.duration > 0;

export function audioState(segment, roles) {
  if (!realAudio(segment.audio)) return 'missing';
  const role = roles.find(r => r.id === segment.role);
  return role?.voice && segment.audio.text === segment.text && segment.audio.voice === role.voice ? 'ready' : 'stale';
}

export function issuesFor(project, chapter, includeAudio = true) {
  const issues = [];
  for (const [index, s] of chapter.segments.entries()) {
    const add = (kind, message) => issues.push({ segmentId: s.id, index, kind, message });
    const role = project.roles.find(r => r.id === s.role);
    if (!role) add('role', '说话人待确认');
    else if (!role.voice) add('voice', '尚未分配音色');
    if (!s.confirmed) add('review', '台本尚未校对');
    if (!s.text.trim()) add('text', '朗读文本不能为空');
    if (s.text.length > MAX_SEGMENT_CHARACTERS) add('length', `本应用单段上限 ${MAX_SEGMENT_CHARACTERS} 字符，请先拆分`);
    if (['queued', 'generating', 'unknown'].includes(s.status)) add('busy', s.status === 'unknown' ? '生成结果待核对' : '生成任务尚未结束');
    if (includeAudio) {
      if (s.status === 'failed') add('failed', '本段生成失败，请重试');
      else if (audioState(s, project.roles) !== 'ready') add('audio', s.audio ? '音频已过期，需重新生成' : '尚未生成音频');
    }
  }
  if (!chapter.segments.length) issues.push({ kind: 'empty', message: '章节中还没有台本' });
  return issues;
}

export function assignVoice(project, roleId, voiceId) {
  const role = project.roles.find(r => r.id === roleId);
  if (!role) throw new Error('角色不存在');
  if (project.chapters.some(c => c.segments.some(s => s.role === roleId && ['queued', 'generating', 'unknown'].includes(s.status)))) throw new Error('请先等待或取消该角色的生成任务');
  role.voice = voiceId;
}

export function editSegment(segment, changes) {
  if (['queued', 'generating', 'unknown'].includes(segment.status)) throw new Error('请先等待或取消本段生成');
  if ('text' in changes) {
    if (!changes.text.trim()) throw new Error('朗读文本不能为空');
    segment.text = changes.text;
  }
  if ('role' in changes && changes.role !== segment.role) { segment.role = changes.role; segment.confirmed = false; }
  if ('pause' in changes) segment.pause = Math.max(0, Math.min(3000, Number(changes.pause) || 0));
  if ('confirmed' in changes) segment.confirmed = changes.confirmed;
}

export function finishSegment(segment, roles, audio) {
  const role = roles.find(r => r.id === segment.role);
  if (!role?.voice || !segment.confirmed || !segment.text.trim()) throw new Error('请先确认角色、音色和台本');
  if (!realAudio(audio) || audio.text !== segment.text || audio.voice !== role.voice) throw new Error('未收到与台本匹配的真实音频');
  segment.previous = realAudio(segment.audio) ? { ...segment.audio } : null;
  segment.audio = audio;
  segment.status = 'idle';
  delete segment.error;
}

export function parseChapter(title, raw) {
  if (!title.trim()) throw new Error('请输入章节名称');
  if (!raw.trim()) throw new Error('请粘贴章节正文');
  if (raw.length > 20000) throw new Error('单章正文不能超过 20,000 字符');
  const pieces = [];
  let prefix = '';
  for (const part of raw.match(/[^\n]+(?:\n|$)|\n/g) || []) {
    if (part.trim()) { pieces.push(prefix + part); prefix = ''; }
    else if (pieces.length) pieces[pieces.length - 1] += part;
    else prefix += part;
  }
  return { id: uid(), title: title.trim(), exports: [], segments: pieces.map(text => ({
    id: uid(), original: text, text, role: /[“”「」「『"]/.test(text) ? null : 'n', confirmed: false, pause: 300, status: 'idle', audio: null, previous: null
  })) };
}

export function splitSegment(chapter, segmentId, at) {
  const index = chapter.segments.findIndex(s => s.id === segmentId);
  const s = chapter.segments[index];
  if (!s || at <= 0 || at >= s.original.length) throw new Error('请在文本中间选择拆分位置');
  if (s.original !== s.text) throw new Error('请先恢复原文再拆分，以保留准确的原文对应关系');
  if (['queued', 'generating', 'unknown'].includes(s.status)) throw new Error('请先等待生成任务结束');
  const parts = [s.original.slice(0, at), s.original.slice(at)].map(text => ({ ...s, id: uid(), original: text, text, audio: null, previous: null, confirmed: false, status: 'idle' }));
  chapter.segments.splice(index, 1, ...parts);
}

export function mergeSegments(chapter, segmentId, role) {
  const index = chapter.segments.findIndex(s => s.id === segmentId);
  const a = chapter.segments[index], b = chapter.segments[index + 1];
  if (!a || !b) throw new Error('没有可合并的下一段');
  if (!role) throw new Error('请确认合并后的角色');
  if ([a, b].some(s => ['queued', 'generating', 'unknown'].includes(s.status))) throw new Error('请先等待生成任务结束');
  chapter.segments.splice(index, 2, { ...a, id: uid(), original: a.original + b.original, text: a.text + b.text, role, confirmed: false, audio: null, previous: null, status: 'idle', pause: b.pause });
}
