import { describe, expect, it } from "vitest";
import { getConstrainedSeatPositions, getEvenTableAngles, orderPlayersForViewer, rectangleOverlapArea } from "./table-layout";

describe("table layout", () => {
  it("anchors the viewer at the bottom and proceeds clockwise", () => {
    const angles = getEvenTableAngles(6);
    expect(angles[0]).toBeCloseTo(Math.PI / 2, 8);
    expect(Math.cos(angles[1])).toBeGreaterThan(0);
  });

  it("places two players on opposite sides", () => {
    const angles = getEvenTableAngles(2);
    expect(angles[1]).toBeCloseTo(-Math.PI / 2, 3);
  });

  it("returns one distinct position per player through a full 12-player table", () => {
    for (let count = 2; count <= 12; count += 1) {
      const angles = getEvenTableAngles(count);
      expect(angles).toHaveLength(count);
      expect(new Set(angles.map((angle) => angle.toFixed(5))).size).toBe(count);
    }
  });

  it("rotates logical seats around the current viewer without changing their order", () => {
    const players = [
      { id: "c", seat: 8 },
      { id: "a", seat: 1 },
      { id: "b", seat: 4 },
    ];
    expect(orderPlayersForViewer(players, "b").map((player) => player.id)).toEqual(["b", "c", "a"]);
    expect(orderPlayersForViewer(players, "missing").map((player) => player.id)).toEqual(["a", "b", "c"]);
  });

  it("rejects unsupported table sizes", () => {
    expect(() => getEvenTableAngles(0)).toThrow(RangeError);
    expect(() => getEvenTableAngles(13)).toThrow(RangeError);
  });

  it.each([2, 6, 9, 12])("keeps %i mobile identity cards inside the stage", (count) => {
    const angles = getEvenTableAngles(count);
    const sizes = angles.map(() => ({ width: 76, height: 40 }));
    const positions = getConstrainedSeatPositions({
      stage: { width: 640, height: 280 },
      felt: { x: 95, y: 30.24, width: 450, height: 219.52 },
      angles,
      seatSizes: sizes,
      cardSize: { width: 52, height: 34 },
    });
    positions.forEach((position, index) => {
      expect(position.x - sizes[index].width / 2).toBeGreaterThanOrEqual(8);
      expect(position.x + sizes[index].width / 2).toBeLessThanOrEqual(632);
      expect(position.y - sizes[index].height / 2).toBeGreaterThanOrEqual(8);
      expect(position.y + sizes[index].height / 2).toBeLessThanOrEqual(272);
    });
  });

  it.each([2, 6, 9, 12])("moves %i mobile identity cards away from their own hole cards", (count) => {
    const angles = getEvenTableAngles(count);
    const sizes = angles.map(() => ({ width: 76, height: 40 }));
    const stage = { width: 640, height: 280 };
    const felt = { x: 95, y: 30.24, width: 450, height: 219.52 };
    const cardSize = { width: 52, height: 34 };
    const positions = getConstrainedSeatPositions({ stage, felt, angles, seatSizes: sizes, cardSize });
    positions.forEach((position, index) => {
      const seatRect = { x: position.x - 38, y: position.y - 20, width: 76, height: 40 };
      const cardCenter = {
        x: felt.x + felt.width / 2 + Math.cos(angles[index]) * felt.width * 0.44,
        y: felt.y + felt.height / 2 + Math.sin(angles[index]) * felt.height * 0.44,
      };
      const cardRect = { x: cardCenter.x - 26, y: cardCenter.y - 17, width: 52, height: 34 };
      expect(rectangleOverlapArea(seatRect, cardRect)).toBe(0);
    });
  });

  it("rejects mismatched constrained layout inputs", () => {
    expect(() => getConstrainedSeatPositions({
      stage: { width: 640, height: 280 },
      felt: { x: 95, y: 30, width: 450, height: 220 },
      angles: getEvenTableAngles(2),
      seatSizes: [{ width: 76, height: 40 }],
    })).toThrow(RangeError);
  });
});
