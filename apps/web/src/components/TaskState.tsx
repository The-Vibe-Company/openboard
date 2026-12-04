import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { type Task, type TaskActor, taskActorsQuery } from "../api/tasks.ts";
import { type ThreadMessage, threadKeys, threadQuery } from "../api/thread.ts";
import { markdownPreview } from "../markdown.ts";
import { Badge } from "../ui/index.ts";
import { TaskActionBar } from "./TaskActions.tsx";
import "./TaskState.css";

type Board = { org: string; board: string };

export function claimHolderText(id: string, actor?: TaskActor) {
  if (!actor) return id;
  return actor.via ? `${actor.name} via ${actor.via.name}` : actor.name;
}

export function taskStateText(task: Pick<Task, "state" | "claim">, holder?: TaskActor) {
  if (task.state !== "claimed" || !task.claim) return task.state;
  return `claimed by ${claimHolderText(task.claim.actor, holder)}`;
}

export function TaskStateBadge({
  task,
  holder,
  recordedState,
}: {
  task: Pick<Task, "state" | "claim">;
  holder?: TaskActor;
  recordedState?: string;
}) {
  const state = task.state === "ready" && recordedState === "claimed" ? "expired" : task.state;
  return (
    <Badge className="task-state-badge" data-state={state}>
      {state === "expired" ? "expired" : taskStateText(task, holder)}
    </Badge>
  );
}

function useLeaseSeconds(board: Board, taskId?: string, until?: string) {
  const [now, setNow] = useState(Date.now);
  const cache = useQueryClient();
  const { org, board: slug } = board;
  const seconds =
    until === undefined ? undefined : Math.max(0, Math.ceil((Date.parse(until) - Math.max(now, Date.now())) / 1000));
  const expired = seconds === 0;
  useEffect(() => {
    if (!until) return;
    setNow(Date.now());
    const sync = () =>
      void cache.invalidateQueries(
        {
          queryKey: threadKeys.all({ org, board: slug }),
          type: "active",
          predicate: ({ state }) => (state.data as { message: ThreadMessage } | undefined)?.message.id === taskId,
        },
        { cancelRefetch: false },
      );
    if (expired) sync();
    const tick = expired ? undefined : window.setInterval(() => setNow(Date.now()), 1000);
    // The shared stream discards task.renewed. Refresh just this thread while it is claimed.
    const refresh = window.setInterval(sync, 10_000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(refresh);
    };
  }, [cache, expired, org, slug, taskId, until]);
  return seconds;
}

function NeedChip({ board, id }: { board: Board; id: string }) {
  const { data, isError, isPending } = useQuery(threadQuery(board, id));
  const message = !isError && data ? data.message : undefined;
  const state = message?.deleted ? undefined : message?.task?.state;
  const title = state && message ? markdownPreview(message.text, message.mentions) : undefined;
  return (
    <Link to="/$org/$board/t/$id" params={{ ...board, id }} search={true} title={title || undefined}>
      #{id} {state ?? (isPending ? "loading" : "unavailable")}
    </Link>
  );
}

export function TaskState({
  board,
  taskId,
  channel,
  task,
  recordedState,
}: {
  board: Board;
  taskId?: string;
  channel?: string;
  task: Task;
  recordedState?: string;
}) {
  const seconds = useLeaseSeconds(board, taskId, task.claim?.until);
  const { data: actors } = useQuery(taskActorsQuery(board, true));
  const maker = task.by.startsWith(`${task.owner}+`) ? actors?.get(task.by) : undefined;
  const owner = actors?.get(task.owner)?.name ?? maker?.via?.name ?? task.owner;
  const holder = task.claim ? actors?.get(task.claim.actor) : undefined;
  const assignee = task.for ? actors?.get(task.for) : undefined;

  return (
    <section className="task-details" aria-label="Task details">
      <h2>Task</h2>
      <TaskDetailsList
        board={board}
        task={task}
        owner={owner}
        holder={holder}
        assignee={assignee}
        recordedState={recordedState}
        seconds={seconds}
      />
      {taskId && (
        <TaskActionBar
          board={board}
          taskId={taskId}
          channel={channel}
          task={task}
          actors={actors}
          expired={seconds === 0}
        />
      )}
    </section>
  );
}

function TaskDetailsList({
  board,
  task,
  owner,
  holder,
  assignee,
  recordedState,
  seconds,
}: {
  board: Board;
  task: Task;
  owner: string;
  holder?: TaskActor;
  assignee?: TaskActor;
  seconds?: number;
  recordedState?: string;
}) {
  return (
    <dl>
      <dt>State</dt>
      <dd>
        <TaskStateBadge task={task} holder={holder} recordedState={recordedState} />
      </dd>
      <dt>Owner</dt>
      <dd>{owner}</dd>
      {task.for && (
        <>
          <dt>Assigned</dt>
          <dd>{claimHolderText(task.for, assignee)}</dd>
        </>
      )}
      {task.claim && (
        <>
          <dt>Claim holder</dt>
          <dd>{claimHolderText(task.claim.actor, holder)}</dd>
          <dt>Until</dt>
          <dd>
            <time dateTime={task.claim.until} title={task.claim.until}>
              {seconds === 0 ? "Checking lease…" : `${seconds}s remaining`}
            </time>
          </dd>
        </>
      )}
      {task.needs.length > 0 && (
        <>
          <dt>Needs</dt>
          <dd className="task-needs">
            {task.needs.map((need) => (
              <NeedChip key={need} board={board} id={need} />
            ))}
          </dd>
        </>
      )}
      {task.blocked && (
        <>
          <dt>Hold</dt>
          <dd>{task.blocked.kind ? `${task.blocked.kind}: ${task.blocked.reason}` : task.blocked.reason}</dd>
        </>
      )}
      {task.result && (
        <>
          <dt>Result</dt>
          <dd>{task.result}</dd>
        </>
      )}
      {task.reason && (
        <>
          <dt>Reason</dt>
          <dd>{task.reason}</dd>
        </>
      )}
    </dl>
  );
}
