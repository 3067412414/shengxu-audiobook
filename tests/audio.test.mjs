import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureWav } from './audio-fixture.mjs';
const audio = await import('../audio.mjs').catch(error => { if (error.code === 'ERR_MODULE_NOT_FOUND') return {}; throw error; });
test('WAV parser validates PCM format and chunk boundaries', () => {
  assert.equal(typeof audio.parseWav, 'function', 'WAV parsing must precede storage and export');
  assert.equal(audio.parseWav(fixtureWav()).duration, 0.2);
  assert.throws(() => audio.parseWav(Buffer.from('not an audio file')), /WAV/);
  assert.throws(() => audio.parseWav(fixtureWav().subarray(0, 48)), /WAV/);
  const compressed = fixtureWav(); compressed.writeUInt16LE(3, 20);
  assert.throws(() => audio.parseWav(compressed), /PCM/);
  const otherRate = fixtureWav(); otherRate.writeUInt32LE(16000, 24);
  assert.throws(() => audio.parseWav(otherRate), /24/);
});
test('streaming WAV with placeholder chunk sizes parses using actual bytes', () => {
  const streamed = fixtureWav();
  streamed.writeUInt32LE(0x7fffffbf, 4);
  streamed.writeUInt32LE(0x7fffff9b, 40);
  const { pcm, duration } = audio.parseWav(streamed);
  assert.equal(duration, 0.2);
  assert.equal(pcm.length, 9600);
  const truncated = fixtureWav();
  truncated.writeUInt32LE(truncated.readUInt32LE(40) + 100, 40);
  assert.throws(() => audio.parseWav(truncated), /WAV/);
});
