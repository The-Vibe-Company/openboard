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

test("an OIDC principal with an audience is displayed with --audience after its issuer", () => {
  expect(
    principalFlags({
      kind: "oidc",
      issuer: "https://login.example.com/tenant/v2.0",
      claims: { sub: "app-1" },
      audience: "api://board",
    }),
  ).toBe("--oidc https://login.example.com/tenant/v2.0 --audience api://board --claim sub=app-1");
});
