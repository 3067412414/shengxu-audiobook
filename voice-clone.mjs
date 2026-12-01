export const MAX_SAMPLE_BYTES = 10 * 1024 * 1024;
export function customizationEndpoint(ttsEndpoint) {
  if (typeof ttsEndpoint !== 'string' || !ttsEndpoint.endsWith('/SpeechSynthesizer')) return null;
  const base = ttsEndpoint.slice(0, -'/SpeechSynthesizer'.length);
  try {
    const address = new URL(`${base}/customization`);
    if (address.protocol !== 'https:' || address.username || address.password) return null;
    return address.href;
  } catch { return null; }
}
export function makePrefix(random = Math.random) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = 'sx';
  for (let i = 0; i < 6; i++) out += alphabet[Math.floor(random() * alphabet.length)];
  return out;
}
export function decodeSampleUri(audio) {
  const prefix = 'data:audio/wav;base64,';
  if (typeof audio !== 'string' || !audio.startsWith(prefix)) return null;
  return Buffer.from(audio.slice(prefix.length), 'base64');
}
export function parseSampleWav(buffer) {
  if (buffer.length < 44 || buffer.length > MAX_SAMPLE_BYTES) throw new Error('样本需为不超过 10MB 的 WAV 音频');
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') throw new Error('样本不是有效的 WAV 音频');
  let format = null, dataBytes = 0;
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const name = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > buffer.length) throw new Error('样本 WAV 数据不完整');
    if (name === 'fmt ') format = buffer.subarray(start, start + size);
    if (name === 'data') dataBytes = size;
    offset = start + size + (size % 2);
  }
  if (!format || format.length < 16 || !dataBytes) throw new Error('样本 WAV 缺少音频数据');
  const channels = format.readUInt16LE(2), rate = format.readUInt32LE(4), bits = format.readUInt16LE(14);
  if (format.readUInt16LE(0) !== 1 || bits !== 16 || ![1, 2].includes(channels)) throw new Error('样本需为 16-bit PCM 单声道或双声道 WAV');
  if (rate < 16000) throw new Error('样本采样率需不低于 16kHz');
  const seconds = dataBytes / (rate * channels * 2);
  if (seconds < 10 || seconds > 60) throw new Error('样本时长需在 10–60 秒之间');
  return { seconds, rate, channels };
}