import { compareHands, evaluateBest, shuffleDeck } from "./cards";
import {
  BORROW_UNIT,
  DEFAULT_ACTION_TIMEOUT_SECONDS,
  DEFAULT_ROOM_SETTINGS,
  GameError,
  MAX_PLAYERS,
  type BorrowRecord,
  type Card,
  type EngineResult,
  type HandPlayer,
  type HandResult,
  type PlayerAction,
  type PlayerView,
  type PotResult,
  type RoomState,
  type RoomSettings,
  type TablePlayer,
} from "./types";

const now = () => new Date().toISOString();
export const ACTION_TIMEOUT_MS = DEFAULT_ACTION_TIMEOUT_SECONDS * 1_000;
const clone = <T>(value: T): T => structuredClone(value);

function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

export function normalizePlayerName(name: string): string {
  return name.normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
}

function playerById(state: RoomState, playerId: string): TablePlayer {
  const player = state.players.find((candidate) => candidate.id === playerId);
  if (!player) throw new GameError("找不到玩家", "PLAYER_NOT_FOUND");
  return player;
}

function handPlayerById(state: RoomState, playerId: string): HandPlayer {
  const player = state.hand?.players.find((candidate) => candidate.playerId === playerId);
  if (!player) throw new GameError("玩家不在当前手牌中", "NOT_IN_HAND");
  return player;
}

function orderedBySeat<T extends { seat: number }>(players: T[]): T[] {
  return [...players].sort((left, right) => left.seat - right.seat);
}

function nextSeat(players: Array<{ seat: number }>, afterSeat: number): number {
  const ordered = orderedBySeat(players);
  return ordered.find((player) => player.seat > afterSeat)?.seat ?? ordered[0].seat;
}

function nextMatchingSeat(state: RoomState, afterSeat: number, playerIds: Set<string>): number | null {
  const candidates = orderedBySeat(state.players.filter((player) => playerIds.has(player.id)));
  if (candidates.length === 0) return null;
  return candidates.find((player) => player.seat > afterSeat)?.seat ?? candidates[0].seat;
}

function inHandNotFolded(state: RoomState): HandPlayer[] {
  return state.hand?.players.filter((player) => !player.folded) ?? [];
}

function canAct(state: RoomState, player: HandPlayer): boolean {
  return !player.folded && !player.allIn && playerById(state, player.playerId).stack > 0;
}

function commit(state: RoomState, playerId: string, requested: number): number {
  const tablePlayer = playerById(state, playerId);
  const handPlayer = handPlayerById(state, playerId);
  const amount = Math.max(0, Math.min(requested, tablePlayer.stack));
  tablePlayer.stack -= amount;
  handPlayer.streetBet += amount;
  handPlayer.totalBet += amount;
  if (tablePlayer.stack === 0) handPlayer.allIn = true;
  return amount;
}

function draw(state: RoomState): Card {
  const card = state.hand?.deck.shift();
  if (!card) throw new GameError("牌堆不足", "DECK_EMPTY");
  return card;
}

function setNextAction(state: RoomState, afterSeat: number): void {
  if (!state.hand) return;
  const pending = new Set(state.hand.pendingAction);
  state.hand.actionSeat = nextMatchingSeat(state, afterSeat, pending);
  state.hand.actionDeadlineAt = state.hand.actionSeat === null
    ? null
    : new Date(Date.now() + state.settings.actionTimeoutSeconds * 1_000).toISOString();
}

function applyPendingBorrows(state: RoomState): BorrowRecord[] {
  const records: BorrowRecord[] = [];
  for (const player of state.players) {
    while (player.pendingBorrow >= BORROW_UNIT) {
      player.pendingBorrow -= BORROW_UNIT;
      player.stack += BORROW_UNIT;
      player.borrowed += BORROW_UNIT;
      player.borrowCount += 1;
      records.push({
        id: randomId("borrow"),
        commandId: randomId("queued"),
        playerId: player.id,
        amount: BORROW_UNIT,
        status: "applied",
        requestedAt: now(),
        appliedAt: now(),
      });
    }
  }
  return records;
}

