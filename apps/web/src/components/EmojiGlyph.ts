const glyphs: Readonly<Record<string, string>> = Object.freeze({
  thumbs_up: "👍",
  "+1": "👍",
  thumbs_down: "👎",
  "-1": "👎",
  eyes: "👀",
  rocket: "🚀",
  heart: "❤️",
  check: "✅",
  white_check_mark: "✅",
  heavy_check_mark: "✅",
  party: "🎉",
  tada: "🎉",
  fire: "🔥",
  laugh: "😂",
  smile: "🙂",
  thinking: "🤔",
  x: "❌",
});

export function emojiGlyph(shortcode: string): string {
  return Object.hasOwn(glyphs, shortcode) ? (glyphs[shortcode] ?? shortcode) : shortcode;
}
