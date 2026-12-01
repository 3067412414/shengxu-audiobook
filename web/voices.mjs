export const MODEL = 'qwen-audio-3.1-tts-flash';
export const MAX_SEGMENT_CHARACTERS = 500;
export const voices = [
  { id: 'longshu_v3.1', name: '龙书', tone: '沉稳男声', desc: '沉稳 · 磁性', color: 'sage' },
  { id: 'anxiaolan_v3.1', name: '安小岚', tone: '清甜女声', desc: '清甜 · 纯净', color: 'rose' },
  { id: 'longjin_v3.1', name: '龙津', tone: '温润男声', desc: '优雅 · 温润', color: 'blue' },
  { id: 'xieshurou_v3.1', name: '谢舒柔', tone: '知性女声', desc: '柔和 · 自然 · 知性', color: 'amber' },
  { id: 'xiaxiaochen_v3.1', name: '夏小晨', tone: '明亮女声', desc: '元气 · 明亮', color: 'rose' },
  { id: 'longxiaocheng_v3.1', name: '龙小诚', tone: '低沉男声', desc: '磁性 · 低音', color: 'sage' },
  { id: 'longanhuan_v3.1', name: '龙安欢', tone: '女声', desc: '多语种 · 方言', color: 'amber', international: true },
  { id: 'longanlingxin_v3.1', name: '龙安灵心', tone: '女声', desc: '多语种 · 方言', color: 'rose', international: true },
  { id: 'longanfengyue_v3.1', name: '龙安风悦', tone: '女声', desc: '多语种 · 方言', color: 'sage', international: true },
  { id: 'xunanchuan_v3.1', name: '许南川', tone: '男声', desc: '多语种 · 方言', color: 'blue', international: true }
];
export const legacyVoices = { calm: 'longshu_v3.1', clear: 'anxiaolan_v3.1', warm: 'longjin_v3.1', mature: 'xieshurou_v3.1', bright: 'xiaxiaochen_v3.1', deep: 'longxiaocheng_v3.1' };
export const TTS_ENDPOINT = 'https://maas.qianwenaiapi.com/api/v1/services/audio/tts/SpeechSynthesizer';
export const CHAT_ENDPOINT = 'https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions';
export const CHAT_MODEL = 'qwen-flash';
export const CHAT_MODELS = ['qwen-flash', 'qwen-plus', 'qwen-max', 'qwen-turbo'];
export const TTS_MODELS = ['qwen-audio-3.1-tts-flash'];
export const CLONE_TARGET_MODELS = ['qwen-audio-3.1-tts-plus', 'qwen-audio-3.1-tts-flash', 'qwen-audio-3.0-tts-plus', 'qwen-audio-3.0-tts-flash'];