interface PotLayer {
  amount: number;
  eligibleIds: string[];
}

function buildPots(state: RoomState): PotLayer[] {
  if (!state.hand) return [];
  const contributions = state.hand.players.filter((player) => player.totalBet > 0);
  const levels = [...new Set(contributions.map((player) => player.totalBet))].sort((a, b) => a - b);
  const pots: PotLayer[] = [];
  let previous = 0;
  for (const level of levels) {
    const contributors = contributions.filter((player) => player.totalBet >= level);
    const amount = (level - previous) * contributors.length;
    const eligibleIds = contributors.filter((player) => !player.folded).map((player) => player.playerId);
    if (amount > 0) pots.push({ amount, eligibleIds });
    previous = level;
  }
  return pots;
}

function winnerOrder(state: RoomState, winnerIds: string[]): string[] {
  if (state.dealerSeat === null) return winnerIds;
  const winnerSet = new Set(winnerIds);
  const ordered: string[] = [];
  let seat = state.dealerSeat;
  for (let count = 0; count < state.players.length; count += 1) {
    seat = nextSeat(state.players, seat);
    const player = state.players.find((candidate) => candidate.seat === seat);
    if (player && winnerSet.has(player.id)) ordered.push(player.id);
  }
  return ordered;
}

function finishHand(state: RoomState, uncontestedWinnerId?: string): BorrowRecord[] {
  if (!state.hand) return [];
  const board = [...state.hand.board];
  const potResults: PotResult[] = [];
  const revealedWinnerIds = new Set<string>();
  const names = new Map(state.players.map((player) => [player.id, player.name]));

  if (uncontestedWinnerId) {
    const amount = state.hand.players.reduce((sum, player) => sum + player.totalBet, 0);
    playerById(state, uncontestedWinnerId).stack += amount;
    potResults.push({ amount, winnerIds: [uncontestedWinnerId] });
  } else {
    for (const pot of buildPots(state)) {
      if (pot.eligibleIds.length === 0) continue;
      const evaluated = pot.eligibleIds.map((playerId) => ({
        playerId,
        hand: evaluateBest([...handPlayerById(state, playerId).holeCards, ...board]),
      }));
      let best = evaluated[0].hand;
      for (const candidate of evaluated.slice(1)) {
        if (compareHands(candidate.hand, best) > 0) best = candidate.hand;
      }
      const winners = evaluated.filter((candidate) => compareHands(candidate.hand, best) === 0).map((candidate) => candidate.playerId);
      const orderedWinners = winnerOrder(state, winners);
      if (pot.eligibleIds.length > 1) orderedWinners.forEach((winnerId) => revealedWinnerIds.add(winnerId));
      const share = Math.floor(pot.amount / orderedWinners.length);
      let remainder = pot.amount % orderedWinners.length;
      for (const winnerId of orderedWinners) {
        playerById(state, winnerId).stack += share + (remainder > 0 ? 1 : 0);
        remainder -= remainder > 0 ? 1 : 0;
      }
      potResults.push({ amount: pot.amount, winnerIds: orderedWinners, handLabel: best.label });
    }
  }

  const summary = potResults
    .map((pot) => `${pot.winnerIds.map((id) => names.get(id) ?? id).join("、")} 赢得 ${pot.amount}${pot.handLabel ? `（${pot.handLabel}）` : ""}`)
    .join("；");
  const result: HandResult = {
    handId: state.hand.id,
    board,
    pots: potResults,
    revealedWinnerIds: [...revealedWinnerIds],
    voluntarilyRevealedIds: [],
    players: state.hand.players.map((player) => ({
      playerId: player.playerId,
      holeCards: [...player.holeCards],
      folded: player.folded,
    })),
    showdown: !uncontestedWinnerId,
    dealerSeat: state.hand.dealerSeat,
    smallBlindSeat: state.hand.smallBlindSeat,
    bigBlindSeat: state.hand.bigBlindSeat,
    summary,
    completedAt: now(),
  };
  state.lastResult = result;
  state.hand = null;
  state.status = "waiting";
  return applyPendingBorrows(state);
}

