import { compareHands, createDeck, evaluateBest, evaluateFive, type EvaluatedHand } from "./cards";
import type { Card, Rank } from "./types";

export interface OutsInput {
  holeCards: [Card, Card];
  board: Card[];
}

export interface OutsCategory {
  label: string;
  cards: Card[];
}

export interface OutsAnalysis {
  stage: "preflop" | "flop" | "turn" | "river";
  currentHandLabel: string | null;
  outs: Card[];
  categories: OutsCategory[];
  overlapCards: Card[];
  nextCardProbability: number | null;
  byRiverProbability: number | null;
  backdoorProbability: number | null;
  unknownCardCount: number;
  exactRunoutCount: number;
  warnings: string[];
}

const rankOrder: Rank[] = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
const categoryOrder = ["同花顺", "四条", "葫芦", "同花", "顺子", "三条", "两对", "一对"];

function stageForBoard(board: Card[]): OutsAnalysis["stage"] {
  if (board.length === 0) return "preflop";
  if (board.length === 3) return "flop";
  if (board.length === 4) return "turn";
  if (board.length === 5) return "river";
  throw new Error("公共牌数量必须是 0、3、4 或 5 张");
}

function validateKnownCards(holeCards: [Card, Card], board: Card[]) {
  const known = [...holeCards, ...board];
  if (new Set(known).size !== known.length) throw new Error("底牌和公共牌不能重复");
  const deck = new Set(createDeck());
  if (known.some((card) => !deck.has(card))) throw new Error("存在无效牌面");
}

function fiveCardHands(cards: Card[]): EvaluatedHand[] {
  const hands: EvaluatedHand[] = [];
  for (let a = 0; a < cards.length - 4; a += 1) {
    for (let b = a + 1; b < cards.length - 3; b += 1) {
      for (let c = b + 1; c < cards.length - 2; c += 1) {
        for (let d = c + 1; d < cards.length - 1; d += 1) {
          for (let e = d + 1; e < cards.length; e += 1) {
            hands.push(evaluateFive([cards[a], cards[b], cards[c], cards[d], cards[e]]));
          }
        }
      }
    }
  }
  return hands;
}

function holeContributes(hand: EvaluatedHand, holeCards: [Card, Card]): boolean {
  const holeSet = new Set<Card>(holeCards);
  const usedHoleCards = hand.cards.filter((card) => holeSet.has(card));
  if (usedHoleCards.length === 0 || hand.category === 0) return false;
  if ([4, 5, 8].includes(hand.category)) return true;

  const rankCounts = new Map<Rank, number>();
  for (const card of hand.cards) {
    const rank = card[0] as Rank;
    rankCounts.set(rank, (rankCounts.get(rank) ?? 0) + 1);
  }
  if (hand.category === 7) return usedHoleCards.some((card) => rankCounts.get(card[0] as Rank) === 4);
  if (hand.category === 6) return usedHoleCards.some((card) => (rankCounts.get(card[0] as Rank) ?? 0) >= 2);
  if (hand.category === 3) return usedHoleCards.some((card) => rankCounts.get(card[0] as Rank) === 3);
  return usedHoleCards.some((card) => rankCounts.get(card[0] as Rank) === 2);
}

function labelsForHand(hand: EvaluatedHand): string[] {
  if (hand.category === 8) return ["同花顺", "同花", "顺子"];
  return [hand.label === "皇家同花顺" ? "同花顺" : hand.label];
}

function personalImprovement(holeCards: [Card, Card], board: Card[], currentCategory: number) {
  const cards = [...holeCards, ...board];
  const best = evaluateBest(cards);
  if (best.category <= currentCategory) return null;

  const combinations = fiveCardHands(cards);
  const bestIsPersonal = combinations.some((hand) => compareHands(hand, best) === 0 && holeContributes(hand, holeCards));
  if (!bestIsPersonal) return null;

  const labels = new Set<string>();
  for (const hand of combinations) {
    if (hand.category > currentCategory && holeContributes(hand, holeCards)) {
      for (const label of labelsForHand(hand)) labels.add(label);
    }
  }
  return { best, labels };
}

