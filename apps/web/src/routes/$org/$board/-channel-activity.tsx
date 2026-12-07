import { useState } from "react";
import { boardErrorText } from "../../../api/board.ts";
import { useChannelEvents } from "../../../api/live.ts";
import { ActivityFeed } from "../../../components/ActivityFeed.tsx";
import { channelPills } from "../../../components/TaskList.tsx";
import { Button } from "../../../ui/index.ts";
import { CATEGORIES, type Category, mergeBoardEvents } from "./activity.tsx";

export function ChannelActivity({ board, channel }: { board: { org: string; board: string }; channel: string }) {
  const [category, setCategory] = useState<Category>("all");
  const { initial, streamed, history } = useChannelEvents(board, channel);
  const [snapshot, setSnapshot] = useState<typeof streamed | null>(null);
  const events = mergeBoardEvents(snapshot ?? streamed, snapshot ? [] : history, category);
  const toggle = () => setSnapshot(snapshot ? null : mergeBoardEvents(streamed, history, "all"));
  return (
    <section className="channel-activity" aria-label="Channel activity">
      <div className="channel-activity-bar">
        {channelPills("Filter event types", CATEGORIES, category, setCategory)}
        <Button size="small" variant="secondary" onClick={toggle}>
          {snapshot ? "Resume stream" : "Pause stream"}
        </Button>
      </div>
      {events.length > 0 && <ActivityFeed board={board} events={events} />}
      {initial.error && <p role="alert">{boardErrorText(initial.error)}</p>}
      {!events.length && initial.isSuccess && <p role="status">No matching events recorded yet.</p>}
    </section>
  );
}
