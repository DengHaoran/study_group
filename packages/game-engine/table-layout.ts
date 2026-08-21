const FULL_TURN = Math.PI * 2;
const BOTTOM_ANGLE = Math.PI / 2;
const ELLIPSE_ASPECT_RATIO = 2.05;
const ARC_SAMPLES = 2_048;

const angleCache = new Map<number, readonly number[]>();

/**
 * Returns clockwise angles whose positions are equally spaced by distance along
 * the edge of the table. The first position is always the bottom of the table.
 */
export function getEvenTableAngles(count: number): readonly number[] {
  if (!Number.isInteger(count) || count < 1 || count > 12) {
    throw new RangeError("Table layout supports between 1 and 12 players.");
  }

  const cached = angleCache.get(count);
  if (cached) return cached;

  const samples: Array<{ angle: number; distance: number }> = [{ angle: BOTTOM_ANGLE, distance: 0 }];
  let totalDistance = 0;
  let previousX = 0;
  let previousY = 1;

  for (let index = 1; index <= ARC_SAMPLES; index += 1) {
    const angle = BOTTOM_ANGLE - (index / ARC_SAMPLES) * FULL_TURN;
    const x = Math.cos(angle) * ELLIPSE_ASPECT_RATIO;
    const y = Math.sin(angle);
    totalDistance += Math.hypot(x - previousX, y - previousY);
    samples.push({ angle, distance: totalDistance });
    previousX = x;
    previousY = y;
  }

  const angles = Array.from({ length: count }, (_, position) => {
    const targetDistance = (totalDistance * position) / count;
    let lower = 0;
    let upper = samples.length - 1;
    while (lower < upper) {
      const middle = Math.floor((lower + upper) / 2);
      if (samples[middle].distance < targetDistance) lower = middle + 1;
      else upper = middle;
    }
    const after = samples[lower];
    const before = samples[Math.max(0, lower - 1)];
    const segment = after.distance - before.distance;
    const ratio = segment === 0 ? 0 : (targetDistance - before.distance) / segment;
    return before.angle + (after.angle - before.angle) * ratio;
  });

  angleCache.set(count, angles);
  return angles;
}

/** Sorts by logical seat and rotates the list so each viewer sees themself at the bottom. */
export function orderPlayersForViewer<T extends { id: string; seat: number }>(players: readonly T[], viewerId: string): T[] {
  const ordered = [...players].sort((left, right) => left.seat - right.seat);
  const viewerIndex = ordered.findIndex((player) => player.id === viewerId);
  if (viewerIndex <= 0) return ordered;
  return [...ordered.slice(viewerIndex), ...ordered.slice(0, viewerIndex)];
}

export interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutSize {
  width: number;
  height: number;
}

export interface ConstrainedSeatPosition {
  x: number;
  y: number;
}

export interface ConstrainedSeatLayoutInput {
  stage: LayoutSize;
  felt: LayoutRect;
  angles: readonly number[];
  seatSizes: readonly LayoutSize[];
  safetyInset?: number;
  tableGap?: number;
  cardSize?: LayoutSize;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function centeredRect(center: ConstrainedSeatPosition, size: LayoutSize): LayoutRect {
  return { x: center.x - size.width / 2, y: center.y - size.height / 2, width: size.width, height: size.height };
}

export function rectangleOverlapArea(left: LayoutRect, right: LayoutRect) {
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x));
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y));
  return width * height;
}

/**
 * Places identity cards outside the oval whenever possible, while keeping every
 * card inside the surrounding stage. If the outer margin is tight, candidates
 * slide along the table edge to avoid the hole-card track before moving inward.
 */
export function getConstrainedSeatPositions(input: ConstrainedSeatLayoutInput): ConstrainedSeatPosition[] {
  if (input.angles.length !== input.seatSizes.length || input.angles.length === 0) {
    throw new RangeError("Seat angles and sizes must have the same non-zero length.");
  }

  const inset = input.safetyInset ?? 8;
  const gap = input.tableGap ?? 8;
  const cardSize = input.cardSize ?? { width: 66, height: 46 };
  const center = { x: input.felt.x + input.felt.width / 2, y: input.felt.y + input.felt.height / 2 };
  const radiusX = input.felt.width / 2;
  const radiusY = input.felt.height / 2;
  const cardRects = input.angles.map((angle) => centeredRect({
    x: center.x + Math.cos(angle) * input.felt.width * 0.44,
    y: center.y + Math.sin(angle) * input.felt.height * 0.44,
  }, cardSize));
  const placedRects: LayoutRect[] = [];

  return input.angles.map((angle, index) => {
    const size = input.seatSizes[index];
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const boundary = { x: center.x + cosine * radiusX, y: center.y + sine * radiusY };
    const rawNormalX = cosine / radiusX;
    const rawNormalY = sine / radiusY;
    const normalLength = Math.hypot(rawNormalX, rawNormalY) || 1;
    const normal = { x: rawNormalX / normalLength, y: rawNormalY / normalLength };
    const tangent = { x: -normal.y, y: normal.x };
    const support = Math.abs(normal.x) * size.width / 2 + Math.abs(normal.y) * size.height / 2;
    const preferred = {
      x: boundary.x + normal.x * (support + gap),
      y: boundary.y + normal.y * (support + gap),
    };
    const maximumOffset = Math.max(input.stage.width, input.stage.height) * 0.3;
    const offsets = [0];
    for (let offset = 8; offset <= maximumOffset; offset += 8) offsets.push(offset, -offset);

    let bestPosition: ConstrainedSeatPosition | null = null;
    let bestRect: LayoutRect | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const offset of offsets) {
      const candidate = {
        x: clamp(preferred.x + tangent.x * offset, inset + size.width / 2, input.stage.width - inset - size.width / 2),
        y: clamp(preferred.y + tangent.y * offset, inset + size.height / 2, input.stage.height - inset - size.height / 2),
      };
      const rect = centeredRect(candidate, size);
      const ownCardsOverlap = rectangleOverlapArea(rect, cardRects[index]);
      const allCardsOverlap = cardRects.reduce((sum, cardRect) => sum + rectangleOverlapArea(rect, cardRect), 0);
      const playerOverlap = placedRects.reduce((sum, playerRect) => sum + rectangleOverlapArea(rect, playerRect), 0);
      const outwardDistance = (candidate.x - boundary.x) * normal.x + (candidate.y - boundary.y) * normal.y;
      const tablePenetration = Math.max(0, support + gap - outwardDistance);
      const score = ownCardsOverlap * 1_000_000
        + allCardsOverlap * 5_000
        + playerOverlap * 20_000
        + tablePenetration * tablePenetration * 35
        + Math.abs(offset) * 0.25;
      if (score < bestScore) {
        bestScore = score;
        bestPosition = candidate;
        bestRect = rect;
      }
      if (ownCardsOverlap === 0 && allCardsOverlap === 0 && playerOverlap === 0 && tablePenetration === 0) break;
    }

    if (!bestPosition || !bestRect) throw new Error("Unable to place seat inside the table stage.");
    placedRects.push(bestRect);
    return bestPosition;
  });
}
