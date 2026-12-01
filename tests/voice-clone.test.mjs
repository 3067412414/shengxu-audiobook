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