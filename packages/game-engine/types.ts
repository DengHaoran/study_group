export const BORROW_UNIT = 200;
export const MAX_PLAYERS = 12;
export const DEFAULT_ACTION_TIMEOUT_SECONDS = 20;

export interface RoomSettings {
  maxBorrowHands: number | null;
  actionTimeoutSeconds: number;
  outsEnabled: boolean;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  maxBorrowHands: null,
  actionTimeoutSeconds: DEFAULT_ACTION_TIMEOUT_SECONDS,
  outsEnabled: true,
};

export type Suit = "c" | "d" | "h" | "s";
export type Rank = "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "T" | "J" | "Q" | "K" | "A";
export type Card = `${Rank}${Suit}`;
export type Street = "preflop" | "flop" | "turn" | "river";

export interface TablePlayer {
  id: string;
  name: string;
  seat: number;
  stack: number;
  borrowed: number;
  borrowCount: number;
  pendingBorrow: number;
  connected: boolean;
  sittingOut: boolean;
  manualSittingOut: boolean;
}

export interface HandPlayer {
  playerId: string;
  holeCards: Card[];
  folded: boolean;
  allIn: boolean;
  streetBet: number;
  totalBet: number;
}

export interface HandState {
  id: number;
  street: Street;
  dealerSeat: number;
  smallBlindSeat: number;
  bigBlindSeat: number;
  board: Card[];
  deck: Card[];
  players: HandPlayer[];
  currentBet: number;
  minRaise: number;
  actionSeat: number | null;
  actionDeadlineAt: string | null;
  pendingAction: string[];
  actedSinceFullRaise: string[];
}

export interface PotResult {
  amount: number;
  winnerIds: string[];
  handLabel?: string;
}

export interface LastHandPlayer {
  playerId: string;
  holeCards: Card[];
  folded: boolean;
}

export interface HandResult {
  handId: number;
  board: Card[];
  pots: PotResult[];
  revealedWinnerIds: string[];
  voluntarilyRevealedIds: string[];
  players: LastHandPlayer[];
  showdown: boolean;
  dealerSeat: number;
  smallBlindSeat: number;
  bigBlindSeat: number;
  summary: string;
  completedAt: string;
}

export interface PublicLastHandPlayer extends Omit<LastHandPlayer, "holeCards"> {
  holeCards: Card[] | null;
  winner: boolean;
}

export interface PublicHandResult extends Omit<HandResult, "players"> {
  players: PublicLastHandPlayer[];
}

export interface RoomState {
  id: string;
  code: string;
  ownerId: string;
  version: number;
  tableNumber: number;
  handNumber: number;
  dealerSeat: number | null;
  smallBlind: number;
  bigBlind: number;
  settings: RoomSettings;
  status: "waiting" | "playing" | "ended";
  players: TablePlayer[];
  hand: HandState | null;
  lastResult: HandResult | null;
  createdAt: string;
}

export interface BorrowRecord {
  id: string;
  commandId: string;
  playerId: string;
  amount: number;
  status: "applied" | "pending";
  requestedAt: string;
  appliedAt: string | null;
}

export type PlayerAction =
  | { type: "fold" }
  | { type: "check" }
  | { type: "call" }
  | { type: "raiseTo"; amount: number };

export interface EngineResult {
  state: RoomState;
  borrowRecords?: BorrowRecord[];
}

export interface PlayerView extends Omit<RoomState, "hand" | "lastResult"> {
  hand: null | (Omit<HandState, "deck" | "players"> & {
    players: Array<Omit<HandPlayer, "holeCards"> & { holeCards: Card[] | null }>;
  });
  lastResult: PublicHandResult | null;
}

export interface RoomResultPlayer {
  playerId: string;
  name: string;
  seat: number;
  borrowed: number;
  finalStack: number;
  net: number;
}

export interface RoomResult {
  code: string;
  startedAt: string;
  endedAt: string;
  endReason: "owner_left" | "owner_timeout";
  players: RoomResultPlayer[];
}

export class GameError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "GameError";
  }
}
