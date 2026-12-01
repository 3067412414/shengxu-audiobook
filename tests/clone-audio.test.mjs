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