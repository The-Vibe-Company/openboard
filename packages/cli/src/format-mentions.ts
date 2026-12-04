import type { Mention } from "@openboard/contract";
import type { CommandContext } from "./commands/index.ts";
import { formats, terminalLine } from "./output.ts";

/** Keep stdout usable as a message ID or JSON result. */
export function reportMentions(ctx: CommandContext, answer: { mentions?: readonly Mention[] }): void {
  if (ctx.json) return;
  for (const { written, actor, candidates } of answer.mentions ?? []) {
    if (actor) {
      ctx.output.err(terminalLine(`mentioned ${actor.name} (@${actor.handle})`));
    } else {
      const choices = candidates.map(({ id, handle }) => `@${handle} (@[${id}])`);
      const message = choices.length
        ? `ambiguous mention ${written}; use an actor ID: ${choices.join(" or ")}`
        : `unresolved mention ${written}`;
      ctx.output.err(terminalLine(`warning: ${message}`));
    }
  }
}

/** A newly created task carries its resolution on the root. Converting a thread has no new mentions. */
export async function taskMentions<T extends { task: { mentions?: readonly Mention[] } }>(
  ctx: CommandContext,
  written: Promise<T>,
): Promise<T> {
  const answer = await written;
  reportMentions(ctx, answer.task);
  return answer;
}

export function printDerivedResult(ctx: CommandContext, name: string, answer: unknown, input: Record<string, unknown>) {
  const format = formats[name];
  ctx.output.out(ctx.json || !format ? JSON.stringify(answer, null, 2) : format(answer, input, ctx.now));
  if (name === "postMessage" || name === "editMessage") {
    reportMentions(ctx, answer as Parameters<typeof reportMentions>[1]);
  }
}
