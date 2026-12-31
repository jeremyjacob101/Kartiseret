import { visiblePosters, posterNeighbors } from "../../src/components/scroller/artworkWindow";
import { describe, expect, it } from "vitest";

describe("artwork scheduling by position", () => {
  it("uses the actual intersection including both partial edges and excluding empty gutters", () => {
    expect(visiblePosters(0, 510, 100, 10, 50)).toEqual({ first: 0, last: 4 });
    expect(visiblePosters(99, 412, 100, 10, 50)).toEqual({ first: 0, last: 5 });
    expect(visiblePosters(100, 410, 100, 10, 50)).toEqual({
      first: 1,
      last: 4,
    });
    expect(visiblePosters(953, 540, 100, 10, 11)).toEqual({
      first: 9,
      last: 10,
    });
  });
  it("adds only 21 moving from 11–15 to 12–16, reuses 6 on the way back, and jumps directly", () => {
    const cache = new Set<number>();
    function visit(first: number, direction: number) {
      const active = Array.from({ length: 5 }, (_, i) => first + i);
      const order = active.concat(
        posterNeighbors(first, first + 4, 100, direction),
      );
      const added = order.filter((i) => !cache.has(i));
      order.forEach((i) => cache.add(i));
      return added;
    }
    expect(visit(11, 1)).toEqual([
      11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 10, 9, 8, 7, 6,
    ]);
    expect(visit(12, 1)).toEqual([21]);
    expect(visit(11, -1)).toEqual([]);
    expect(visit(80, 1)).toEqual([
      80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 79, 78, 77, 76, 75,
    ]);
  });
  it("prepares the reverse side first, stops at real edges, and folds a short loop by ID", () => {
    expect(posterNeighbors(2, 4, 8, -1)).toEqual([1, 0, 5, 6, 7]);
    expect(posterNeighbors(0, 1, 2, 1)).toEqual([]);
    expect(new Set(posterNeighbors(20, 24, 50, 1).map((n) => n % 3))).toEqual(
      new Set([0, 1, 2]),
    );
  });
});
