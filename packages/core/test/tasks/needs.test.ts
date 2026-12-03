import { expect, test } from "bun:test";
import { addedNeeds, checkNeedsWalk } from "../../src/tasks/needs.ts";

test("a needs walk allows 500 distinct tasks and rejects more", () => {
  const visited = Array.from({ length: 500 }, (_, index) => index + 2);
  expect(() => checkNeedsWalk(visited, 1)).not.toThrow();
  expect(() => checkNeedsWalk([...visited, 502], 1)).toThrow(expect.objectContaining({ code: "invalid_needs" }));
});

test("a needs walk rejects a path back to the target", () => {
  expect(() => checkNeedsWalk([2, 3, 1], 1)).toThrow(
    expect.objectContaining({ code: "invalid_needs", message: "The new prerequisites would make #1 wait for itself." }),
  );
});

test("only added prerequisites enter a needs walk", () => {
  expect(addedNeeds([2], ["2", "3"])).toEqual([]);
  expect(addedNeeds([2, 4], ["2", "3"])).toEqual([4]);
});
