export function downmixResample(channels, fromRate, toRate = 24000) {
  const mono = new Float32Array(channels[0].length);
  for (let i = 0; i < mono.length; i++) {
    let sum = 0;
    for (const channel of channels) sum += channel[i];
    mono[i] = sum / channels.length;
  }
  if (fromRate === toRate) return mono;
  const ratio = fromRate / toRate, length = Math.floor(mono.length / ratio), out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const position = i * ratio, left = Math.floor(position), fraction = position - left;
    const a = mono[left] ?? 0, b = mono[left + 1] ?? a;
    out[i] = a + (b - a) * fraction;
  }
  return out;
}
export function encodeWav16Mono(samples, sampleRate = 24000) {
  const bytes = new Uint8Array(44 + samples.length * 2), view = new DataView(bytes.buffer);
  const text = (offset, value) => { for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}
export function wavDataUri(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:audio/wav;base64,' + btoa(binary);
}
export function startRecording({ maxSeconds = 60, onTick = () => {} } = {}) {
  let recorder = null, stream = null, timer = null, startedAt = 0, stopped = false, cancelled = false;
  const chunks = [];
  function stop() { if (!stopped && recorder && recorder.state !== 'inactive') { stopped = true; recorder.stop(); } }
  function cancel() { cancelled = true; stop(); }
  const done = (async () => {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    if (cancelled) { stream.getTracks().forEach(track => track.stop()); throw new Error('录音已取消'); }
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    const finished = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start(250);
    startedAt = Date.now();
    timer = setInterval(() => {
      const seconds = (Date.now() - startedAt) / 1000;
      onTick(seconds);
      if (seconds >= maxSeconds) stop();
    }, 200);
    await finished;
    clearInterval(timer);
    stream.getTracks().forEach(track => track.stop());
    if (cancelled) throw new Error('录音已取消');
    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
    const context = new AudioContext();
    try {
      const decoded = await context.decodeAudioData(await blob.arrayBuffer());
      const channels = [];
      for (let i = 0; i < decoded.numberOfChannels; i++) channels.push(decoded.getChannelData(i));
      const samples = downmixResample(channels, decoded.sampleRate);
      const bytes = encodeWav16Mono(samples);
      return { bytes, seconds: samples.length / 24000, blobUrl: URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })) };
    } finally { await context.close(); }
  })();
  return { stop, cancel, done };
}