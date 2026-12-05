import type { Can, WebhookDisabledReason } from "@openboard/contract";
import {
  agents,
  grants,
  parseTail,
  webhookDeadDeliveryCutoff,
  webhookDeadDeliveryLimit,
  webhookMaxAttempts,
  webhookOutcome,
  webhookRetryAt,
} from "@openboard/core";
import {
  type BoardWriter,
  JOB_LEASE_MS,
  type Job,
  type JobLease,
  WEBHOOK_DELIVERY_JOB,
  type WebhookAttempt,
  type WebhookRecord,
  type WebhookSecret,
} from "@openboard/ports";
import { allowedEverywhere, personGrantCan } from "../auth/access.ts";
import { workloadCan } from "../auth/oidc.ts";
import type { Deps, ServerConfig } from "../deps.ts";
import { type SignedWebhookRequest, webhookRequest } from "../webhooks/request.ts";
import { openWebhookSecret } from "../webhooks/secret-box.ts";
import { sendWebhook } from "../webhooks/send.ts";
import type { TargetConfig } from "../webhooks/target.ts";
import type { ExternalBoardJobHandler, JobResult } from "./registry.ts";

const unreadableSecret = "signing_secret_undecryptable";

function readCredentials(key: Uint8Array, { webhook, secretId }: WebhookRecord, secret: WebhookSecret | null) {
  return secret && openWebhookSecret(key, `${webhook.id}.${secretId}`, secret);
}

function prepareWebhook(
  config: Pick<ServerConfig, "secretKey">,
  record: WebhookRecord,
  secret: WebhookSecret | null,
  build: (credentials: NonNullable<ReturnType<typeof openWebhookSecret>>) => SignedWebhookRequest | null,
) {
  const key = config.secretKey;
  if (!key) return { error: "signing_secret_missing" };
  const credentials = readCredentials(key, record, secret);
  if (credentials === null) return { error: unreadableSecret };
  const payload = build(credentials);
  if (!payload) return { error: record.webhook.body == null ? "payload_too_large" : "too_large" };
  return { payload };
}

export async function deliverWebhook(
  config: TargetConfig & Pick<ServerConfig, "secretKey">,
  deps: Pick<Deps, "resolveHost" | "schedule" | "webhookFetch">,
  record: WebhookRecord,
  secret: WebhookSecret | null,
  build: Parameters<typeof prepareWebhook>[3],
) {
  const result = prepareWebhook(config, record, secret, build);
  if (!result.payload) return { status: null, retryAfter: null, error: result.error };
  return sendWebhook(record.webhook.url, config, deps, result.payload);
}

async function disableWebhook(
  writer: BoardWriter,
  id: string,
  now: number,
  reason: WebhookDisabledReason,
  sent?: WebhookRecord,
) {
  const current = await writer.webhook(id);
  if (!current?.webhook.enabled) return false;
  if (sent && (current.webhook.url !== sent.webhook.url || current.secretId !== sent.secretId)) return false;
  const webhook = { ...current.webhook, enabled: false, disabledReason: reason };
  await writer.append([
    {
      id: writer.head + 1,
      at: now,
      actor: "server",
      principal: "server",
      channel: null,
      thread: null,
      message: null,
      visibility: 2,
      type: "ob.webhook.disabled",
      payload: { webhook, secretId: current.secretId },
    },
  ]);
  return true;
}

async function checkDeadDeliveries(writer: BoardWriter, id: string, now: number) {
  const count = await writer.countRecentDeadWebhookDeliveries(id, webhookDeadDeliveryCutoff(now));
  return count > webhookDeadDeliveryLimit && (await disableWebhook(writer, id, now, "dead_deliveries"));
}

async function creatorCan(writer: BoardWriter, { owner, workload }: WebhookRecord, config: ServerConfig): Promise<Can> {
  if (workload) return workloadCan(await writer.listGrants(), workload) ?? {};
  if (config.mode === "local" && owner === config.localOwner) return { "*": [...grants.PERMISSIONS] };
  if (owner.startsWith("ob:user:")) {
    const current = await writer.grantMember(owner.slice("ob:user:".length));
    return current ? personGrantCan(current.grants, current.role) : {};
  }
  if (owner.startsWith("ob:conn:")) {
    const current = await writer.connection(owner.slice("ob:conn:".length));
    return current?.connection.direct ? current.effectiveCan : {};
  }
  return {};
}

