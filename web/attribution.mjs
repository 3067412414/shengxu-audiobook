export function mapAttributions(parsed, input, voiceIds) {
  const byId = new Map();
  for (const item of parsed.segments) if (item && item.id != null && typeof item.speaker === 'string') byId.set(String(item.id), item);
  const uncast = Array.isArray(input.uncast) ? input.uncast : [];
  return input.segments.map((s, i) => {
    const item = byId.get(String(i + 1));
    const name = item && typeof item.speaker === 'string' ? item.speaker.trim() : '';
    const role = name && name.length <= 30 && name !== 'unknown' ? name : null;
    const needsVoice = role && (!input.roles.includes(role) || uncast.includes(role));
    const voice = needsVoice && typeof item.voice === 'string' && voiceIds.has(item.voice) ? item.voice : null;
    return { id: s.id, role, voice };
  });
}