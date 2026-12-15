import { BoardError } from "@openboard/contract";

const defaults: CountQuotas = Object.freeze({ boards: 10, members: 50, connections: 100, webhooks: 20, inbound: 20 });

export type CountQuotas = Readonly<Record<"boards" | "members" | "connections" | "webhooks" | "inbound", number>>;
export type CountQuota = keyof CountQuotas;
export type QuotaOutcome = { readonly quota: number };

export function countQuotas(overrides: Partial<CountQuotas> = {}): CountQuotas {
  return { ...defaults, ...overrides };
}

export function countQuotaError(reason: CountQuota, limit: number): BoardError {
  const scope =
    reason === "connections" || reason === "webhooks" || reason === "inbound" ? "per board" : "per organization";
  const next = reason === "webhooks" ? "Delete a webhook to make room." : "Ask an instance operator to raise it.";
  return new BoardError("quota_exceeded", `the ${reason} quota has been reached`, {
    reason,
    hint: `The limit is ${limit} ${reason} ${scope}. ${next}`,
  });
}

export type OrgQuotaOverrides = Partial<
  CountQuotas & { readonly storedBytes: number; readonly eventsPerBoardPerDay: number }
>;

export function storedBytesLimit(overrides: OrgQuotaOverrides): number {
  return overrides.storedBytes ?? 1_000_000_000;
}

/** Uploads leave the final percent of the common budget available for text. */
export function storageHeadroom(used: number, limit: number) {
  const remainingBytes = Math.max(0, limit - used);
  return { remainingBytes, uploadBytesRemaining: Math.max(0, remainingBytes - Math.floor(limit / 100)) };
}

export function checkAttachmentBytes(used: number, delta: number, limit: number): void {
  const { remainingBytes, uploadBytesRemaining } = storageHeadroom(used, limit);
  if (!remainingBytes) checkStoredBytes(used, delta, limit);
  if (delta > uploadBytesRemaining) {
    throw new BoardError("quota_exceeded", "the attachment storage allowance has been reached", {
      reason: "stored_bytes",
      hint: `Of ${limit} stored bytes, ${uploadBytesRemaining} remain for uploads and ${remainingBytes} for text. Try a reply without files or ask an operator to raise the limit.`,
    });
  }
}

export function checkStoredBytes(used: number, delta: number, limit: number): void {
  if (delta > 0 && used + delta > limit) {
    throw new BoardError("quota_exceeded", "the stored bytes quota has been reached", {
      reason: "stored_bytes",
      hint: `The limit is ${limit} stored bytes per organization. Ask an instance operator to check attachment compression or raise the limit.`,
    });
  }
}

const UTC_DAY_MS = 86_400_000;

export function dailyEventWindow(now: number) {
  const day = Math.floor(now / UTC_DAY_MS) * UTC_DAY_MS;
  return { day, nextDay: day + UTC_DAY_MS };
}

export function dailyEventsLimit(overrides: OrgQuotaOverrides): number {
  return overrides.eventsPerBoardPerDay ?? 100_000;
}

export function checkDailyEvents(count: number, added: number, limit: number, retryAt: number, now: number): void {
  if (count + added > limit) {
    throw new BoardError("quota_exceeded", "the board's daily event quota has been reached", {
      reason: "daily_events",
      next: [{ kind: "wait", seconds: Math.ceil((retryAt - now) / 1000) }],
    });
  }
}
