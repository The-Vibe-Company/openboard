import { completeTask, BoardError as LocalError, type NextStep } from "@openboard/contract";
import type { Client } from "@the-vibe-company/openboard";
import { withClaimStorage } from "../../claims.ts";
import { type CommandContext, Misuse } from "../index.ts";
import { saveTaskClaim } from "./claim.ts";

export async function runCompleteTask(
  ctx: CommandContext,
  {
    id,
    result,
    claim,
  }: {
    id: string;
    result?: string;
    claim?: boolean;
  },
): Promise<number> {
  const { maxLength } = completeTask.input.body.properties.result;
  if (result !== undefined && maxLength !== undefined && [...result].length > maxLength) {
    throw new Misuse(`result must be at most ${maxLength} characters. Post longer details as a reply to the task`);
  }
  const settle = () =>
    runSettleTask(ctx, id, "completed", (proof) => ctx.client.completeTask({ id, result, ...proof }), claim);
  if (!claim) return settle();
  const { BoardError } = await import("@the-vibe-company/openboard");
  try {
    return await settle();
  } catch (error) {
    if (!(error instanceof BoardError) || error.code !== "claim_lost") throw error;
  }

  await saveTaskClaim(ctx, async () => {
    try {
      return await ctx.client.claimTask({ id });
    } catch (error) {
      if (!(error instanceof BoardError) || error.code !== "task_blocked") throw error;
      await ctx.client.unblockTask({ id });
      return ctx.client.claimTask({ id });
    }
  });
  return settle();
}

type CompletionOutcome = { answer: Awaited<ReturnType<Client["completeTask"]>> } | { error: LocalError };

type ClaimProof = Pick<Parameters<Client["completeTask"]>[0], "epoch" | "token">;

export async function runSettleTask(
  ctx: CommandContext,
  id: string,
  verb: "completed" | "released" | "failed",
  invoke: (proof: ClaimProof) => ReturnType<Client["completeTask"]>,
  acquiring?: boolean,
): Promise<number> {
  const { actor } = await ctx.client.getMe({});
  const { BoardError } = await import("@the-vibe-company/openboard");
  const key = { boardUrl: ctx.boardUrl, actor, id };
  const outcome = await withClaimStorage<CompletionOutcome | null>(ctx.home, async (read) => {
    const claim = read(key);
    if (!claim) return { result: null };
    const { epoch, token } = claim;
    const entry = { key, claim: null };
    try {
      const answer = await invoke({ epoch, token });
      return { result: { answer }, entry };
    } catch (error) {
      if (!(error instanceof BoardError) || error.code !== "claim_lost") throw error;
      return { result: { error }, entry };
    }
  });
  if (!outcome) {
    const message = `No saved claim for #${id}.`;
    if (acquiring) throw new BoardError("claim_lost", message);
    throw await claimDiagnostic(ctx, id, new BoardError("claim_lost", message));
  }
  if ("error" in outcome) throw acquiring ? outcome.error : await claimDiagnostic(ctx, id, outcome.error);
  const { answer } = outcome;
  ctx.output.out(ctx.json ? JSON.stringify(answer, null, 2) : `${verb} ${answer.task.id}`);
  return 0;
}

export async function claimDiagnostic(ctx: CommandContext, id: string, error: LocalError) {
  const thread = await ctx.client
    .readThread({ id, limit: 1 }, { signal: ctx.timeoutSignal(2000) })
    .catch(() => undefined);
  const task = thread?.message?.task;
  if (!task) return error;
  const argv = ["ob", "read", id];
  if (ctx.profile) argv.push("--as", ctx.profile);
  if (ctx.urlOverride) argv.push("--url", ctx.urlOverride);
  const read: NextStep = { kind: "run", argv };
  const hint =
    task.state === "blocked"
      ? "The task is blocked. Ask the owner to unblock it before claiming."
      : task.state === "waiting"
        ? "The task is waiting for its prerequisites. Inspect the task for details."
        : ["completed", "failed", "canceled"].includes(task.state)
          ? `The task is already ${task.state}.`
          : undefined;
  if (!hint) return error;
  const message = error.message.startsWith("No saved claim") ? error.message : `No active claim for #${id}.`;
  return new LocalError("claim_lost", message, { hint, next: [read] });
}
