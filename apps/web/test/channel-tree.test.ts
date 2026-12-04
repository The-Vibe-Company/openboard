import { expect, test } from "bun:test";
import { channelTree } from "../src/components/channel-tree.ts";
import { fuzzyChannels } from "../src/components/CommandPalette-match.ts";

test("compacts virtual prefixes, bubbles descendant state and keeps real parent channels", () => {
  const channels = [{ path: "teams/web" }, { path: "teams/web/deploys", lastIndex: 3 }, { path: "teams/web/reviews" }];
  const [group] = channelTree(channels, { "teams/web/deploys": 2 }, "teams/web/reviews");
  expect(group).toMatchObject({ label: "teams/web", channel: channels[0], unread: true, active: true });
  expect(group?.children.map(({ label }) => label)).toEqual(["deploys", "reviews"]);
  expect(channelTree(channels, { "teams/web/deploys": 3 }, "teams/web/reviews")[0]?.unread).toBe(false);
});

test("ranks exact paths before subsequences and searches past the initial results", () => {
  const channels = Array.from({ length: 20 }, (_, i) => ({ path: `channel-${i}` }));
  const deploys = { path: "teams/web/deploys" };
  const exact = { path: "twd" };
  expect(fuzzyChannels([...channels, deploys, exact], " TWD ")).toEqual([exact, deploys]);
});
