import test from 'node:test';
import assert from 'node:assert/strict';
import { audioState, issuesFor, assignVoice, editSegment, finishSegment, parseChapter, splitSegment, mergeSegments, realAudio } from '../web/model.mjs';

function fixture() {
  const p = {
    roles: [{ id: 'n', name: '旁白', voice: 'calm' }, { id: 'a', name: '林晚', voice: 'clear' }],
    chapters: [{ id: 'c1', segments: [
      { id: 's1', original: '雨停了。', text: '雨停了。', role: 'n', confirmed: true, pause: 300, status: 'idle', audio: { text: '雨停了。', voice: 'calm', duration: 3 } },
      { id: 's2', original: '你听见了吗？', text: '你听见了吗？', role: 'a', confirmed: true, pause: 300, status: 'idle', audio: { text: '你听见了吗？', voice: 'clear', duration: 4 } }
    ] }, { id: 'c2', segments: [{ id: 's3', original: '走吧。', text: '走吧。', role: 'a', confirmed: true, pause: 300, status: 'idle', audio: { text: '走吧。', voice: 'clear', duration: 2 } }] }]
  };
  for (const c of p.chapters) for (const s of c.segments) Object.assign(s.audio, { id: '12345678-1234-4234-8234-123456789012', url: '/api/audio/12345678-1234-4234-8234-123456789012.wav', model: 'qwen-audio-3.1-tts-flash', provider: 'dashscope' });
  return p;
}

test('a matching text and voice snapshot is ready', () => {
  const p = fixture();
  assert.equal(audioState(p.chapters[0].segments[0], p.roles), 'ready');
});
test('editing one line invalidates only that line', () => {
  const p = fixture();
  editSegment(p.chapters[0].segments[0], { text: '雨已经停了。' });
  assert.equal(audioState(p.chapters[0].segments[0], p.roles), 'stale');
  assert.equal(audioState(p.chapters[0].segments[1], p.roles), 'ready');
});
test('pause changes do not invalidate voice synthesis', () => {
  const p = fixture();
  editSegment(p.chapters[0].segments[0], { pause: 800 });
  assert.equal(p.chapters[0].segments[0].pause, 800);
  assert.equal(audioState(p.chapters[0].segments[0], p.roles), 'ready');
});
test('changing a role voice affects that role across chapters', () => {
  const p = fixture();
  assignVoice(p, 'a', 'warm');
  assert.equal(audioState(p.chapters[0].segments[1], p.roles), 'stale');
  assert.equal(audioState(p.chapters[1].segments[0], p.roles), 'stale');
  assert.equal(audioState(p.chapters[0].segments[0], p.roles), 'ready');
});
test('unknown speakers block export even when an audio snapshot exists', () => {
  const p = fixture();
  p.chapters[0].segments[1].role = null;
  assert(issuesFor(p, p.chapters[0]).some(i => i.kind === 'role'));
});
test('unconfirmed scripts block generation independently of audio', () => {
  const p = fixture();
  p.chapters[0].segments[1].confirmed = false;
  assert(issuesFor(p, p.chapters[0], false).some(i => i.kind === 'review'));
});
test('failed audio can be regenerated after script review', () => {
  const p = fixture();
  p.chapters[0].segments[1].status = 'failed';
  assert.equal(issuesFor(p, p.chapters[0], false).length, 0);
  assert(issuesFor(p, p.chapters[0]).some(i => i.kind === 'failed'));
});
test('successful generation keeps the previous version and creates a matching snapshot', () => {
  const p = fixture();
  const s = p.chapters[0].segments[1];
  editSegment(s, { text: '你也听见了吗？' });
  finishSegment(s, p.roles, { ...s.audio, text: s.text });
  assert(s.previous, 'the previous audio version must be retained');
  assert.equal(s.previous.text, '你听见了吗？');
  assert.equal(audioState(s, p.roles), 'ready');
});
test('legacy simulated snapshots cannot be played or exported', () => {
  const p = fixture(), s = p.chapters[0].segments[0];
  s.audio = { text: s.text, voice: p.roles[0].voice, duration: 3 };
  assert.notEqual(audioState(s, p.roles), 'ready');
  assert(issuesFor(p, p.chapters[0]).some(i => i.kind === 'audio'));
});
test('generation cannot manufacture success without a backend audio result', () => {
  const p = fixture(), s = p.chapters[0].segments[0];
  assert.throws(() => finishSegment(s, p.roles), /音频/);
});
test('long segments must be split before paid generation', () => {
  const p = fixture(), s = p.chapters[0].segments[0];
  s.text = '字'.repeat(501);
  assert(issuesFor(p, p.chapters[0], false).some(i => i.kind === 'length'));
  s.text = '字'.repeat(500);
  assert(!issuesFor(p, p.chapters[0], false).some(i => i.kind === 'length'));
});
test('unknown paid results cannot be edited or split before reconciliation', () => {
  const p = fixture(), s = p.chapters[0].segments[0]; s.status = 'unknown';
  assert.throws(() => editSegment(s, { text: '变化' }));
  assert.throws(() => assignVoice(p, 'n', 'different'));
  assert.throws(() => splitSegment(p.chapters[0], s.id, 1));
});
test('empty text import is rejected', () => {
  assert.throws(() => parseChapter('第一章', ' \n '), /正文/);
});
test('the character limit rejects 20001 and accepts 20000', () => {
  assert.throws(() => parseChapter('第一章', '字'.repeat(20001)), /20,000/);
  assert.equal(parseChapter('第一章', '字'.repeat(20000)).segments.map(s => s.original).join(''), '字'.repeat(20000));
});
test('import keeps original text and leaves dialogue speakers unassigned', () => {
  const c = parseChapter('第一章', '门开了。\n“是谁？”\n没人回答。');
  assert.equal(c.segments.map(s => s.original).join(''), '门开了。\n“是谁？”\n没人回答。');
  assert.equal(c.segments[1].role, null);
});
test('blank lines are preserved without creating unrenderable empty speech segments', () => {
  const raw = '\n\n门开了。\n\n\n“是谁？”\n\n';
  const c = parseChapter('第一章', raw);
  assert(c.segments.every(s => s.text.trim().length > 0));
  assert.equal(c.segments.map(s => s.original).join(''), raw);
});