function dealNextStreet(state: RoomState): BorrowRecord[] {
  if (!state.hand) return [];

  if (state.hand.street === "river") return finishHand(state);

  draw(state);
  if (state.hand.street === "preflop") {
    state.hand.board.push(draw(state), draw(state), draw(state));
    state.hand.street = "flop";
  } else if (state.hand.street === "flop") {
    state.hand.board.push(draw(state));
    state.hand.street = "turn";
  } else {
    state.hand.board.push(draw(state));
    state.hand.street = "river";
  }

  for (const player of state.hand.players) player.streetBet = 0;
  state.hand.currentBet = 0;
  state.hand.minRaise = state.bigBlind;
  state.hand.actedSinceFullRaise = [];

  const actionable = state.hand.players.filter((player) => canAct(state, player));
  if (actionable.length <= 1) {
    state.hand.pendingAction = [];
    state.hand.actionSeat = null;
    state.hand.actionDeadlineAt = null;
    return dealNextStreet(state);
  }

  state.hand.pendingAction = actionable.map((player) => player.playerId);
  const ids = new Set(state.hand.pendingAction);
  state.hand.actionSeat = nextMatchingSeat(state, state.hand.dealerSeat, ids);
  return [];
}

function advanceAfterAction(state: RoomState, actedSeat: number): BorrowRecord[] {
  if (!state.hand) return [];
  const remaining = inHandNotFolded(state);
  if (remaining.length === 1) return finishHand(state, remaining[0].playerId);

  state.hand.pendingAction = state.hand.pendingAction.filter((playerId) => {
    const player = handPlayerById(state, playerId);
    return canAct(state, player);
  });

  if (state.hand.pendingAction.length === 0) return dealNextStreet(state);
  setNextAction(state, actedSeat);
  return [];
}

export function normalizeRoomState(stateInput: RoomState): RoomState {
  const state = stateInput;
  state.settings = {
    ...DEFAULT_ROOM_SETTINGS,
    ...(state.settings ?? {}),
  };
  for (const player of state.players) {
    player.manualSittingOut ??= false;
  }
  return state;
}

export function createRoomState(input: { id: string; code: string; ownerId: string; ownerName: string; settings?: Partial<RoomSettings> }): RoomState {
  const owner: TablePlayer = {
    id: input.ownerId,
    name: input.ownerName,
    seat: 0,
    stack: BORROW_UNIT,
    borrowed: BORROW_UNIT,
    borrowCount: 1,
    pendingBorrow: 0,
    connected: true,
    sittingOut: false,
    manualSittingOut: false,
  };
  return {
    id: input.id,
    code: input.code,
    ownerId: input.ownerId,
    version: 1,
    tableNumber: 1,
    handNumber: 0,
    dealerSeat: null,
    smallBlind: 1,
    bigBlind: 2,
    settings: { ...DEFAULT_ROOM_SETTINGS, ...input.settings },
    status: "waiting",
    players: [owner],
    hand: null,
    lastResult: null,
    createdAt: now(),
  };
}

export function addPlayer(stateInput: RoomState, input: { id: string; name: string }): EngineResult {
  const state = clone(stateInput);
  const normalizedName = normalizePlayerName(input.name);
  if (state.players.some((player) => player.id === input.id)) {
    throw new GameError("玩家 ID 已存在，请重新加入", "PLAYER_ID_CONFLICT");
  }
  if (state.players.some((player) => normalizePlayerName(player.name) === normalizedName)) {
    throw new GameError("该昵称已有人使用，请换一个昵称", "PLAYER_NAME_CONFLICT");
  }
  if (state.players.length >= MAX_PLAYERS) throw new GameError("房间已满", "ROOM_FULL");
  const occupied = new Set(state.players.map((player) => player.seat));
  const seat = Array.from({ length: MAX_PLAYERS }, (_, index) => index).find((index) => !occupied.has(index));
  if (seat === undefined) throw new GameError("没有空座位", "NO_SEAT");
  state.players.push({
    id: input.id,
    name: input.name,
    seat,
    stack: BORROW_UNIT,
    borrowed: BORROW_UNIT,
    borrowCount: 1,
    pendingBorrow: 0,
    connected: true,
    sittingOut: false,
    manualSittingOut: false,
  });
  state.version += 1;
  return {
    state,
    borrowRecords: [{
      id: randomId("borrow"), commandId: randomId("auto"), playerId: input.id, amount: BORROW_UNIT,
      status: "applied", requestedAt: now(), appliedAt: now(),
    }],
  };
}

