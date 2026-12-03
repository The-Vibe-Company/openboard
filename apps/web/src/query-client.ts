import { QueryClient } from "@tanstack/react-query";

type Board = { org: string; board: string };
const DEFAULT_STALE_MS = 30_000;
const healthyStreams = new Map<string, Set<symbol>>();

export function markBoardLiveHealth({ org, board }: Board, token: symbol, healthy: boolean): void {
  const key = `${org}/${board}`;
  let active = healthyStreams.get(key);
  if (healthy) {
    if (!active) {
      active = new Set();
      healthyStreams.set(key, active);
    }
    active.add(token);
  } else if (active) {
    active.delete(token);
    if (active.size === 0) healthyStreams.delete(key);
  }
}

export function isBoardLiveHealthy({ org, board }: Board): boolean {
  return (healthyStreams.get(`${org}/${board}`)?.size ?? 0) > 0;
}

export function createWebQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: DEFAULT_STALE_MS,
        refetchOnWindowFocus: ({ queryKey: [scope, org, board] }) =>
          !(
            scope === "board" &&
            typeof org === "string" &&
            typeof board === "string" &&
            isBoardLiveHealthy({ org, board })
          ),
      },
    },
  });
}
