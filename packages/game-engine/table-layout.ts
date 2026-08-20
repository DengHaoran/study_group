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
