import { beforeEach, describe, expect, test } from "bun:test";
import type { BoardEvent } from "@the-vibe-company/openboard";
import {
  getNotificationStatus,
  isMentionForPerson,
  type NotificationConstructorLike,
  type NotificationLike,
  notifyMentionEvent,
  toggleMentionNotifications,
} from "../src/lib/notifications.tsx";

const grace = { principal: "ob:user:u_grace", handle: "grace" };

function mockStorage() {
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      removeItem: (k: string) => map.delete(k),
    },
  });
}

function makeFakeNotification(initial: NotificationPermission, grant: NotificationPermission = "granted") {
  let permission = initial;
  let requests = 0;
  const created: { title: string; options?: NotificationOptions; note: NotificationLike; closed: boolean }[] = [];
  class FakeNotification implements NotificationLike {
    static get permission() {
      return permission;
    }
    static async requestPermission() {
      requests += 1;
      permission = grant;
      return permission;
    }
    onclick: ((ev: Event) => unknown) | null = null;
    private readonly record: (typeof created)[number];
    constructor(title: string, options?: NotificationOptions) {
      this.record = { title, options, note: this, closed: false };
      created.push(this.record);
    }
    close() {
      this.record.closed = true;
    }
  }
  return {
    ctor: FakeNotification as unknown as NotificationConstructorLike,
    created,
    requests: () => requests,
  };
}

function postedEvent(
  overrides: Partial<Extract<BoardEvent, { type: "message.posted" }>["message"]> = {},
): Extract<BoardEvent, { type: "message.posted" }> {
  const message = {
    id: "42",
    channel: "dev",
    text: "Hello @[ob:user:u_grace] check this",
    mentions: [{ written: "@grace", actor: { id: "ob:user:u_grace", handle: "grace", name: "Grace" }, candidates: [] }],
    re: null,
    replyTo: null,
    thread: "42",
    labels: {},
    reactions: {},
    by: { actor: "ob:user:u_ada", principal: "ob:user:u_ada", profile: null },
    noSync: false,
    origin: null,
    from: null,
    createdAt: "2026-01-01T00:00:00Z",
    editedAt: null,
    deleted: false,
    undelivered: {},
    attachments: [],
    links: [],
    version: 1,
    revision: 1,
    author: { kind: "person" as const, handle: "ada", name: "Ada", avatar: null },
    blocks: [],
    ...overrides,
  };
  return {
    cursor: "1",
    type: "message.posted",
    createdAt: "2026-01-01T00:00:00Z",
    payload: {
      channel: message.channel,
      text: message.text,
      re: message.re,
      replyTo: message.replyTo,
      thread: message.thread,
      labels: message.labels,
      by: message.by,
      noSync: message.noSync,
      origin: null,
      from: null,
      attachments: message.attachments,
      links: message.links,
    },
    message,
  };
}

beforeEach(() => {
  mockStorage();
});

describe("mention notifications", () => {
  test("opt-in toggle requests permission only on explicit call and tracks status", async () => {
    expect(getNotificationStatus(null)).toBe("unsupported");
    const denied = makeFakeNotification("denied");
    expect(getNotificationStatus(denied.ctor)).toBe("denied");
    expect(await toggleMentionNotifications(denied.ctor)).toBe("denied");
    expect(denied.requests()).toBe(0);

    const fresh = makeFakeNotification("default", "granted");
    expect(getNotificationStatus(fresh.ctor)).toBe("off");
    expect(fresh.requests()).toBe(0);
    expect(await toggleMentionNotifications(fresh.ctor)).toBe("on");
    expect(fresh.requests()).toBe(1);
    expect(getNotificationStatus(fresh.ctor)).toBe("on");
    expect(await toggleMentionNotifications(fresh.ctor)).toBe("off");
    expect(fresh.requests()).toBe(1);
  });

  test("isMentionForPerson matches target mentions and excludes self, deleted, and code", () => {
    expect(isMentionForPerson(postedEvent().message, grace)).toBe(true);
    expect(
      isMentionForPerson(
        postedEvent({ text: "ping @GRACE", mentions: [{ written: "@GRACE", actor: null, candidates: [] }] }).message,
        grace,
      ),
    ).toBe(true);
    expect(
      isMentionForPerson(
        postedEvent({ by: { actor: grace.principal, principal: grace.principal, profile: null } }).message,
        grace,
      ),
    ).toBe(false);
    expect(isMentionForPerson(postedEvent({ deleted: true }).message, grace)).toBe(false);
    expect(
      isMentionForPerson(postedEvent({ text: "run `@grace` or ```\n@grace\n```", mentions: [] }).message, grace),
    ).toBe(false);
    expect(isMentionForPerson(postedEvent({ text: "hi @graceful", mentions: [] }).message, grace)).toBe(false);
  });

  test("notifyMentionEvent creates notification with preview and handles click focus/close/navigate", async () => {
    const fake = makeFakeNotification("default", "granted");
    const selected: string[] = [];
    let focused = 0;
    const opts = {
      org: "acme",
      board: "main",
      person: grace,
      ctor: fake.ctor,
      onSelect: (id: string) => selected.push(id),
      focusWindow: () => {
        focused += 1;
      },
    };
    expect(notifyMentionEvent(postedEvent(), opts)).toBeNull();
    await toggleMentionNotifications(fake.ctor);
    expect(
      notifyMentionEvent(
        postedEvent({ by: { actor: grace.principal, principal: grace.principal, profile: null } }),
        opts,
      ),
    ).toBeNull();

    const note = notifyMentionEvent(postedEvent(), opts);
    expect(note).not.toBeNull();
    expect(fake.created).toHaveLength(1);
    expect(fake.created[0]?.title).toBe("Ada mentioned you in #dev");
    expect(fake.created[0]?.options?.body).toBe("Hello @grace check this");
    expect(fake.created[0]?.options?.tag).toBe("ob-mention-acme-main-42");

    note?.onclick?.(new Event("click"));
    expect(focused).toBe(1);
    expect(fake.created[0]?.closed).toBe(true);
    expect(selected).toEqual(["42"]);
  });
});
