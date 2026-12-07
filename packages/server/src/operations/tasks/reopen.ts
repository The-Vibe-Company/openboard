import type { reopenTask } from "@openboard/contract";
import { agents, decideReopenTask, grants, parseId } from "@openboard/core";
import { canListMentionActors, unrestrictedLocalOwner, withoutMentionDetails } from "../../auth/access.ts";
import { authorOf } from "../../auth/author.ts";
import { callerCan } from "../../deps.ts";
import { activeChannel } from "../channels/archive.ts";
import type { Handler } from "../index.ts";

export const reopenTaskHandler: Handler<typeof reopenTask> = (ctx, input) => {
  const position = parseId(input.id);
  return ctx.board.write(
    async (writer) => {
      const target = position === null ? null : await writer.message(position);
      await activeChannel(writer, target?.channel);
      const channelPermissions = target ? agents.allowedAt(ctx.by[callerCan] ?? {}, target.channel) : [];
      const permissions = unrestrictedLocalOwner(ctx.by) ? grants.PERMISSIONS : channelPermissions;
      const { events, task, outcome } = decideReopenTask(
        { head: writer.head, actor: writer.actor, target },
        input.id,
        { by: ctx.by, author: authorOf(ctx.by), now: ctx.now() },
        permissions,
      );
      if (events.length > 0) {
        ctx.debitWrite();
        await writer.append(events);
      }
      return {
        outcome,
        task: canListMentionActors(ctx.by) ? task : { ...withoutMentionDetails(task), task: task.task },
      };
    },
    ctx.by.actor,
    position,
  );
};
