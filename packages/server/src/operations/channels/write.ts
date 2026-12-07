import { BoardError, type Operation } from "@openboard/contract";
import { narrowCan, resolveRankedCan, withinPin } from "@openboard/core";
import type { BoardWriter } from "@openboard/ports";
import { keepInsideCan, unrestrictedLocalOwner } from "../../auth/access.ts";
import { holdsToken } from "../../auth/tokens.ts";
import { agentOf, callerCan, tokenHashOf } from "../../deps.ts";
import { currentAuthority } from "../grants/authority.ts";
import type { BoardContext } from "../index.ts";

async function currentWriter(ctx: BoardContext, writer: BoardWriter) {
  const agent = ctx.by[agentOf];
  if (!agent) return (await currentAuthority(ctx.by, writer, "creating", ctx.now)).by;
  const record = await writer.agent(agent);
  const hash = ctx.by[tokenHashOf];
  if (!record || !hash || !holdsToken(record, hash, ctx.now())) {
    throw new BoardError("unauthorized", "the channel writer's credential is no longer active");
  }
  const active = withinPin(resolveRankedCan(record.grantCans), record.agent.can);
  return { ...ctx.by, [callerCan]: narrowCan(active, ctx.by[callerCan] ?? {}) };
}

export async function channelWriteContext(
  ctx: BoardContext,
  writer: BoardWriter,
  path: string | undefined,
  operation: Pick<Operation, "access">,
  input: unknown,
  extraReferences: number | boolean = false,
) {
  // A queued write may have lost access to its channel or to references in another channel.
  const { attachments, needs } = input as { attachments?: readonly unknown[]; needs?: readonly unknown[] };
  const references = extraReferences || attachments?.length || needs?.length;
  if (
    !unrestrictedLocalOwner(ctx.by) &&
    (references || (path !== undefined && (await writer.channelWasDeleted(path))))
  ) {
    const by = await currentWriter(ctx, writer);
    await keepInsideCan(operation, input, by, writer);
    return { ...ctx, by };
  }
  return ctx;
}
