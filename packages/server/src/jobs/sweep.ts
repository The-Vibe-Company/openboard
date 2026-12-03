import type { PlatformView } from "@openboard/ports";
import type { Deps } from "../deps.ts";
import { errorMessage } from "../log.ts";

const sweepInterval = 60_000;

/** Opportunistic maintenance follows job and request activity. */
export function sweepOnActivity(platform: Pick<PlatformView, "sweepExpired">, deps: Deps) {
  let nextSweep = Number.NEGATIVE_INFINITY;
  let nextRequestSweep = deps.now() + sweepInterval;
  return async (fromRequest = false) => {
    const now = deps.now();
    if (now < (fromRequest ? nextRequestSweep : nextSweep)) return;
    nextRequestSweep = now + sweepInterval;
    if (!fromRequest) nextSweep = nextRequestSweep;
    try {
      // HTTP traffic can outlive the job queue. Keep its maintenance to the rate and job tables.
      await platform.sweepExpired(now, fromRequest ? "rates-and-jobs" : undefined);
    } catch (error) {
      deps.log.error("operational retention sweep failed", { error: errorMessage(error) });
    }
  };
}
