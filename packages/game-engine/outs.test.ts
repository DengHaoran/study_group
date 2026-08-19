import { describe, expect, it } from "vitest";
import { analyzeOuts } from "./outs";

describe("本地 Outs 精确计算", () => {
  it("四张同花时识别 9 张同花 Outs", () => {
    const analysis = analyzeOuts({ holeCards: ["As", "Ks"], board: ["Qs", "7s", "2d"] });
    expect(analysis.categories.find((category) => category.label === "同花")?.cards).toHaveLength(9);
    expect(analysis.unknownCardCount).toBe(47);
    expect(analysis.exactRunoutCount).toBe(1081);
  });

  it("识别两头顺的 8 张顺子 Outs", () => {
    const analysis = analyzeOuts({ holeCards: ["9c", "8d"], board: ["7s", "6h", "2c"] });
    expect(analysis.categories.find((category) => category.label === "顺子")?.cards).toHaveLength(8);
  });

  it("识别卡顺的 4 张顺子 Outs", () => {
    const analysis = analyzeOuts({ holeCards: ["9c", "8d"], board: ["6s", "5h", "2c"] });
    expect(analysis.categories.find((category) => category.label === "顺子")?.cards).toHaveLength(4);
  });

  it("同一张重叠 Out 在总数中只计算一次", () => {
    const analysis = analyzeOuts({ holeCards: ["As", "Ks"], board: ["Qs", "Js", "2d"] });
    expect(analysis.outs.filter((card) => card === "Ts")).toHaveLength(1);
    expect(analysis.overlapCards).toContain("Ts");
    expect(analysis.categories.find((category) => category.label === "同花")?.cards).toContain("Ts");
    expect(analysis.categories.find((category) => category.label === "顺子")?.cards).toContain("Ts");
  });

  it("不把只提升公共牌、底牌没有参与的牌算作个人 Out", () => {
    const analysis = analyzeOuts({ holeCards: ["Ac", "Kd"], board: ["Qc", "Qd", "7s", "2h"] });
    expect(analysis.outs).not.toContain("Qh");
    expect(analysis.outs).not.toContain("Qs");
  });

  it("翻牌圈概率由实际 Outs 和全部 1081 种后续组合精确得出", () => {
    const analysis = analyzeOuts({ holeCards: ["As", "Ks"], board: ["Qs", "7s", "2d"] });
    expect(analysis.nextCardProbability).toBeCloseTo(analysis.outs.length / 47, 12);
    expect(analysis.byRiverProbability).not.toBeNull();
    expect((analysis.byRiverProbability ?? 0) * 1081).toBeCloseTo(Math.round((analysis.byRiverProbability ?? 0) * 1081), 10);
  });

  it("转牌圈只枚举 46 张河牌", () => {
    const analysis = analyzeOuts({ holeCards: ["As", "Ks"], board: ["Qs", "7s", "2d", "3c"] });
    expect(analysis.unknownCardCount).toBe(46);
    expect(analysis.exactRunoutCount).toBe(46);
    expect(analysis.byRiverProbability).toBe(analysis.nextCardProbability);
  });

  it("翻牌前不定义 Outs，河牌后不再显示未来概率", () => {
    expect(analyzeOuts({ holeCards: ["As", "Ks"], board: [] })).toMatchObject({ stage: "preflop", nextCardProbability: null });
    expect(analyzeOuts({ holeCards: ["As", "Ks"], board: ["Qs", "7s", "2d", "3c", "4h"] })).toMatchObject({ stage: "river", nextCardProbability: null });
  });

  it("忽略任何不属于可见输入结构的隐藏信息", () => {
    const visible = { holeCards: ["As", "Ks"] as ["As", "Ks"], board: ["Qs", "7s", "2d"] as const };
    const first = analyzeOuts({ ...visible, board: [...visible.board] });
    const second = analyzeOuts({ ...visible, board: [...visible.board], opponentCards: ["Ah", "Ad"], deckOrder: ["2s"] } as never);
    expect(second).toEqual(first);
  });
});