export function reclaimPlayerByName(stateInput: RoomState, name: string): EngineResult {
  const state = clone(stateInput);
  const player = state.players.find((candidate) => normalizePlayerName(candidate.name) === normalizePlayerName(name));
  if (!player) throw new GameError("找不到这个昵称的原身份", "PLAYER_NAME_NOT_FOUND");
  if (player.connected) throw new GameError("这个昵称当前仍在线，不能重复进入", "PLAYER_NAME_ACTIVE");
  player.sittingOut = player.manualSittingOut;
  player.connected = false;
  state.version += 1;
  return { state };
}

export function borrowChips(stateInput: RoomState, playerId: string, commandId: string): EngineResult {
  const state = clone(stateInput);
  const player = playerById(state, playerId);
  const usedHands = player.borrowCount + Math.floor(player.pendingBorrow / BORROW_UNIT);
  if (state.settings.maxBorrowHands !== null && usedHands >= state.settings.maxBorrowHands) {
    throw new GameError("已经达到本桌借入上限", "BORROW_LIMIT_REACHED");
  }
  const requestedAt = now();
  const participatesInCurrentHand = Boolean(state.hand?.players.some((candidate) => candidate.playerId === playerId));
  const record: BorrowRecord = {
    id: randomId("borrow"), commandId, playerId, amount: BORROW_UNIT,
    status: participatesInCurrentHand ? "pending" : "applied", requestedAt,
    appliedAt: participatesInCurrentHand ? null : requestedAt,
  };
  if (participatesInCurrentHand) {
    player.pendingBorrow += BORROW_UNIT;
  } else {
    player.stack += BORROW_UNIT;
    player.borrowed += BORROW_UNIT;
    player.borrowCount += 1;
  }
  state.version += 1;
  return { state, borrowRecords: [record] };
}

export function updateRoomSettings(stateInput: RoomState, actorId: string, settings: RoomSettings): EngineResult {
  const state = clone(stateInput);
  if (actorId !== state.ownerId) throw new GameError("只有房主可以修改牌局设置", "OWNER_ONLY");
  if (!Number.isInteger(settings.actionTimeoutSeconds) || settings.actionTimeoutSeconds < 10 || settings.actionTimeoutSeconds > 120) {
    throw new GameError("思考时间必须是 10 到 120 秒的整数", "INVALID_ACTION_TIMEOUT");
  }
  if (settings.maxBorrowHands !== null && (!Number.isInteger(settings.maxBorrowHands) || settings.maxBorrowHands < 1 || settings.maxBorrowHands > 50)) {
    throw new GameError("借入上限必须是 1 到 50 手，或者不设上限", "INVALID_BORROW_LIMIT");
  }
  if (state.hand && settings.maxBorrowHands !== state.settings.maxBorrowHands) {
    throw new GameError("借入上限只能在两手之间修改", "HAND_ACTIVE");
  }
  if (settings.maxBorrowHands !== null) {
    const highestUsedHands = Math.max(...state.players.map((player) => player.borrowCount + Math.floor(player.pendingBorrow / BORROW_UNIT)));
    if (settings.maxBorrowHands < highestUsedHands) {
      throw new GameError(`借入上限不能低于当前已借的 ${highestUsedHands} 手`, "BORROW_LIMIT_TOO_LOW");
    }
  }
  state.settings = { ...settings };
  state.version += 1;
  return { state };
}

