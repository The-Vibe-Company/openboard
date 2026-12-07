import { setTaskNeeds } from "@openboard/contract";
import {
  addedNeeds,
  agents,
  checkNeedsWalk,
  decideTaskNeedsChange,
  grants,
  parseId,
  taskForNeedsChange,
} from "@openboard/core";
import { canListMentionActors, unrestrictedLocalOwner, withoutMentionDetails } from "../../auth/access.ts";
import { authorOf } from "../../auth/author.ts";
import { callerCan } from "../../deps.ts";
import { activeChannel } from "../channels/archive.ts";
import { channelWriteContext } from "../channels/write.ts";
import type { BoardContext, Handler } from "../index.ts";
import { readNeeds } from "../tasks.ts";

function needsReadRules(by: BoardContext["by"]) {
  if (canListMentionActors(by)) return "all";
  return Object.entries(by[callerCan] ?? {}).map(([pattern, given]) => {
    const prefix = pattern.endsWith("/") ? pattern : null;
    const channel = prefix ? prefix.slice(0, -1) : pattern === "*" ? null : pattern;
    return [channel, prefix, grants.withImplied(given).includes("read") ? 1 : 0] as const;
  });
}

export const setTaskNeedsHandler: Handler<typeof setTaskNeeds> = (ctx, input) => {
  const position = parseId(input.id);
  return ctx.board.write(
    async (writer) => {
      const target = position === null ? null : await writer.message(position);
      ctx = await channelWriteContext(ctx, writer, undefined, setTaskNeeds, input);
      await activeChannel(writer, target?.channel);
      const channelPermissions = target ? agents.allowedAt(ctx.by[callerCan] ?? {}, target.channel) : [];
      const permissions = unrestrictedLocalOwner(ctx.by) ? grants.PERMISSIONS : channelPermissions;
      const now = ctx.now();
      const root = taskForNeedsChange(target, input.id, ctx.by, permissions, now);
      const id = Number(root.id);
      const needs = await readNeeds(ctx, writer, input.needs, id);
      const visited = await writer.walkTaskNeeds(addedNeeds(needs.ids, root.task.needs), id, needsReadRules(ctx.by));
      checkNeedsWalk(visited, id);
      const { events, task } = decideTaskNeedsChange(writer, root, needs, {
        by: ctx.by,
        author: authorOf(ctx.by),
        now,
      });
      if (events.length) {
        ctx.debitWrite();
        await writer.append(events);
      }
      return { task: canListMentionActors(ctx.by) ? task : { ...withoutMentionDetails(task), task: task.task } };
    },
    ctx.by.actor,
    position,
  );
};
