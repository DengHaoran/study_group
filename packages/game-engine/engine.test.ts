import { describe, expect, it } from "vitest";
import { ACTION_TIMEOUT_MS, DEFAULT_ROOM_SETTINGS, GameError, act, actOnTimeout, addPlayer, borrowChips, createRoomState, disconnectPlayer, endRoom, evaluateBest, leaveTable, normalizeRoomState, reclaimPlayerByName, revealLastHandCards, returnToTable, setPlayerSittingOut, startHand, startNewTable, toPlayerView, updateRoomSettings, type RoomState } from "./index";

function roomWithPlayers(count = 2) {
  let state = createRoomState({ id: "room-1", code: "ABC123", ownerId: "p1", ownerName: "房主" });
  for (let index = 2; index <= count; index += 1) {
    state = addPlayer(state, { id: `p${index}`, name: `玩家${index}` }).state;
  }
  return state;
}

describe("牌型", () => {
  it("识别 A2345 为五高顺", () => {
    const hand = evaluateBest(["As", "2d", "3c", "4h", "5s", "Kd", "Qc"]);
    expect(hand.label).toBe("顺子");
    expect(hand.score).toEqual([4, 5]);
  });

  it("识别皇家同花顺", () => {
    expect(evaluateBest(["As", "Ks", "Qs", "Js", "Ts", "2d", "3c"]).label).toBe("皇家同花顺");
  });
});

describe("借一手", () => {
  it("首次坐下自动获得并借入 200", () => {
    const state = roomWithPlayers(2);
    expect(state.players[1]).toMatchObject({ stack: 200, borrowed: 200, borrowCount: 1 });
  });

  it("未参与手牌时立即到账", () => {
    const result = borrowChips(roomWithPlayers(2), "p2", "cmd-1");
    expect(result.state.players[1]).toMatchObject({ stack: 400, borrowed: 400, borrowCount: 2, pendingBorrow: 0 });
  });

  it("参与手牌时排队到本手结束", () => {
    const started = startHand(roomWithPlayers(2), "p1").state;
    const result = borrowChips(started, "p2", "cmd-2");
    expect(result.state.players[1]).toMatchObject({ borrowed: 200, borrowCount: 1, pendingBorrow: 200 });
  });

  it("排队借码在本手结束后自动到账", () => {
    let state = startHand(roomWithPlayers(2), "p1").state;
    state = borrowChips(state, "p1", "cmd-pending").state;
    state = act(state, "p1", { type: "fold" }).state;
    expect(state.hand).toBeNull();
    expect(state.players[0]).toMatchObject({ stack: 399, borrowed: 400, borrowCount: 2, pendingBorrow: 0 });
  });

  it("开新桌重置为每人借入 200", () => {
    const borrowed = borrowChips(roomWithPlayers(3), "p2", "cmd-3").state;
    const next = startNewTable(borrowed, "p1").state;
    expect(next.players.every((player) => player.stack === 200 && player.borrowed === 200 && player.borrowCount === 1)).toBe(true);
  });

  it("房主可以在两手之间设置借入上限，初始一手计入次数", () => {
    let state = updateRoomSettings(roomWithPlayers(2), "p1", { ...DEFAULT_ROOM_SETTINGS, maxBorrowHands: 2 }).state;
    state = borrowChips(state, "p2", "limit-second").state;
    expect(() => borrowChips(state, "p2", "limit-third")).toThrowError(/达到本桌借入上限/);
  });

  it("待到账借码也占用借入上限", () => {
    let state = updateRoomSettings(roomWithPlayers(2), "p1", { ...DEFAULT_ROOM_SETTINGS, maxBorrowHands: 2 }).state;
    state = startHand(state, "p1").state;
    state = borrowChips(state, "p2", "pending-limit").state;
    expect(() => borrowChips(state, "p2", "pending-over-limit")).toThrowError(/达到本桌借入上限/);
  });
});

