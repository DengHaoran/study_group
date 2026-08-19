export const CHAT_MAX_GRAPHEMES = 20;
export const CHAT_EMOJIS = [
  { label: "哭", value: "😭" },
  { label: "笑", value: "😂" },
  { label: "生气", value: "😡" },
  { label: "大拇指", value: "👍" },
  { label: "牛", value: "🐮" },
  { label: "爱心", value: "❤️" },
] as const;

export function chatGraphemes(value: string): string[] {
  if (typeof Intl.Segmenter === "function") {
    return [...new Intl.Segmenter("zh-CN", { granularity: "grapheme" }).segment(value)]
      .map((part) => part.segment);
  }
  return Array.from(value);
}

export function chatGraphemeCount(value: string): number {
  return chatGraphemes(value).length;
}

export function hasOnlyAllowedChatEmoji(value: string): boolean {
  const allowed = new Set<string>(CHAT_EMOJIS.map((emoji) => emoji.value));
  return chatGraphemes(value).every((grapheme) => !/\p{Extended_Pictographic}/u.test(grapheme) || allowed.has(grapheme));
}

export function truncateChatText(value: string): string {
  const allowed = new Set<string>(CHAT_EMOJIS.map((emoji) => emoji.value));
  return chatGraphemes(value)
    .filter((grapheme) => !/\p{Extended_Pictographic}/u.test(grapheme) || allowed.has(grapheme))
    .slice(0, CHAT_MAX_GRAPHEMES)
    .join("");
}
