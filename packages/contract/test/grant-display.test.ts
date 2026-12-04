import { expect, test } from "bun:test";
import { principalFlags } from "../src/grant-display.ts";

test("a numeric repository principal is displayed as reusable grant flags", () => {
  expect(
    principalFlags({
      kind: "github",
      repository: "#123456",
      repositoryId: "123456",
      workflow: ".github/workflows/ci.yml",
      event: "push",
    }),
  ).toBe("--github 123456 --workflow ci.yml --event push");
});
