import type { Card, Rank, Suit } from "./types";

const ranks: Rank[] = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
const suits: Suit[] = ["c", "d", "h", "s"];
const rankValue = new Map<Rank, number>(ranks.map((rank, index) => [rank, index + 2]));

export interface EvaluatedHand {
  score: number[];
  category: number;
  label: string;
  cards: Card[];
}

export function createDeck(): Card[] {
  return suits.flatMap((suit) => ranks.map((rank) => `${rank}${suit}` as Card));
}

function secureRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 0) return 0;
  const range = 0x1_0000_0000;
  const limit = range - (range % maxExclusive);
  const buffer = new Uint32Array(1);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % maxExclusive;
}

export function shuffleDeck(randomInt: (maxExclusive: number) => number = secureRandomInt): Card[] {
  const deck = createDeck();
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    [deck[index], deck[swapIndex]] = [deck[swapIndex], deck[index]];
  }
  return deck;
}

function compareScores(left: number[], right: number[]): number {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function compareHands(left: EvaluatedHand, right: EvaluatedHand): number {
  return compareScores(left.score, right.score);
}

export function evaluateFive(cards: Card[]): EvaluatedHand {
  if (cards.length !== 5) throw new Error("evaluateFive requires exactly five cards");

  const values = cards.map((card) => rankValue.get(card[0] as Rank) ?? 0).sort((a, b) => b - a);
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);

  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const flush = cards.every((card) => card[1] === cards[0][1]);
  const unique = [...new Set(values)];
  let straightHigh = 0;
  if (unique.length === 5 && unique[0] - unique[4] === 4) straightHigh = unique[0];
  if (unique.join(",") === "14,5,4,3,2") straightHigh = 5;

  let score: number[];
  let label: string;

  if (flush && straightHigh) {
    score = [8, straightHigh];
    label = straightHigh === 14 ? "皇家同花顺" : "同花顺";
  } else if (groups[0][1] === 4) {
    score = [7, groups[0][0], groups[1][0]];
    label = "四条";
  } else if (groups[0][1] === 3 && groups[1][1] === 2) {
    score = [6, groups[0][0], groups[1][0]];
    label = "葫芦";
  } else if (flush) {
    score = [5, ...values];
    label = "同花";
  } else if (straightHigh) {
    score = [4, straightHigh];
    label = "顺子";
  } else if (groups[0][1] === 3) {
    const kickers = groups.filter((group) => group[1] === 1).map((group) => group[0]).sort((a, b) => b - a);
    score = [3, groups[0][0], ...kickers];
    label = "三条";
  } else if (groups[0][1] === 2 && groups[1][1] === 2) {
    const pairs = groups.filter((group) => group[1] === 2).map((group) => group[0]).sort((a, b) => b - a);
    const kicker = groups.find((group) => group[1] === 1)?.[0] ?? 0;
    score = [2, ...pairs, kicker];
    label = "两对";
  } else if (groups[0][1] === 2) {
    const kickers = groups.filter((group) => group[1] === 1).map((group) => group[0]).sort((a, b) => b - a);
    score = [1, groups[0][0], ...kickers];
    label = "一对";
  } else {
    score = [0, ...values];
    label = "高牌";
  }

  return { score, category: score[0], label, cards };
}

export function evaluateBest(cards: Card[]): EvaluatedHand {
  if (cards.length < 5 || cards.length > 7) throw new Error("evaluateBest requires five to seven cards");
  let best: EvaluatedHand | null = null;
  for (let a = 0; a < cards.length - 4; a += 1) {
    for (let b = a + 1; b < cards.length - 3; b += 1) {
      for (let c = b + 1; c < cards.length - 2; c += 1) {
        for (let d = c + 1; d < cards.length - 1; d += 1) {
          for (let e = d + 1; e < cards.length; e += 1) {
            const candidate = evaluateFive([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || compareHands(candidate, best) > 0) best = candidate;
          }
        }
      }
    }
  }
  if (!best) throw new Error("Unable to evaluate cards");
  return best;
}