async function authorizeDelivery(
  writer: BoardWriter,
  input: WebhookAttempt,
  id: string,
  now: number,
  config: ServerConfig,
): Promise<WebhookAttempt | JobResult | null> {
  if (input.event === null) return input;
  const stored = input.record;
  const record = await writer.webhook(stored.webhook.id);
  if (!record?.webhook.enabled) {
    await writer.finishWebhookAttempt(id, input.attempt, { state: "skipped", status: null, error: null, now });
    return null;
  }
  const unverifiable =
    !record.workload && (record.owner.startsWith("oidc:https:") || record.owner.startsWith("github:repo:"));
  const can = await creatorCan(writer, record, config);
  const { channel } = parseTail(record.webhook.filter.tail);
  const { mention } = parseTail(stored.webhook.filter.tail);
  const manages = agents.allowedAt(can, channel ?? "*").includes("manage");
  const directory = record.directory && allowedEverywhere(can, "read");
  // The outbox may have selected this event through a directory alias the creator can no longer look up.
  const restrictedMention = record.directory && !directory && mention !== undefined && mention !== "me";
  if (!manages || restrictedMention || !agents.allowedAt(can, input.event.channel).includes("read")) {
    await writer.finishWebhookAttempt(id, input.attempt, { state: "skipped", status: null, error: null, now });
    if (!manages) {
      const reason = unverifiable ? "creator_unverifiable" : "creator_access";
      if (await disableWebhook(writer, record.webhook.id, now, reason)) {
        return {
          worked: true,
          level: "error",
          outcome: "disabled",
          status: null,
          attempt: input.attempt,
          error: reason,
        };
      }
    }
    return null;
  }
  const secret = record.secretId === stored.secretId ? input.secret : await writer.webhookSecret(record);
  return { ...input, secret, webhook: record.webhook, record: { ...record, directory } };
}

interface PreparedDelivery {
  readonly input: WebhookAttempt;
  readonly id: string;
}

async function beginDelivery(
  writer: BoardWriter,
  job: Job,
  lease: JobLease,
  now: number,
): Promise<PreparedDelivery | JobResult | null> {
  const payload = await writer.readJob(job.id, lease, now);
  if (typeof payload?.id !== "string") return null;
  const input = await writer.beginWebhookAttempt(payload.id, lease.instanceId, now, lease.claimedAt + JOB_LEASE_MS);
  if (input && "deferred" in input) {
    if (await writer.takeJob(job.id, lease, now)) await writer.enqueue(job.kind, now + 100, payload);
    return null;
  }
  if (!input || "expiredWebhookId" in input) {
    await writer.takeJob(job.id, lease, now);
    if (!input) return null;
    const disabled = await checkDeadDeliveries(writer, input.expiredWebhookId, now);
    return {
      worked: true,
      level: "error",
      outcome: disabled ? "disabled" : "dead",
      status: null,
      attempt: webhookMaxAttempts,
      error: "unreachable",
    };
  }
  return { input, id: payload.id };
}

