import { expect, test } from "bun:test";
import { validateTaskSearch } from "../src/components/TaskStateFilters.tsx";

test("recovers exact text for coerced names and repeated labels", () => {
  expect(
    validateTaskSearch(
      { owner: 100000, for: false, label: ["a", "1e5", 123] },
      "?owner=1e5&for=false&label=a&label=1e5&label=123",
    ),
  ).toMatchObject({ owner: "1e5", for: "false", label: ["a", "1e5", "123"] });
  expect(validateTaskSearch({ owner: true, for: 123 }, "?owner=true&for=123")).toMatchObject({
    owner: "true",
    for: "123",
  });
});

test("preserves router-serialized label arrays", () => {
  expect(validateTaskSearch({ label: ["1e5"] }, '?label=["1e5"]')).toMatchObject({ label: ["1e5"] });
});

test("falls back to the new search values during navigation", () => {
  expect(validateTaskSearch({ owner: 12, for: false, label: [4] }, "?owner=1e5&for=true&label=4e2")).toMatchObject({
    owner: "12",
    for: "false",
    label: ["4"],
  });
});
