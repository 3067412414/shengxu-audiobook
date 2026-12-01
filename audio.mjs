import { Mp3Encoder } from '@breezystack/lamejs';
import { setImmediate } from 'node:timers/promises';

export function parseWav(buffer) {
  // 流式合成返回的 WAV 用近 INT32_MAX 的占位长度，须按实际字节数解析
  const placeholder = 0x7fff0000;
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') throw new Error('无效或不完整的 WAV 音频');
  const riffSize = buffer.readUInt32LE(4);
  if (riffSize < placeholder && riffSize + 8 > buffer.length) throw new Error('无效或不完整的 WAV 音频');
  let format, pcm;
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const name = buffer.toString('ascii', offset, offset + 4);
    let size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (size >= placeholder) size = buffer.length - start;
    if (start + size > buffer.length) throw new Error('WAV 数据不完整');
    if (name === 'fmt ' && size >= 16) format = buffer.subarray(start, start + size);
    if (name === 'data') pcm = buffer.subarray(start, start + size);
    offset = start + size + (size % 2);
  }
  if (!format || !pcm?.length) throw new Error('WAV 缺少音频数据');
  if (format.readUInt16LE(0) !== 1 || format.readUInt16LE(2) !== 1 || format.readUInt16LE(14) !== 16) throw new Error('需要单声道 16-bit PCM 音频');
  if (format.readUInt32LE(4) !== 24000 || format.readUInt32LE(8) !== 48000 || format.readUInt16LE(12) !== 2 || pcm.length % 2) throw new Error('需要有效的 24 kHz PCM 音频');
  return { pcm, duration: pcm.length / 48000 };
}
export function makeWav(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24); header.writeUInt32LE(48000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
export async function encodeMp3(pcm) {
  const encoder = new Mp3Encoder(1, 24000, 96), buffers = [];
  for (let offset = 0; offset < pcm.length; offset += 2304) {
    const count = Math.min(1152, (pcm.length - offset) / 2), samples = new Int16Array(count);
    for (let i = 0; i < count; i++) samples[i] = pcm.readInt16LE(offset + i * 2);
    buffers.push(Buffer.from(encoder.encodeBuffer(samples)));
    if (offset % (2304 * 20) === 0) await setImmediate();
  }
  buffers.push(Buffer.from(encoder.flush()));
  return Buffer.concat(buffers);
}