function sortCards(cards: Iterable<Card>): Card[] {
  return [...cards].sort((left, right) => {
    const rankDifference = rankOrder.indexOf(right[0] as Rank) - rankOrder.indexOf(left[0] as Rank);
    return rankDifference || left[1].localeCompare(right[1]);
  });
}

function emptyAnalysis(stage: OutsAnalysis["stage"], unknownCardCount: number): OutsAnalysis {
  return {
    stage,
    currentHandLabel: null,
    outs: [],
    categories: [],
    overlapCards: [],
    nextCardProbability: null,
    byRiverProbability: null,
    backdoorProbability: null,
    unknownCardCount,
    exactRunoutCount: 0,
    warnings: [],
  };
}

export function analyzeOuts(input: OutsInput): OutsAnalysis {
  const holeCards: [Card, Card] = [input.holeCards[0], input.holeCards[1]];
  const board = [...input.board];
  const stage = stageForBoard(board);
  validateKnownCards(holeCards, board);
  const known = new Set<Card>([...holeCards, ...board]);
  const unknown = createDeck().filter((card) => !known.has(card));

  if (stage === "preflop") return emptyAnalysis(stage, unknown.length);

  const current = evaluateBest([...holeCards, ...board]);
  if (stage === "river") return { ...emptyAnalysis(stage, unknown.length), currentHandLabel: current.label };

  const outReasons = new Map<Card, Set<string>>();
  for (const card of unknown) {
    const improvement = personalImprovement(holeCards, [...board, card], current.category);
    if (improvement) outReasons.set(card, improvement.labels);
  }

  const outs = sortCards(outReasons.keys());
  const categories = categoryOrder.flatMap((label) => {
    const cards = sortCards([...outReasons].filter(([, labels]) => labels.has(label)).map(([card]) => card));
    return cards.length > 0 ? [{ label, cards }] : [];
  });
  const overlapCards = sortCards([...outReasons].filter(([, labels]) => labels.size > 1).map(([card]) => card));
  const outSet = new Set(outs);
  const nextCardProbability = outs.length / unknown.length;

  let byRiverProbability = nextCardProbability;
  let backdoorProbability: number | null = null;
  let exactRunoutCount = unknown.length;
  if (stage === "flop") {
    let improvedRunouts = 0;
    let backdoorRunouts = 0;
    exactRunoutCount = (unknown.length * (unknown.length - 1)) / 2;
    for (let first = 0; first < unknown.length - 1; first += 1) {
      for (let second = first + 1; second < unknown.length; second += 1) {
        if (personalImprovement(holeCards, [...board, unknown[first], unknown[second]], current.category)) {
          improvedRunouts += 1;
          if (!outSet.has(unknown[first]) && !outSet.has(unknown[second])) backdoorRunouts += 1;
        }
      }
    }
    byRiverProbability = improvedRunouts / exactRunoutCount;
    backdoorProbability = backdoorRunouts / exactRunoutCount;
  }

  const warnings = ["Outs 只表示你的牌型得到提升，不代表一定获胜。"];
  const boardRanks = board.map((card) => card[0]);
  if (new Set(boardRanks).size < boardRanks.length) warnings.push("公共牌已配对，部分成牌仍可能遇到葫芦或四条。");
  if (categories.some((category) => category.label === "同花")) warnings.push("同花成牌不一定是最大同花。");
  if (categories.some((category) => category.label === "顺子")) warnings.push("顺子成牌不一定是最大顺子。");

  return {
    stage,
    currentHandLabel: current.label,
    outs,
    categories,
    overlapCards,
    nextCardProbability,
    byRiverProbability,
    backdoorProbability,
    unknownCardCount: unknown.length,
    exactRunoutCount,
    warnings,
  };
}
