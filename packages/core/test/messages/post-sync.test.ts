import { expect, test } from "bun:test";
import { decodeInput, postMessage } from "@openboard/contract";

test("the post contract rejects the retired sync field even when the list is empty", () => {
  const body = { channel: "dev", text: "x", sync: [] };
  expect(() => decodeInput(postMessage, { body })).toThrow(
    expect.objectContaining({ code: "invalid_request", message: "sync: Unexpected property" }),
  );
});
