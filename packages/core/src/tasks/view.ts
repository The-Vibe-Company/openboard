import type { Author, Message, Task } from "@openboard/contract";

/** The writer as a task records it: exactly `{ actor, principal, profile }`, whatever else the context carries. */
export function taskAuthor({ actor, principal, profile }: Author): Author {
  return { actor, principal, profile };
}

/** A task view stored before `assignedBy` and `needsBy` existed reads them as null, never as missing. */
export function storedTask(task: Task): Task {
  if (task.assignedBy !== undefined && task.needsBy !== undefined) return task;
  return { ...task, assignedBy: task.assignedBy ?? null, needsBy: task.needsBy ?? null };
}

/** A stored message view as the board answers it, with a legacy task view normalized by `storedTask`. */
export function storedMessage(message: Message): Message {
  if (!message.task) return message;
  const task = storedTask(message.task);
  return task === message.task ? message : { ...message, task };
}

export function withTask(root: Message, task: Task, version: number): Message & { task: Task } {
  const normalized = storedTask(task);
  return { ...root, task: normalized, version, labels: { ...root.labels, "board.task": normalized.state } };
}