export function leaveTable(stateInput: RoomState, playerId: string): EngineResult {
  const state = clone(stateInput);
  const player = playerById(state, playerId);
  player.sittingOut = true;
  player.connected = false;

  let borrowRecords: BorrowRecord[] = [];
  const handPlayer = state.hand?.players.find((candidate) => candidate.playerId === playerId);
  if (state.hand && handPlayer && !handPlayer.folded && !handPlayer.allIn) {
    handPlayer.folded = true;
    state.hand.pendingAction = state.hand.pendingAction.filter((id) => id !== playerId);
    const remaining = inHandNotFolded(state);
    if (remaining.length === 1) {
      borrowRecords = finishHand(state, remaining[0].playerId);
    } else if (state.hand.actionSeat === player.seat) {
      borrowRecords = advanceAfterAction(state, player.seat);
    }
  }

  state.version += 1;
  return { state, borrowRecords };
}

export function disconnectPlayer(stateInput: RoomState, playerId: string): EngineResult {
  const state = clone(stateInput);
  const player = playerById(state, playerId);
  player.connected = false;
  if (playerId !== state.ownerId) player.sittingOut = true;
  state.version += 1;
  return { state };
}

export function returnToTable(stateInput: RoomState, playerId: string): EngineResult {
  const state = clone(stateInput);
  const player = playerById(state, playerId);
  player.sittingOut = player.manualSittingOut;
  player.connected = true;
  state.version += 1;
  return { state };
}

export function setPlayerSittingOut(stateInput: RoomState, playerId: string, sittingOut: boolean): EngineResult {
  const state = clone(stateInput);
  const player = playerById(state, playerId);
  player.manualSittingOut = sittingOut;
  player.sittingOut = sittingOut;
  state.version += 1;
  return { state };
}

export function startNewTable(stateInput: RoomState, actorId: string): EngineResult {
  const state = clone(stateInput);
  if (actorId !== state.ownerId) throw new GameError("只有房主可以开新桌", "OWNER_ONLY");
  if (state.hand) throw new GameError("请先结束当前手牌", "HAND_ACTIVE");
  state.tableNumber += 1;
  state.handNumber = 0;
  state.dealerSeat = null;
  state.lastResult = null;
  state.status = "waiting";
  const borrowRecords: BorrowRecord[] = [];
  for (const player of state.players) {
    player.stack = BORROW_UNIT;
    player.borrowed = BORROW_UNIT;
    player.borrowCount = 1;
    player.pendingBorrow = 0;
    borrowRecords.push({
      id: randomId("borrow"), commandId: randomId("new_table"), playerId: player.id,
      amount: BORROW_UNIT, status: "applied", requestedAt: now(), appliedAt: now(),
    });
  }
  state.version += 1;
  return { state, borrowRecords };
}

