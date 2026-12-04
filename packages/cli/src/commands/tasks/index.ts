import type { Handwritten } from "../reference/types.ts";

export const runReference: Handwritten = {
  summary:
    "Run a command with BOARD_TASK set, renew its lease, and settle the task when it exits. With terminal input or on Windows, signals are forwarded to the direct child.",
  operations: ["claimTask", "claimNextTask", "renewTask", "completeTask", "failTask", "releaseTask", "readThread"],
  tools: [],
  example: "ob tasks run 812 --result 'checks passed' -- npm test",
  options: {
    ready: "Claim the next ready task in this channel or subtree.",
    label: "Match an exact root label as key=value. Repeatable with --ready.",
    wait: "Wait up to 5m for a ready task. Use seconds or a duration such as 30s.",
    json: "Print the task outcome as JSON and send the child command's output to stderr.",
  },
  errors: ["not_found"],
};
