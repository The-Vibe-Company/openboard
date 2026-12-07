import { BoardError, type CanInput, deleteChannel } from "@openboard/contract";
import type { GrantRevoked } from "@openboard/core";
import { canReadChannel, keepInsideCan } from "../../auth/access.ts";
import { currentAuthority } from "../grants/authority.ts";
import { refuseGrantLockout } from "../grants/lockout.ts";
import type { Handler } from "../index.ts";

export const deleteChannelHandler: Handler<typeof deleteChannel> = async (ctx, { path, force }) => {
  ctx.debitWrite();
  return ctx.board.write(
    async (writer) => {
      const { by } = await currentAuthority(ctx.by, writer, "revoking", ctx.now);
      await keepInsideCan(deleteChannel, { path }, by, writer);
      if (!(await writer.channel(path))) throw new BoardError("channel_not_found", `No channel named ${path}.`);

      const dependents = await writer.channelDependents(path);
      if (dependents.length > 0) {
        const readable = dependents.filter(({ channel }) => canReadChannel(by, channel)).map(({ id }) => id);
        throw new BoardError("channel_has_dependents", `Tasks in other channels depend on tasks in ${path}.`, {
          hint: readable.length
            ? `Remove dependencies from task IDs ${readable.join(", ")} before deleting the channel.`
            : "Ask a board manager to remove dependencies from tasks in channels you cannot read.",
        });
      }
      const counts = await writer.channelContents(path);
      const { messages, tasks, schedules } = counts;
      if (force !== true && (messages > 0 || tasks > 0 || schedules > 0)) {
        throw new BoardError(
          "channel_not_empty",
          `Channel ${path} contains ${messages} messages, ${tasks} tasks and ${schedules} pending schedules.`,
          { next: [{ kind: "run", argv: ["ob", "channels", "delete", path, "--force"] }] },
        );
      }

      const keepGrant = ({ can }: { can: CanInput }) => !Object.hasOwn(can, path) || Object.keys(can).length !== 1;
      const revoking = (await writer.listGrants()).filter((grant) => !keepGrant(grant));
      if (revoking.length > 0) {
        await refuseGrantLockout(by, writer, "revoking", { [path]: [] }, undefined, ctx.now, keepGrant);
      }
      const { actor, principal } = by;
      const common = { at: ctx.now(), actor, principal, thread: null, message: null, visibility: 2 } as const;
      const head = writer.head;
      const revoked = revoking.map(
        ({ id }, index): GrantRevoked => ({
          ...common,
          id: head + index + 1,
          type: "ob.grant.revoked",
          channel: null,
          payload: { grant: id },
        }),
      );
      const payload = { path, ...counts };
      await writer.append([
        ...revoked,
        { ...common, id: head + revoked.length + 1, channel: path, type: "ob.channel.deleted", payload },
      ]);
      return { ...payload, deleted: true };
    },
    undefined,
    path,
  );
};
