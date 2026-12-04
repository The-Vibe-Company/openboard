import { expect, test } from "bun:test";
import { channelTree } from "../src/components/channel-tree.ts";
import { fuzzyChannels } from "../src/components/CommandPalette-match.ts";

test("compacts virtual prefixes, bubbles descendant state and keeps real parent channels", () => {
  const channels = [{ path: "teams/web" }, { path: "teams/web/deploys", lastIndex: 3 }, { path: "teams/web/reviews" }];
  const [group] = channelTree(channels, { "teams/web/deploys": 2 }, "teams/web/reviews");
  expect(group).toMatchObject({ label: "teams/web", channel: channels[0], hasUnreadDescendant: true, active: true });
  expect(group?.children.map(({ label }) => label)).toEqual(["deploys", "reviews"]);
  expect(channelTree(channels, { "teams/web/deploys": 3 }, "teams/web/reviews")[0]?.hasUnreadDescendant).toBe(false);
});

test("an unread real parent with read children has no unread descendant", () => {
  const parent = { path: "teams/web", lastIndex: 2 };
  const child = { path: "teams/web/deploys", lastIndex: 3 };
  const [group] = channelTree([parent, child], { "teams/web/deploys": 3 }, "general");
  expect(group).toMatchObject({ channel: parent, hasUnreadDescendant: false, children: [{ channel: child }] });
});

test("ranks exact paths before subsequences and searches past the initial results", () => {
  const channels = Array.from({ length: 20 }, (_, i) => ({ path: `channel-${i}` }));
  const deploys = { path: "teams/web/deploys" };
  const exact = { path: "twd" };
  expect(fuzzyChannels([...channels, deploys, exact], " TWD ")).toEqual([exact, deploys]);
});
