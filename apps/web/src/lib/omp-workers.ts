import { env } from "@plane-webhook/env/web";

export type OmpWorkerStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "skipped";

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
  reasons: string[];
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

export const createOmpWorkersEventSource = (): EventSource =>
  new EventSource(
    new URL("/omp/workers/stream", env.VITE_SERVER_URL).toString()
  );

export interface OmpWorkersState {
  finishedSelection?: OmpWorkerSnapshot;
  selectedWorkerId?: string;
  workers: OmpWorkerSnapshot[];
}

const sortWorkers = (workers: OmpWorkerSnapshot[]): OmpWorkerSnapshot[] =>
  [...workers].sort((left, right) =>
    left.createdAt.localeCompare(right.createdAt)
  );

const upsertWorker = (
  workers: OmpWorkerSnapshot[],
  worker: OmpWorkerSnapshot
): OmpWorkerSnapshot[] => {
  const nextWorkers = workers.filter((item) => item.id !== worker.id);
  nextWorkers.push(worker);
  return sortWorkers(nextWorkers);
};

export const applyOmpWorkersEvent = (
  state: OmpWorkersState,
  event: OmpWorkersStreamEvent
): OmpWorkersState => {
  if (event.type === "snapshot") {
    const finishedSelectionIsActive = event.workers.some(
      (worker) => worker.id === state.finishedSelection?.id
    );

    return {
      ...state,
      workers: sortWorkers(event.workers),
      finishedSelection: finishedSelectionIsActive
        ? undefined
        : state.finishedSelection,
    };
  }

  if (event.type === "worker_started" || event.type === "worker_updated") {
    return {
      ...state,
      workers: upsertWorker(state.workers, event.worker),
      finishedSelection:
        event.worker.id === state.selectedWorkerId
          ? undefined
          : state.finishedSelection,
    };
  }

  return {
    ...state,
    workers: state.workers.filter((worker) => worker.id !== event.worker.id),
    finishedSelection:
      event.worker.id === state.selectedWorkerId
        ? event.worker
        : state.finishedSelection,
  };
};
