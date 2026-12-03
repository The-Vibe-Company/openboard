import { QueryClient } from "@tanstack/react-query";

type Board = { org: string; board: string };
const LIVE_BOARD_STALE_MS = 30_000;
const LIVE_KINDS = new Set(["channels", "threads", "thread", "tasks", "all-tasks", "actors", "activity", "schedules"]);
const healthyStreams = new Map<string, Set<symbol>>();

function liveBoardOf([scope, org, board, kind]: readonly unknown[]): Board | undefined {
  if (scope !== "board" || typeof org !== "string" || typeof board !== "string" || typeof kind !== "string") return;
  return LIVE_KINDS.has(kind) ? { org, board } : undefined;
}

export function markBoardLiveHealth({ org, board }: Board, token: symbol, healthy: boolean): void {
  const key = `${org}/${board}`;
  const active = healthyStreams.get(key);
  if (healthy) {
    const next = active ?? new Set<symbol>();
    if (!active) healthyStreams.set(key, next);
    next.add(token);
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
        staleTime: ({ queryKey }) => (liveBoardOf(queryKey) ? LIVE_BOARD_STALE_MS : 0),
        refetchOnWindowFocus: ({ queryKey }) => {
          const board = liveBoardOf(queryKey);
          return board ? !isBoardLiveHealthy(board) : true;
        },
      },
    },
  });
}
