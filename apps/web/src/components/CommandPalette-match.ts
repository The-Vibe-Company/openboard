function score(path: string, query: string) {
  const text = path.toLowerCase();
  const substring = text.indexOf(query);
  if (substring !== -1) return text === query ? 0 : 1 + substring / (text.length + 1);
  let index = 0;
  let penalty = 0;
  for (const char of query) {
    const match = text.indexOf(char, index);
    if (match === -1) return Infinity;
    const boundary = match === 0 || "/-_".includes(text.charAt(match - 1));
    penalty += (boundary || match === index ? 0 : 1) + (match - index) / (text.length + 1);
    index = match + 1;
  }
  return 2 + penalty;
}

export function fuzzyChannels<T extends { path: string }>(channels: readonly T[], query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return channels.slice(0, 12);
  return channels
    .map((channel) => ({ channel, score: score(channel.path, needle) }))
    .filter((match) => Number.isFinite(match.score))
    .sort((a, b) => a.score - b.score)
    .slice(0, 12)
    .map(({ channel }) => channel);
}