export function webhookJob(config: ServerConfig, deps: Deps): ExternalBoardJobHandler {
  return {
    async runBoard(board, job, lease) {
      const leaseUntil = lease.claimedAt + JOB_LEASE_MS;
      const identity = await board.identity();
      const prepared = await board.write((writer) => beginDelivery(writer, job, lease, deps.now()));
      if (!prepared) return false;
      if ("worked" in prepared) return prepared;
      const { input, id } = prepared;
      let authorizedTransport: WebhookRecord | undefined;
      let authorization: ReturnType<typeof authorizeDelivery> | undefined;
      const {
        status,
        error: transportError,
        retryAfter,
      } = await sendWebhook(
        input.record.webhook.url,
        config,
        deps,
        async (signal) => {
          // DNS and a refused address can yield to a revoke or pause. Check before each transport start.
          authorization = board.write(async (writer) => {
            if (signal.aborted || !(await writer.readJob(job.id, lease, deps.now()))) return null;
            const now = deps.now();
            const authorized = await authorizeDelivery(writer, input, id, now, config);
            if (!authorized || "worked" in authorized) await writer.takeJob(job.id, lease, now);
            return authorized;
          });
          const authorized = await authorization;
          if (!authorized || "worked" in authorized) return { error: "delivery_skipped" };
          authorizedTransport = authorized.record;
          if (authorized.webhook.url !== input.webhook.url) return { error: "request_failed" };
          return prepareWebhook(config, authorized.record, authorized.secret, (credentials) =>
            webhookRequest(config, authorized, id, deps.now(), credentials, identity.org.slug, identity.board.slug),
          );
        },
        leaseUntil - deps.now(),
      );
      // A transport timeout can race a database write that has already begun. Report a committed disable.
      const lastAuthorization = await authorization?.catch(() => null);
      if (lastAuthorization && "worked" in lastAuthorization) return lastAuthorization;
      if (transportError === "delivery_skipped") return false;
      return board.write((writer) =>
        settleDelivery(
          writer,
          prepared,
          job,
          lease,
          config,
          deps.now(),
          { status, transportError, retryAfter },
          authorizedTransport,
        ),
      );
    },
  };
}

async function settleDelivery(
  writer: BoardWriter,
  { input, id }: PreparedDelivery,
  job: Job,
  lease: JobLease,
  config: ServerConfig,
  now: number,
  {
    status,
    transportError,
    retryAfter,
  }: { status: number | null; transportError: string | null; retryAfter: string | null },
  authorizedTransport?: WebhookRecord,
): Promise<JobResult | false> {
  const taken = await writer.takeJob(job.id, lease, now);
  const { attempt } = input;
  let error = transportError;
  if (taken && !authorizedTransport) {
    // DNS can time out before preparation. Still check access and the current credentials under the lease.
    const authorized = await authorizeDelivery(writer, input, id, now, config);
    if (!authorized) return false;
    if ("worked" in authorized) return authorized;
    if (config.secretKey && !readCredentials(config.secretKey, authorized.record, authorized.secret)) {
      error = unreadableSecret;
      authorizedTransport = authorized.record;
    }
  }
  const nextAt = input.event === null ? null : webhookRetryAt({ status, error, retryAfter, attempt, now });
  const result = { status, error, now };
  const fields = { worked: true, status, attempt, error } as const;
  if (nextAt !== null) {
    if (!taken) return false;
    await writer.finishWebhookAttempt(id, attempt, { ...result, state: "pending", nextAt });
    await writer.enqueue(WEBHOOK_DELIVERY_JOB, nextAt, { id });
    return { ...fields, level: "warn", outcome: "retry", retry: true };
  }

  // A pause can remove this job during the send. Keep a terminal result for the same attempt,
  // while requiring a live lease to change the subscription or to schedule a retry.
  const { state, gone } = webhookOutcome(status);
  const terminal = error === "timeout" ? "dead" : state;
  const settled = await writer.finishWebhookAttempt(id, attempt, {
    ...result,
    state: terminal,
    ...(!taken && { revokedLease: { jobId: job.id, instanceId: lease.instanceId } }),
  });
  if (!settled) return false;
  if (terminal === "done") return { ...fields, outcome: "done" };

  let disabled = false;
  if (taken && input.event !== null) {
    const webhookId = input.record.webhook.id;
    const reason = error === unreadableSecret ? "secret_unreadable" : gone ? "gone" : null;
    disabled =
      (reason !== null &&
        (await disableWebhook(writer, webhookId, now, reason, authorizedTransport ?? input.record))) ||
      (await checkDeadDeliveries(writer, webhookId, now));
  }
  return { ...fields, level: "error", outcome: disabled ? "disabled" : "dead", retry: false };
}
