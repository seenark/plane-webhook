import type { PlaneWebhookOmpStartReason } from "@plane-webhook/omp/plane-webhook";

export type OmpWorkerActiveStatus = "queued" | "running";
export type OmpWorkerTerminalStatus = "completed" | "failed" | "skipped";
export type OmpWorkerStatus = OmpWorkerActiveStatus | OmpWorkerTerminalStatus;

export interface OmpWorkerSnapshot {
  action: string;
  createdAt: string;
  deliveryId: string;
  error?: string;
  event: string;
  finishedAt?: string;
  id: string;
  lastDelta?: string;
  modelFallbackMessage?: string;
  promptAccepted?: boolean;
  reasons: PlaneWebhookOmpStartReason[];
  startedAt?: string;
  status: OmpWorkerStatus;
  text: string;
  textLength: number;
}

export type OmpWorkersStreamEvent =
  | { type: "snapshot"; workers: OmpWorkerSnapshot[] }
  | { type: "worker_started"; worker: OmpWorkerSnapshot }
  | { type: "worker_updated"; delta: string; worker: OmpWorkerSnapshot }
  | { type: "worker_finished"; worker: OmpWorkerSnapshot };

export interface StartOmpWorkerInput {
  action: string;
  deliveryId: string;
  event: string;
  reasons: PlaneWebhookOmpStartReason[];
}

export interface FinishOmpWorkerInput {
  error?: string;
  modelFallbackMessage?: string;
  promptAccepted?: boolean;
  status: OmpWorkerTerminalStatus;
}

export interface OmpWorkerStore {
  appendDelta(workerId: string, delta: string): void;
  finishWorker(workerId: string, input: FinishOmpWorkerInput): void;
  listWorkers(): OmpWorkerSnapshot[];
  markRunning(workerId: string): void;
  startWorker(input: StartOmpWorkerInput): OmpWorkerSnapshot;
  subscribe(listener: (event: OmpWorkersStreamEvent) => void): () => void;
}

const cloneWorker = (worker: OmpWorkerSnapshot): OmpWorkerSnapshot => ({
  ...worker,
  reasons: [...worker.reasons],
});

const sortWorkers = (workers: OmpWorkerSnapshot[]): OmpWorkerSnapshot[] =>
  [...workers].sort((left, right) =>
    left.createdAt.localeCompare(right.createdAt)
  );

const toSnapshotList = (
  workers: Map<string, OmpWorkerSnapshot>
): OmpWorkerSnapshot[] =>
  sortWorkers(Array.from(workers.values(), (worker) => cloneWorker(worker)));

const toSseChunk = (event: OmpWorkersStreamEvent): Uint8Array =>
  new TextEncoder().encode(
    `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
  );

export const createOmpWorkerStore = (
  options: { createId?: () => string; now?: () => Date } = {}
): OmpWorkerStore => {
  const createId = options.createId ?? (() => crypto.randomUUID());
  const now = options.now ?? (() => new Date());
  const workers = new Map<string, OmpWorkerSnapshot>();
  const listeners = new Set<(event: OmpWorkersStreamEvent) => void>();

  const emit = (event: OmpWorkersStreamEvent): void => {
    for (const listener of listeners) {
      listener(event);
    }
  };

  return {
    startWorker: (input) => {
      const worker: OmpWorkerSnapshot = {
        id: createId(),
        deliveryId: input.deliveryId,
        event: input.event,
        action: input.action,
        reasons: [...input.reasons],
        status: "queued",
        createdAt: now().toISOString(),
        text: "",
        textLength: 0,
      };

      workers.set(worker.id, worker);
      const snapshot = cloneWorker(worker);
      emit({ type: "worker_started", worker: snapshot });
      return snapshot;
    },
    markRunning: (workerId) => {
      const worker = workers.get(workerId);

      if (!worker) {
        return;
      }

      worker.status = "running";
      worker.startedAt ??= now().toISOString();
      emit({ type: "worker_started", worker: cloneWorker(worker) });
    },
    appendDelta: (workerId, delta) => {
      if (delta.length === 0) {
        return;
      }

      const worker = workers.get(workerId);

      if (!worker) {
        return;
      }

      worker.text += delta;
      worker.textLength = worker.text.length;
      worker.lastDelta = delta;

      emit({
        type: "worker_updated",
        delta,
        worker: cloneWorker(worker),
      });
    },
    finishWorker: (workerId, input) => {
      const worker = workers.get(workerId);

      if (!worker) {
        return;
      }

      worker.status = input.status;
      worker.finishedAt = now().toISOString();
      worker.promptAccepted = input.promptAccepted;
      worker.modelFallbackMessage = input.modelFallbackMessage;
      worker.error = input.error;

      const snapshot = cloneWorker(worker);
      emit({ type: "worker_finished", worker: snapshot });
      workers.delete(workerId);
    },
    listWorkers: () => toSnapshotList(workers),
    subscribe: (listener) => {
      listener({
        type: "snapshot",
        workers: toSnapshotList(workers),
      });
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
};

export const createOmpWorkersSseResponse = (
  store: OmpWorkerStore,
  request: Request,
  allowedOrigin: string
): Response => {
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      const unsubscribe = store.subscribe((event) => {
        controller.enqueue(toSseChunk(event));
      });
      const abort = (): void => {
        unsubscribe();
        controller.close();
      };

      request.signal.addEventListener("abort", abort, { once: true });
    },
  });

  const origin = request.headers.get("origin");
  const headers = new Headers({
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream; charset=utf-8",
    "X-Accel-Buffering": "no",
  });

  if (origin === allowedOrigin) {
    headers.set("Access-Control-Allow-Origin", allowedOrigin);
  }

  return new Response(stream, {
    headers,
  });
};
