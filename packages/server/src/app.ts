import { operations } from "@openboard/contract";
import {
  BACKFILL_BOARD_ORG_JOB,
  ATTACHMENT_RETENTION_JOB,
  BLOB_GC_JOB,
  OBJECT_GC_JOB,
  type Blobs,
  type Bucket,
  EXPORT_ORG_JOB,
  type Jobs,
  SCHEDULE_SEND_JOB,
  type Store,
  TASK_EXPIRY_JOB,
  WEBHOOK_DELIVERY_JOB,
  WEBHOOK_RESEND_JOB,
} from "@openboard/ports";
import { verifiers } from "./auth/chain.ts";
import { loginProviders } from "./auth/providers/index.ts";
import type { Deps, ServerConfig } from "./deps.ts";
import { readinessCheck } from "./http/health.ts";
import { requestRateLimits } from "./http/limits.ts";
import { handle, type Pipeline } from "./http/pipeline.ts";
import { routeTable } from "./http/router.ts";
import { tenants } from "./http/scope.ts";
import { staticFiles } from "./http/static.ts";
import { blobGcJob, objectGcJob } from "./jobs/blob-gc.ts";
import { startBoardOrgBackfill } from "./jobs/board-org-startup.ts";
import { compactOnActivity } from "./jobs/compact.ts";
import { startDumpJob } from "./jobs/dump.ts";
import { startExportJobs } from "./jobs/export-org.ts";
import { type JobHandlers, startBoardJobs, startJobs } from "./jobs/registry.ts";
import { logShippingJobs, SHIP_LOG_JOB } from "./jobs/ship-log.ts";
import { sweepOnActivity } from "./jobs/sweep.ts";
import { webhookJob } from "./jobs/webhooks.ts";
import { instanceMetrics } from "./metrics.ts";

export const DRAIN_TIMEOUT_MS = 10_000;

/** The ports the server runs on; it never sees a driver. */
export interface Ports {
  readonly store: Store;
  readonly jobs: Jobs;
  readonly bucket?: Bucket;
  readonly blobs: Blobs;
}

/** One server instance: everything hangs off it, so two apps in one process share nothing (5.6). */
export function createApp(config: ServerConfig, ports: Ports, deps: Deps, handlers: JobHandlers = {}) {
  const shutdown = new AbortController();
  const active = new Set<Promise<unknown>>();
  const track = <T>(work: Promise<T>) => {
    active.add(work);
    return work.finally(() => active.delete(work));
  };
  const platform = ports.store.platform();
  const sweep = sweepOnActivity(platform, deps);
  const sweepAfterRequest = () => {
    if (!shutdown.signal.aborted) void track(sweep(true));
  };
  const bucket = config.mode === "hosted" ? ports.bucket : undefined;
  const registered: JobHandlers = {
    ...handlers,
    [BLOB_GC_JOB]: blobGcJob(ports.bucket !== undefined),
    [OBJECT_GC_JOB]: objectGcJob(),
    [ATTACHMENT_RETENTION_JOB]: blobGcJob(ports.bucket !== undefined),
  };
  const metrics =
    config.metricsTokenHash && deps.residentBytes
      ? instanceMetrics(config.instanceId ?? deps.requestId(), deps.residentBytes)
      : undefined;
  if (metrics) ports.store.observeMetrics?.(metrics);
  const rateLimits = requestRateLimits(deps.now, platform, config.streamLimits, metrics?.stream);
  const pipeline: Pipeline = {
    metrics,
    dueMetrics: ports.jobs.dueMetrics,
    jobKinds: jobKinds(registered, bucket, ports.bucket),
    bucket,
    blobs: ports.blobs,
    shutdown: shutdown.signal,
    staticFiles: staticFiles(config.publicUrl, config.webDir),
    schemaReady: readinessCheck(() => ports.store.schemaReady()),
    track,
    config,
    deps,
    rateLimits: {
      ...rateLimits,
      takeSignIn: (ip) => rateLimits.takeSignIn(ip).finally(sweepAfterRequest),
    },
    routes: routeTable(
      operations.filter(({ scope, route }) => scope === "board" || (scope === "public" && !route.mount)),
    ),
    platformRoutes: routeTable(
      operations.filter(({ scope, route }) => scope === "account" || scope === "org" || route.mount),
    ),
    tenants: tenants(ports.store),
    platform,
    chain: verifiers(config, platform, deps),
    providers: loginProviders(config, deps),
  };
  const compact = compactOnActivity(platform, deps, ports.bucket !== undefined, shutdown.signal);
  const stopBackground = startBackground(ports, pipeline, registered, compact.run, sweep);
  return {
    fetch: requestHandler(pipeline, sweepAfterRequest, compact.run),
    ...appShutdown(shutdown, active, deps.schedule, stopBackground, () => ports.store.close()),
  };
}