test('split preserves all original text and clears audio on both pieces', () => {
  const p = fixture();
  splitSegment(p.chapters[0], 's2', 2);
  assert.equal(p.chapters[0].segments.length, 3);
  assert.equal(p.chapters[0].segments.slice(1).map(s => s.original).join(''), '你听见了吗？');
  assert(p.chapters[0].segments.slice(1).every(s => !s.audio));
});
test('merge preserves order and requires a single selected role', () => {
  const p = fixture();
  assert.throws(() => mergeSegments(p.chapters[0], 's1'), /角色/);
  mergeSegments(p.chapters[0], 's1', 'n');
  assert.equal(p.chapters[0].segments.length, 1);
  assert.equal(p.chapters[0].segments[0].original, '雨停了。你听见了吗？');
  assert.equal(p.chapters[0].segments[0].audio, null);
});

test('realAudio accepts user-configured TTS model ids but still rejects invalid audio', () => {
  const id = '12345678-1234-4234-8234-123456789012';
  const base = { id, url: `/api/audio/${id}.wav`, provider: 'dashscope', duration: 3, text: '雨停了。', voice: 'calm' };
  assert.equal(realAudio({ ...base, model: 'my-tts-v2' }), true);
  assert.equal(realAudio({ ...base, model: 'qwen-audio-3.1-tts-flash' }), true);
  assert.equal(realAudio({ ...base, model: '' }), false);
  assert.equal(realAudio({ ...base, model: 'bad model!' }), false);
  assert.equal(realAudio({ ...base, model: 'x'.repeat(65) }), false);
  assert.equal(realAudio({ ...base, model: 'my-tts-v2', url: 'https://elsewhere/x.wav' }), false);
});