describe("牌局", () => {
  it("旧房间状态自动补齐默认设置", () => {
    const oldState = structuredClone(roomWithPlayers(2)) as Partial<RoomState>;
    delete oldState.settings;
    delete (oldState.players?.[0] as Partial<RoomState["players"][number]>).manualSittingOut;
    expect(normalizeRoomState(oldState as RoomState).settings).toEqual(DEFAULT_ROOM_SETTINGS);
    expect(oldState.players?.[0].manualSittingOut).toBe(false);
  });

  it("只有房主能修改设置", () => {
    expect(() => updateRoomSettings(roomWithPlayers(2), "p2", DEFAULT_ROOM_SETTINGS)).toThrowError(/只有房主/);
  });

  it("手牌中可以立即切换 Outs，但不能修改借入上限", () => {
    const state = startHand(roomWithPlayers(2), "p1").state;
    expect(updateRoomSettings(state, "p1", { ...DEFAULT_ROOM_SETTINGS, outsEnabled: false }).state.settings.outsEnabled).toBe(false);
    expect(() => updateRoomSettings(state, "p1", { ...DEFAULT_ROOM_SETTINGS, maxBorrowHands: 5 })).toThrowError(/两手之间/);
  });

  it("修改思考时间不重置当前倒计时，并从下一次行动开始生效", () => {
    let state = startHand(roomWithPlayers(3), "p1").state;
    const originalDeadline = state.hand?.actionDeadlineAt;
    state = updateRoomSettings(state, "p1", { ...DEFAULT_ROOM_SETTINGS, actionTimeoutSeconds: 60 }).state;
    expect(state.hand?.actionDeadlineAt).toBe(originalDeadline);
    const actingPlayer = state.players.find((player) => player.seat === state.hand?.actionSeat)!;
    const before = Date.now();
    state = act(state, actingPlayer.id, { type: "fold" }).state;
    expect(Date.parse(state.hand?.actionDeadlineAt ?? "")).toBeGreaterThanOrEqual(before + 60_000);
  });

  it("借入上限不能低于当前任何玩家已经借入的次数", () => {
    const state = borrowChips(roomWithPlayers(2), "p2", "borrow-before-lower-limit").state;
    expect(() => updateRoomSettings(state, "p1", { ...DEFAULT_ROOM_SETTINGS, maxBorrowHands: 1 })).toThrowError(/不能低于当前已借的 2 手/);
  });
  it("拒绝重复的内部玩家 ID", () => {
    const state = roomWithPlayers(2);
    expect(() => addPlayer(state, { id: "p1", name: "另一个人" })).toThrowError(/玩家 ID 已存在/);
  });

  it("拒绝房间内重复昵称并统一全角半角比较", () => {
    const state = roomWithPlayers(2);
    expect(() => addPlayer(state, { id: "p3", name: "玩家２" })).toThrowError(/昵称已有人使用/);
  });

  it("离线玩家可以只凭同一昵称找回原身份和筹码", () => {
    let state = borrowChips(roomWithPlayers(2), "p2", "before-name-reclaim").state;
    state = leaveTable(state, "p2").state;
    state = reclaimPlayerByName(state, "玩家２").state;
    expect(state.players[1]).toMatchObject({ id: "p2", stack: 400, borrowed: 400, sittingOut: false, connected: false });
  });

  it("不能用同名顶掉仍在线的玩家", () => {
    expect(() => reclaimPlayerByName(roomWithPlayers(2), "玩家2")).toThrowError(/当前仍在线/);
  });

  it("允许 12 人入座并拒绝第 13 人", () => {
    const state = roomWithPlayers(12);
    expect(state.players).toHaveLength(12);
    expect(() => addPlayer(state, { id: "p13", name: "玩家13" })).toThrowError(GameError);
  });

  it("单挑时庄家下小盲并先行动", () => {
    const before = Date.now();
    const state = startHand(roomWithPlayers(2), "p1").state;
    expect(state.hand?.dealerSeat).toBe(0);
    expect(state.hand?.smallBlindSeat).toBe(0);
    expect(state.hand?.bigBlindSeat).toBe(1);
    expect(state.hand?.actionSeat).toBe(0);
    expect(Date.parse(state.hand?.actionDeadlineAt ?? "")).toBeGreaterThanOrEqual(before + ACTION_TIMEOUT_MS);
  });

  it("所有人弃牌后把底池发给最后一人", () => {
    let state = startHand(roomWithPlayers(3), "p1").state;
    const firstId = state.players.find((player) => player.seat === state.hand?.actionSeat)!.id;
    state = act(state, firstId, { type: "fold" }).state;
    const secondId = state.players.find((player) => player.seat === state.hand?.actionSeat)!.id;
    state = act(state, secondId, { type: "fold" }).state;
    expect(state.hand).toBeNull();
    expect(state.players.reduce((sum, player) => sum + player.stack, 0)).toBe(600);
  });

  it("超时时需要跟注则自动弃牌", () => {
    const state = actOnTimeout(startHand(roomWithPlayers(2), "p1").state).state;
    expect(state.hand).toBeNull();
    expect(state.lastResult?.players.find((player) => player.playerId === "p1")?.folded).toBe(true);
  });

  it("超时时无需跟注则自动过牌", () => {
    const started = startHand(roomWithPlayers(3), "p1").state;
    if (!started.hand) throw new Error("hand missing");
    const actor = started.players.find((player) => player.seat === started.hand?.actionSeat)!;
    const actorHand = started.hand.players.find((player) => player.playerId === actor.id)!;
    started.hand.currentBet = actorHand.streetBet;
    const state = actOnTimeout(started).state;
    expect(state.hand?.players.find((player) => player.playerId === actor.id)?.folded).toBe(false);
    expect(state.hand?.actionSeat).not.toBe(actor.seat);
  });

  it("拒绝低于最小额度的非全下加注", () => {
    const state = startHand(roomWithPlayers(2), "p1").state;
    expect(() => act(state, "p1", { type: "raiseTo", amount: 3 })).toThrowError(/最小应加到 4/);
  });

  it("只向本人公开底牌，并从客户端状态中移除牌堆", () => {
    const state = startHand(roomWithPlayers(3), "p1").state;
    const view = toPlayerView(state, "p1");
    expect(view.hand).not.toHaveProperty("deck");
    expect(view.hand?.players.find((player) => player.playerId === "p1")?.holeCards).toHaveLength(2);
    expect(view.hand?.players.filter((player) => player.playerId !== "p1").every((player) => player.holeCards === null)).toBe(true);
  });

  it("摊牌后保留公共牌，只公开赢家和查看者自己的手牌", () => {
    let state = startHand(roomWithPlayers(2), "p1").state;
    if (!state.hand) throw new Error("hand missing");
    state.hand.street = "river";
    state.hand.board = ["2c", "3d", "4h", "7s", "9c"];
    state.hand.players[0].holeCards = ["As", "Ah"];
    state.hand.players[1].holeCards = ["Ks", "Kh"];
    state.hand.currentBet = 0;
    state.hand.actionSeat = state.players[0].seat;
    state.hand.pendingAction = ["p1", "p2"];
    state.hand.actedSinceFullRaise = [];
    state = act(state, "p1", { type: "check" }).state;
    state = act(state, "p2", { type: "check" }).state;

    expect(state.hand).toBeNull();
    expect(state.lastResult?.board).toEqual(["2c", "3d", "4h", "7s", "9c"]);
    const winnerView = toPlayerView(state, "p1");
    const loserView = toPlayerView(state, "p2");
    expect(winnerView.lastResult?.players.find((player) => player.playerId === "p2")?.holeCards).toBeNull();
    expect(loserView.lastResult?.players.find((player) => player.playerId === "p1")?.holeCards).toEqual(["As", "Ah"]);
    expect(loserView.lastResult?.players.find((player) => player.playerId === "p2")?.holeCards).toEqual(["Ks", "Kh"]);
  });

  it("未摊牌结束时不向其他人公开赢家或弃牌者手牌", () => {
    let state = startHand(roomWithPlayers(2), "p1").state;
    state = act(state, "p1", { type: "fold" }).state;
    expect(state.lastResult?.showdown).toBe(false);
    const winnerView = toPlayerView(state, "p2");
    expect(winnerView.lastResult?.players.find((player) => player.playerId === "p1")?.holeCards).toBeNull();
  });

  it("上一手参与者可以主动亮牌，其他玩家随后可见", () => {
    let state = startHand(roomWithPlayers(2), "p1").state;
    state = act(state, "p1", { type: "fold" }).state;
    expect(toPlayerView(state, "p2").lastResult?.players.find((player) => player.playerId === "p1")?.holeCards).toBeNull();
    state = revealLastHandCards(state, "p1").state;
    expect(toPlayerView(state, "p2").lastResult?.players.find((player) => player.playerId === "p1")?.holeCards).toHaveLength(2);
    expect(state.lastResult?.voluntarilyRevealedIds).toContain("p1");
  });

  it("不能在新一手进行时亮出上一手牌", () => {
    const state = startHand(roomWithPlayers(2), "p1").state;
    expect(() => revealLastHandCards(state, "p1")).toThrowError(/没有可以亮出的/);
  });

  it("房间中途结束时退回本手投入并取消待到账借码", () => {
    let state = startHand(roomWithPlayers(2), "p1").state;
    state = borrowChips(state, "p1", "pending-before-end").state;
    state = endRoom(state).state;
    expect(state.status).toBe("ended");
    expect(state.hand).toBeNull();
    expect(state.players.reduce((sum, player) => sum + player.stack, 0)).toBe(400);
    expect(state.players.every((player) => player.pendingBorrow === 0)).toBe(true);
  });
  it("离桌后保留身份、筹码和借码账目，回桌时完整继承", () => {
    let state = borrowChips(roomWithPlayers(2), "p2", "cmd-before-leave").state;
    state = leaveTable(state, "p2").state;
    expect(state.players[1]).toMatchObject({ id: "p2", stack: 400, borrowed: 400, borrowCount: 2, sittingOut: true, connected: false });
    state = returnToTable(state, "p2").state;
    expect(state.players[1]).toMatchObject({ id: "p2", stack: 400, borrowed: 400, borrowCount: 2, sittingOut: false, connected: true });
  });

  it("手牌中离桌会自动弃牌且不会卡住牌局", () => {
    let state = startHand(roomWithPlayers(2), "p1").state;
    state = leaveTable(state, "p1").state;
    expect(state.hand).toBeNull();
    expect(state.players[0].sittingOut).toBe(true);
    expect(state.players.reduce((sum, player) => sum + player.stack, 0)).toBe(400);
  });

  it("普通玩家掉线后保留当前手牌身份，但下一手自动暂离", () => {
    let state = startHand(roomWithPlayers(3), "p1").state;
    const before = state.hand?.players.find((player) => player.playerId === "p2");
    const holeCards = before?.holeCards;

    state = disconnectPlayer(state, "p2").state;

    const during = state.hand?.players.find((player) => player.playerId === "p2");
    expect(state.players[1]).toMatchObject({ connected: false, sittingOut: true });
    expect(during).toMatchObject({ folded: false });
    expect(during?.holeCards).toEqual(holeCards);

    while (state.hand) {
      state = actOnTimeout(state).state;
    }
    const next = startHand(state, "p1").state;
    expect(next.hand?.players.some((player) => player.playerId === "p2")).toBe(false);
  });

  it("普通玩家重连后自动恢复入座", () => {
    let state = disconnectPlayer(roomWithPlayers(3), "p2").state;
    state = returnToTable(state, "p2").state;
    expect(state.players[1]).toMatchObject({ connected: true, sittingOut: false });
    expect(startHand(state, "p1").state.hand?.players.some((player) => player.playerId === "p2")).toBe(true);
  });

  it("手牌中暂离不会影响当前手，但下一手不再参与", () => {
    let state = startHand(roomWithPlayers(3), "p1").state;
    const before = state.hand?.players.find((player) => player.playerId === "p2");
    state = setPlayerSittingOut(state, "p2", true).state;
    expect(state.players[1]).toMatchObject({ sittingOut: true, manualSittingOut: true, connected: true });
    expect(state.hand?.players.find((player) => player.playerId === "p2")).toMatchObject({
      folded: before?.folded,
      holeCards: before?.holeCards,
    });
    while (state.hand) state = actOnTimeout(state).state;
    expect(startHand(state, "p1").state.hand?.players.some((player) => player.playerId === "p2")).toBe(false);
  });

  it("手牌中可以取消暂离，并从下一手继续参与", () => {
    let state = startHand(roomWithPlayers(3), "p1").state;
    state = setPlayerSittingOut(state, "p2", true).state;
    state = setPlayerSittingOut(state, "p2", false).state;
    while (state.hand) state = actOnTimeout(state).state;
    expect(startHand(state, "p1").state.hand?.players.some((player) => player.playerId === "p2")).toBe(true);
  });

  it("暂离状态跨断线保留，主动回归后才恢复", () => {
    let state = setPlayerSittingOut(roomWithPlayers(3), "p2", true).state;
    state = disconnectPlayer(state, "p2").state;
    state = returnToTable(state, "p2").state;
    expect(state.players[1]).toMatchObject({ connected: true, sittingOut: true, manualSittingOut: true });
    state = setPlayerSittingOut(state, "p2", false).state;
    expect(state.players[1]).toMatchObject({ connected: true, sittingOut: false, manualSittingOut: false });
  });

  it("房主也可以暂离而不会结束房间", () => {
    const state = setPlayerSittingOut(roomWithPlayers(3), "p1", true).state;
    expect(state.status).toBe("waiting");
    expect(state.players[0]).toMatchObject({ connected: true, sittingOut: true, manualSittingOut: true });
  });
});