function appShutdown(
  shutdown: AbortController,
  active: ReadonlySet<Promise<unknown>>,
  schedule: Deps["schedule"],
  stopBackground: (deadline: AbortSignal) => Promise<void>,
  closeStore: () => Promise<void>,
) {
  let draining: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  async function finishDrain() {
    const deadline = new AbortController();
    const timeout = Promise.withResolvers<void>();
    const cancel = schedule(DRAIN_TIMEOUT_MS, () => {
      deadline.abort();
      timeout.resolve();
    });
    try {
      const background = stopBackground(deadline.signal);
      await Promise.race([Promise.allSettled([...active, background]), timeout.promise]);
      // Finishing a tracked operation can register follow-up work before it settles.
      while (active.size > 0 && !deadline.signal.aborted) {
        await Promise.race([Promise.allSettled(active), timeout.promise]);
      }
    } finally {
      cancel();
    }
  }
  function drain() {
    if (!draining) {
      const done = Promise.withResolvers<void>();
      draining = done.promise;
      shutdown.abort();
      void finishDrain().then(done.resolve, done.reject);
    }
    return draining;
  }
  function close() {
    if (!closing) {
      const done = Promise.withResolvers<void>();
      closing = done.promise;
      void drain().finally(closeStore).then(done.resolve, done.reject);
    }
    return closing;
  }
  return { drain, close };
}

function requestHandler(pipeline: Pipeline, sweep: () => void, compact: () => Promise<void>) {
  return (request: Request, connection?: { readonly ip?: string | undefined; readonly url?: URL }) =>
    pipeline.track(
      handle(request, pipeline, connection?.ip, connection?.url).then((response) => {
        if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
          sweep();
          if (response.ok) void pipeline.track(compact());
        }
        return response;
      }),
    );
}

function jobKinds(handlers: JobHandlers, bucket?: Bucket, shippingBucket?: Bucket) {
  return [
    ...new Set([
      ...Object.keys(handlers),
      SCHEDULE_SEND_JOB,
      TASK_EXPIRY_JOB,
      ...(bucket ? [EXPORT_ORG_JOB] : []),
      ...(shippingBucket ? [SHIP_LOG_JOB] : []),
      WEBHOOK_DELIVERY_JOB,
      WEBHOOK_RESEND_JOB,
    ]),
  ].sort();
}

function startBackground(
  ports: Ports,
  pipeline: Pipeline,
  handlers: JobHandlers,
  compact: () => Promise<void>,
  sweep: () => Promise<void>,
) {
  const { bucket, config, deps, platform, shutdown } = pipeline;
  if (config.mode === "hosted" && !bucket) deps.log.info("log shipping is off", {});
  const delivery = webhookJob(config, deps);
  const maintain = async () => {
    await sweep();
    void pipeline.track(compact());
  };
  const boardJobs = Object.fromEntries(
    Object.entries(handlers).filter(([kind]) => kind !== WEBHOOK_DELIVERY_JOB && kind !== WEBHOOK_RESEND_JOB),
  );
  const stopJobs = startBoardJobs(ports.jobs, pipeline.tenants, deps, config.instanceId, boardJobs, bucket, maintain);
  const stopWebhooks = startJobs(
    ports.jobs,
    pipeline.tenants,
    deps,
    config.instanceId,
    { [WEBHOOK_DELIVERY_JOB]: delivery, [WEBHOOK_RESEND_JOB]: delivery },
    undefined,
    maintain,
  );
  const stopExports =
    bucket && startExportJobs(ports.jobs, pipeline.tenants, deps, config.instanceId, bucket, maintain);
  const stopDump = startDumpJob(ports.store.dumpIfMissing, bucket, deps);
  // Large bucket purges can outlive a lease. Give shipping its own runner so purges cannot occupy every poller.
  const stopShipping =
    ports.bucket &&
    startJobs(
      ports.jobs,
      pipeline.tenants,
      deps,
      config.instanceId,
      logShippingJobs(ports.bucket, ports.blobs, platform, pipeline.tenants, deps, shutdown, config.mode === "hosted"),
      undefined,
      async (shipped) => {
        if (shipped) await maintain();
      },
    );
  const stopBackfill = Object.hasOwn(handlers, BACKFILL_BOARD_ORG_JOB)
    ? startBoardOrgBackfill(platform, deps)
    : undefined;
  return async (deadline: AbortSignal) => {
    await Promise.allSettled(
      [stopJobs, stopWebhooks, stopExports, stopShipping, stopBackfill, stopDump].map((stop) => stop?.(deadline)),
    );
  };
}

export type App = ReturnType<typeof createApp>;
