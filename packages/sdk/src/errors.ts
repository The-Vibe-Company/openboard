import { BoardError as ContractBoardError } from "@openboard/contract";

export type BoardError = ContractBoardError & {
  /** Seconds to wait according to the HTTP Retry-After header, if supplied. */
  readonly retryAfter?: number;
};
export const BoardError: new (...args: ConstructorParameters<typeof ContractBoardError>) => BoardError =
  ContractBoardError;

export function retryAfterSeconds(value: string | null, now: () => number): number | undefined {
  if (!value || !/^(?:\d+$|[a-z])/i.test(value)) return undefined;
  const seconds = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - now()) / 1000;
  return Number.isFinite(seconds) ? Math.max(0, seconds) : undefined;
}

// The contract constrains server-side statuses. An SDK error records the actual HTTP response.
export class ResponseError extends ContractBoardError {
  override readonly status: number;
  readonly retryAfter?: number;

  constructor(response: Response, now: () => number, ...args: ConstructorParameters<typeof BoardError>) {
    super(...args);
    this.status = response.status;
    const retryAfter = retryAfterSeconds(response.headers.get("retry-after"), now);
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
  }
}
