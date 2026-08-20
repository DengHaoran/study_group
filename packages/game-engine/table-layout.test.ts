import { describe, expect, it } from "vitest";
import { getEvenTableAngles, orderPlayersForViewer } from "./table-layout";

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
});
