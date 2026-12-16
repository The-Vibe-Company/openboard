import type { Author, Message, Task } from "@openboard/contract";

/** The writer as a task records it: exactly `{ actor, principal, profile }`, whatever else the context carries. */
export function taskAuthor({ actor, principal, profile }: Author): Author {
  return { actor, principal, profile };
}

/**
 * A stored task view as the board answers it: `assignedBy` is kept as recorded (null only when nothing recorded it)
 * and `needsBy` is null while the task has no needs. Views stored before these fields existed read them as null rather
 * than missing, and so does `needsBy` on a task whose needs an older replica cleared during a rolling deploy.
 */
export function storedTask(task: Task): Task {
  // Stored JSON is not checked against the schema, so a field a view lacks must not break the read.
  const assignedBy = task.assignedBy ?? null;
  const needsBy = task.needs?.length ? (task.needsBy ?? null) : null;
  if (assignedBy === task.assignedBy && needsBy === task.needsBy) return task;
  return { ...task, assignedBy, needsBy };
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