export function startHand(stateInput: RoomState, actorId: string): EngineResult {
  const state = clone(stateInput);
  if (actorId !== state.ownerId) throw new GameError("只有房主可以开始发牌", "OWNER_ONLY");
  if (state.hand) throw new GameError("当前手牌尚未结束", "HAND_ACTIVE");
  const eligible = orderedBySeat(state.players.filter((player) => !player.sittingOut && player.stack > 0));
  if (eligible.length < 2) throw new GameError("至少需要两位有筹码的玩家", "NOT_ENOUGH_PLAYERS");

  const dealerSeat = state.dealerSeat === null ? eligible[0].seat : nextSeat(eligible, state.dealerSeat);
  const smallBlindSeat = eligible.length === 2 ? dealerSeat : nextSeat(eligible, dealerSeat);
  const bigBlindSeat = nextSeat(eligible, smallBlindSeat);
  const deck = shuffleDeck();
  const handPlayers: HandPlayer[] = eligible.map((player) => ({
    playerId: player.id, holeCards: [], folded: false, allIn: false, streetBet: 0, totalBet: 0,
  }));

  state.handNumber += 1;
  state.dealerSeat = dealerSeat;
  state.lastResult = null;
  state.status = "playing";
  state.hand = {
    id: state.handNumber,
    street: "preflop",
    dealerSeat,
    smallBlindSeat,
    bigBlindSeat,
    board: [],
    deck,
    players: handPlayers,
    currentBet: 0,
    minRaise: state.bigBlind,
    actionSeat: null,
    actionDeadlineAt: null,
    pendingAction: [],
    actedSinceFullRaise: [],
  };

  let dealSeat = dealerSeat;
  for (let round = 0; round < 2; round += 1) {
    for (let count = 0; count < eligible.length; count += 1) {
      dealSeat = nextSeat(eligible, dealSeat);
      const player = eligible.find((candidate) => candidate.seat === dealSeat)!;
      handPlayerById(state, player.id).holeCards.push(draw(state));
    }
  }

  const smallBlindPlayer = eligible.find((player) => player.seat === smallBlindSeat)!;
  const bigBlindPlayer = eligible.find((player) => player.seat === bigBlindSeat)!;
  commit(state, smallBlindPlayer.id, state.smallBlind);
  commit(state, bigBlindPlayer.id, state.bigBlind);
  state.hand.currentBet = Math.max(
    handPlayerById(state, smallBlindPlayer.id).streetBet,
    handPlayerById(state, bigBlindPlayer.id).streetBet,
  );
  state.hand.pendingAction = state.hand.players.filter((player) => canAct(state, player)).map((player) => player.playerId);
  setNextAction(state, bigBlindSeat);
  state.version += 1;
  return { state };
}

export function act(stateInput: RoomState, playerId: string, action: PlayerAction): EngineResult {
  const state = clone(stateInput);
  if (!state.hand || state.hand.actionSeat === null) throw new GameError("当前没有等待操作的手牌", "NO_ACTION");
  const tablePlayer = playerById(state, playerId);
  if (tablePlayer.seat !== state.hand.actionSeat) throw new GameError("还没轮到你", "OUT_OF_TURN");
  const handPlayer = handPlayerById(state, playerId);
  if (!canAct(state, handPlayer)) throw new GameError("当前无法操作", "CANNOT_ACT");

  const toCall = Math.max(0, state.hand.currentBet - handPlayer.streetBet);
  state.hand.pendingAction = state.hand.pendingAction.filter((id) => id !== playerId);

  if (action.type === "fold") {
    handPlayer.folded = true;
    state.hand.actedSinceFullRaise.push(playerId);
  } else if (action.type === "check") {
    if (toCall !== 0) throw new GameError("当前不能过牌", "CHECK_NOT_ALLOWED");
    state.hand.actedSinceFullRaise.push(playerId);
  } else if (action.type === "call") {
    commit(state, playerId, toCall);
    state.hand.actedSinceFullRaise.push(playerId);
  } else {
    if (!Number.isInteger(action.amount)) throw new GameError("加注必须使用整数筹码", "INVALID_RAISE");
    if (action.amount <= state.hand.currentBet) throw new GameError("加注额必须高于当前下注", "RAISE_TOO_SMALL");
    if (state.hand.actedSinceFullRaise.includes(playerId)) throw new GameError("本轮行动权未被完整加注重新开放", "RAISE_NOT_REOPENED");
    const required = action.amount - handPlayer.streetBet;
    if (required > tablePlayer.stack) throw new GameError("筹码不足", "INSUFFICIENT_CHIPS");
    const raiseSize = action.amount - state.hand.currentBet;
    const isAllIn = required === tablePlayer.stack;
    if (raiseSize < state.hand.minRaise && !isAllIn) throw new GameError(`最小应加到 ${state.hand.currentBet + state.hand.minRaise}`, "MIN_RAISE");

    commit(state, playerId, required);
    state.hand.currentBet = action.amount;
    if (raiseSize >= state.hand.minRaise) {
      state.hand.minRaise = raiseSize;
      state.hand.actedSinceFullRaise = [playerId];
      state.hand.pendingAction = state.hand.players
        .filter((player) => player.playerId !== playerId && canAct(state, player))
        .map((player) => player.playerId);
    } else {
      state.hand.actedSinceFullRaise.push(playerId);
      for (const player of state.hand.players) {
        if (player.playerId !== playerId && canAct(state, player) && player.streetBet < state.hand.currentBet) {
          if (!state.hand.pendingAction.includes(player.playerId)) state.hand.pendingAction.push(player.playerId);
        }
      }
    }
  }

  const borrowRecords = advanceAfterAction(state, tablePlayer.seat);
  state.version += 1;
  return { state, borrowRecords };
}

