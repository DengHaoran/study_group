import { describe, expect, it } from "vitest";
import { CHAT_EMOJIS, CHAT_MAX_GRAPHEMES, chatGraphemeCount, hasOnlyAllowedChatEmoji, truncateChatText } from "./chat";

describe("实时聊天", () => {
  it("只提供指定的六个快捷表情", () => {
    expect(CHAT_EMOJIS.map((emoji) => emoji.label)).toEqual(["哭", "笑", "生气", "大拇指", "牛", "爱心"]);
  });

  it("把组合爱心视为一个可见字符", () => {
    expect(chatGraphemeCount("❤️")).toBe(1);
  });

  it("把消息截断到二十个可见字符", () => {
    const text = "一".repeat(CHAT_MAX_GRAPHEMES) + "多余";
    expect(truncateChatText(text)).toBe("一".repeat(CHAT_MAX_GRAPHEMES));
  });

  it("移除六种快捷表情以外的其他 Emoji", () => {
    expect(hasOnlyAllowedChatEmoji("好牛🐮❤️")).toBe(true);
    expect(hasOnlyAllowedChatEmoji("不能发🚀")).toBe(false);
    expect(truncateChatText("文字🚀👍")).toBe("文字👍");
  });
});
