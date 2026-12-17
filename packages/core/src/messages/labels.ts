import { type Actor, type Author, BoardError, type Message } from "@openboard/contract";
import { parseId } from "../ids.ts";
import { ownsAuthoredResource } from "./ownership.ts";
import { type ActorSeen, actorSeen, type PostContext } from "./post.ts";

/** Keys under it are the board's own, except `board.author.*` which only the message's author writes. */
const RESERVED_LABEL_PREFIX = "board.";
/** Author-only label prefix: settable on post and mutable only by the message's author. */
export const AUTHOR_LABEL_PREFIX = "board.author.";
export const isAuthorLabel = (key: string) => key.startsWith(AUTHOR_LABEL_PREFIX);
/** Upstream's label key rule (`03-http.md` value table): up to 64 characters, never a name every object has. */
const KEY = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
const OBJECT_KEYS = new Set(["constructor", "prototype"]);
const LABEL_VALUE_MAX = 256;

function checkLabelKeyFormat(key: string) {
  if (!KEY.test(key) || OBJECT_KEYS.has(key)) {
    throw new BoardError(
      "invalid_request",
      `labels.${key}: a label key is 1 to 64 of a-z, 0-9, ".", "_" and "-", starts with a letter or digit, and is not constructor or prototype`,
    );
  }
}

/** Refuses a malformed or reserved key in a label mutation. */
export function checkLabelKey(key: string) {
  checkLabelKeyFormat(key);
  if (key.startsWith(RESERVED_LABEL_PREFIX) && !isAuthorLabel(key)) {
    throw new BoardError("reserved_label", `labels.${key}: the board writes labels under ${RESERVED_LABEL_PREFIX}`);
  }
}

function checkStoredLabelValue(key: string, value: string) {
  if (value.length > LABEL_VALUE_MAX) {
    throw new BoardError("invalid_request", `labels.${key}: a label value is up to ${LABEL_VALUE_MAX} characters`);
  }
  if (value.includes("\0") || !value.isWellFormed()) {
    throw new BoardError("invalid_request", `labels.${key}: label value has a control character or a lone surrogate`);
  }
}

/** New label values also exclude control characters that can appear in existing labels. */
export function checkLabelValue(key: string, value: string) {
  checkStoredLabelValue(key, value);
  if (/\p{Cc}/u.test(value)) {
    throw new BoardError("invalid_request", `labels.${key}: label value has a control character or a lone surrogate`);
  }
}

/** Refuses labels a write cannot set, by upstream's value table; each key holds one value. */
export function checkLabels(labels: Readonly<Record<string, string>>) {
  for (const [key, value] of Object.entries(labels)) {
    checkLabelKey(key);
    checkLabelValue(key, value);
  }
}

export interface LabelsChanged {
  readonly id: number;
  readonly type: "labels.changed";
  readonly at: number;
  readonly thread: number;
  readonly message: number;
  readonly channel: string;
  readonly actor: string;
  readonly principal: string;
  readonly visibility: 0;
  readonly payload: {
    readonly id: string;
    readonly thread: string;
    readonly set: Readonly<Record<string, string>>;
    readonly unset: readonly string[];
    readonly by: Author;
    /** Internal projection as of this event, for folding and reading the feed from a cursor. */
    readonly view: Message;
  };
}

/** What the board holds when a label write is decided, read under the board's lock. */
export interface LabelState {
  readonly head: number;
  readonly target: Message | null;
  /** The board's record of the writer: null when it has none; left out, the write records no `actor.seen`. */
  readonly actor?: Actor | null;
}

/** A label write: keys to set, each to one value, and keys to remove; at least one of the two. */
export interface LabelChange {
  readonly id: string;
  readonly set?: Readonly<Record<string, string>>;
  readonly unset?: readonly string[];
  readonly if?: Readonly<Record<string, string | null>>;
}

function checkConditions(labels: Message["labels"], conditions: NonNullable<LabelChange["if"]>) {
  const keys = Object.keys(conditions).sort();
  if (keys.length > 16) throw new BoardError("invalid_request", "if: at most 16 labels");
  for (const key of keys) {
    checkLabelKeyFormat(key);
    const wanted = conditions[key];
    if (typeof wanted === "string") checkStoredLabelValue(key, wanted);
  }
  for (const key of keys) {
    const wanted = conditions[key];
    const current = Object.hasOwn(labels, key) ? labels[key] : undefined;
    if ((current ?? null) === wanted) continue;
    const message =
      wanted === null ? `${key} is set` : current === undefined ? `${key} isn't set` : `${key} isn't ${wanted}`;
    throw new BoardError("label_conflict", message);
  }
}

/** The message's labels after a write: `set` merged in, then `unset` removed, so a key in both ends up removed. */
function applyLabels(labels: Readonly<Record<string, string>>, set: LabelChange["set"], unset: readonly string[]) {
  const removed = new Set(unset);
  return Object.fromEntries(Object.entries({ ...labels, ...set }).filter(([key]) => !removed.has(key)));
}

/**
 * Sets and unsets labels on a message, each key to one value, and raises its version; a write that changes no value,
 * such as unsetting a key the message lacks, still appends its event, as upstream's does. It follows the writer's
 * `actor.seen` when needed.
 */
export function decideLabels(
  { head, target, actor }: LabelState,
  { id, set = {}, unset: keys = [], if: conditions = {} }: LabelChange,
  context: PostContext,
): readonly (ActorSeen | LabelsChanged)[] {
  if (Object.keys(set).length === 0 && keys.length === 0) {
    throw new BoardError("invalid_request", "a label write sets or unsets at least one label");
  }
  checkLabels(set);
  for (const key of keys) checkLabelKey(key);
  const unset = [...new Set(keys)];
  if (!target) throw new BoardError("message_not_found", `Couldn't find message #${id}.`);
  if (
    (Object.keys(set).some(isAuthorLabel) || unset.some(isAuthorLabel)) &&
    !ownsAuthoredResource(target.by, context.by)
  ) {
    throw new BoardError("forbidden", "only the author can change a message's labels under board.author.");
  }
  if (target.deleted) throw new BoardError("message_deleted", `Message #${id} is deleted.`);
  checkConditions(target.labels, conditions);
  const message = parseId(target.id);
  const thread = parseId(target.thread);
  if (message === null || thread === null) throw new Error("invalid stored message or thread position");
  const seen = actorSeen(actor, context, head + 1);
  const version = head + (seen ? 2 : 1);
  const { by, now } = context;
  const event: LabelsChanged = {
    id: version,
    type: "labels.changed",
    at: now,
    thread,
    message,
    channel: target.channel,
    actor: by.actor,
    principal: by.principal,
    visibility: 0,
    payload: {
      id: target.id,
      thread: target.thread,
      set: { ...set },
      unset,
      by,
      view: { ...target, labels: applyLabels(target.labels, set, unset), version },
    },
  };
  return seen ? [seen, event] : [event];
}