export function actOnTimeout(stateInput: RoomState): EngineResult {
  const hand = stateInput.hand;
  if (!hand || hand.actionSeat === null) throw new GameError("当前没有等待操作的手牌", "NO_ACTION");
  const actor = stateInput.players.find((player) => player.seat === hand.actionSeat);
  if (!actor) throw new GameError("找不到当前行动玩家", "PLAYER_NOT_FOUND");
  const handPlayer = hand.players.find((player) => player.playerId === actor.id);
  if (!handPlayer) throw new GameError("玩家不在当前手牌中", "NOT_IN_HAND");
  const toCall = Math.max(0, hand.currentBet - handPlayer.streetBet);
  return act(stateInput, actor.id, { type: toCall === 0 ? "check" : "fold" });
}

export function revealLastHandCards(stateInput: RoomState, playerId: string): EngineResult {
  const state = clone(stateInput);
  if (state.hand || !state.lastResult) throw new GameError("当前没有可以亮出的上一手牌", "NO_LAST_HAND");
  if (!state.lastResult.players.some((player) => player.playerId === playerId)) {
    throw new GameError("你没有参与上一手", "NOT_IN_LAST_HAND");
  }
  const voluntarilyRevealedIds = state.lastResult.voluntarilyRevealedIds ?? [];
  if (!voluntarilyRevealedIds.includes(playerId)) voluntarilyRevealedIds.push(playerId);
  state.lastResult.voluntarilyRevealedIds = voluntarilyRevealedIds;
  state.version += 1;
  return { state };
}

export function toPlayerView(state: RoomState, playerId: string): PlayerView {
  const view = clone(state) as RoomState;
  const winnerIds = new Set(view.lastResult?.revealedWinnerIds ?? []);
  const voluntaryIds = new Set(view.lastResult?.voluntarilyRevealedIds ?? []);
  const publicLastResult = view.lastResult ? {
    ...view.lastResult,
    players: view.lastResult.players.map((player) => ({
      ...player,
      winner: winnerIds.has(player.playerId),
      holeCards: player.playerId === playerId || voluntaryIds.has(player.playerId) || (view.lastResult?.showdown && winnerIds.has(player.playerId))
        ? player.holeCards
        : null,
    })),
  } : null;

  if (!view.hand) return { ...view, hand: null, lastResult: publicLastResult };
  const { deck: _deck, players, ...publicHand } = view.hand;
  void _deck;
  return {
    ...view,
    lastResult: publicLastResult,
    hand: {
      ...publicHand,
      players: players.map((player) => ({
        ...player,
        holeCards: player.playerId === playerId ? player.holeCards : null,
      })),
    },
  };
}

export function endRoom(stateInput: RoomState): EngineResult {
  const state = clone(stateInput);
  if (state.hand) {
    for (const handPlayer of state.hand.players) {
      playerById(state, handPlayer.playerId).stack += handPlayer.totalBet;
    }
  }
  for (const player of state.players) {
    player.pendingBorrow = 0;
    player.sittingOut = true;
    player.connected = false;
  }
  state.hand = null;
  state.lastResult = null;
  state.status = "ended";
  state.version += 1;
  return { state };
}

export function tableSummary(state: RoomState): Array<{ playerId: string; name: string; stack: number; borrowed: number; borrowCount: number; net: number }> {
  return orderedBySeat(state.players).map((player) => ({
    playerId: player.id,
    name: player.name,
    stack: player.stack,
    borrowed: player.borrowed,
    borrowCount: player.borrowCount,
    net: player.stack - player.borrowed,
  }));
}
