export function fixtureWav(seconds = 0.2, frequency = 440) {
  const count = Math.round(seconds * 24000), data = Buffer.alloc(44 + count * 2);
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(24000, 24); data.writeUInt32LE(48000, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) data.writeInt16LE(Math.round(2000 * Math.sin(i * 2 * Math.PI * frequency / 24000)), 44 + i * 2);
  return data;
}

export const testEnvironment = { DASHSCOPE_API_KEY: 'local-test-secret' };
export function providerFixture({ delay = 0, seconds = 0.2, url = 'http://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/test.wav', status = 200, chat = {}, clone = {} } = {}) {
  const calls = [];
  const fetchImpl = async (address, options = {}) => {
    calls.push({ address: String(address), options });
    if (String(address).includes('/chat/completions')) {
      if (chat.delay) await new Promise(resolve => setTimeout(resolve, chat.delay));
      const chatStatus = chat.status ?? 200;
      if (chatStatus !== 200) return Response.json({ error: { code: 'InvalidApiKey', message: 'local-test-secret must never appear in responses' } }, { status: chatStatus });
      const content = typeof chat.content === 'function' ? chat.content(JSON.parse(options.body)) : chat.content ?? '{"segments":[]}';
      return Response.json({ id: 'chatcmpl-test', model: 'qwen-flash', choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }], usage: chat.usage ?? { prompt_tokens: 120, completion_tokens: 24, total_tokens: 144 } });
    }
    if (String(address).includes('/customization')) {
      const body = JSON.parse(options.body);
      const action = body.input?.action;
      if (action === 'create_voice' && clone.createStatus && clone.createStatus !== 200) return Response.json({ code: clone.createCode || 'InternalError', message: 'fixture rejection' }, { status: clone.createStatus });
      if (action === 'create_voice') return Response.json({ request_id: 'clone-test', output: { voice_id: `${body.input.target_model}-${body.input.prefix}-fixture01` }, usage: { count: 1 } });
      if (action === 'query_voice') {
        const status = clone.sequence?.length ? clone.sequence.shift() : (clone.status ?? 'OK');
        return Response.json({ request_id: 'clone-test', output: { voice_id: body.input.voice_id, status, target_model: 'qwen-audio-3.1-tts-flash', gmt_create: '2026-12-01 00:00:00', gmt_modified: '2026-12-01 00:00:00' }, usage: { count: 1 } });
      }
      if (action === 'delete_voice') {
        if (clone.deleteStatus && clone.deleteStatus !== 200) return Response.json({ code: 'InternalError', message: 'fixture rejection' }, { status: clone.deleteStatus });
        return Response.json({ request_id: 'clone-test', output: {}, usage: { count: 1 } });
      }
      return Response.json({ request_id: 'clone-test', output: { voice_list: [] }, usage: { count: 1 } });
    }
    if (options.method === 'POST') {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      return Response.json(status === 200 ? { request_id: 'test-request', output: { finish_reason: 'stop', audio: { data: '', url, id: 'audio_test', expires_at: 9999999999 } }, usage: { input_tokens: 8, output_tokens: 80, total_tokens: 88 } } : { code: 'InvalidApiKey', message: 'local-test-secret must never appear in responses' }, { status });
    }
    return new Response(fixtureWav(seconds), { headers: { 'content-type': 'audio/wav' } });
  };
  return { calls, fetchImpl };
}
