import { describe, expect, it } from "bun:test";
import {
  applyOmpWorkersEvent,
  type OmpWorkerSnapshot,
  type OmpWorkersState,
} from "./omp-workers";

const baseWorker = (
  overrides: Partial<OmpWorkerSnapshot> = {}
): OmpWorkerSnapshot => ({
  id: "worker-1",
  deliveryId: "delivery-1",
  event: "issue",
  action: "created",
  reasons: ["agent_mention"],
  status: "queued",
  createdAt: "2026-06-29T00:00:00.000Z",
  text: "",
  textLength: 0,
  ...overrides,
});

const emptyState = (): OmpWorkersState => ({
  workers: [],
});

describe("applyOmpWorkersEvent", () => {
  it("replaces active workers on snapshot and clears finishedSelection when active again", () => {
    const worker = baseWorker();
    const state: OmpWorkersState = {
      workers: [],
      selectedWorkerId: "worker-1",
      finishedSelection: worker,
    };

    expect(
      applyOmpWorkersEvent(state, {
        type: "snapshot",
        workers: [worker],
      })
    ).toEqual({
      workers: [worker],
      selectedWorkerId: "worker-1",
      finishedSelection: undefined,
    });
  });

  it("upserts worker_started and worker_updated events in createdAt order", () => {
    const laterWorker = baseWorker({
      id: "worker-2",
      createdAt: "2026-06-29T00:00:02.000Z",
    });
    const earlierWorker = baseWorker({
      id: "worker-1",
      createdAt: "2026-06-29T00:00:01.000Z",
      text: "hello",
      textLength: 5,
      lastDelta: "hello",
      status: "running",
    });
    const state = emptyState();

    const afterLaterStart = applyOmpWorkersEvent(state, {
      type: "worker_started",
      worker: laterWorker,
    });
    const afterEarlierUpdate = applyOmpWorkersEvent(afterLaterStart, {
      type: "worker_updated",
      delta: "hello",
      worker: earlierWorker,
    });

    expect(afterEarlierUpdate).toEqual({
      workers: [earlierWorker, laterWorker],
      finishedSelection: undefined,
    });
  });

  it("removes a finished selected worker from cards and preserves final snapshot in the dialog state", () => {
    const activeWorker = baseWorker({
      id: "worker-1",
      status: "running",
      text: "hello",
      textLength: 5,
    });
    const finishedWorker = baseWorker({
      ...activeWorker,
      status: "completed",
      finishedAt: "2026-06-29T00:00:03.000Z",
    });
    const state: OmpWorkersState = {
      workers: [activeWorker],
      selectedWorkerId: "worker-1",
    };

    expect(
      applyOmpWorkersEvent(state, {
        type: "worker_finished",
        worker: finishedWorker,
      })
    ).toEqual({
      workers: [],
      selectedWorkerId: "worker-1",
      finishedSelection: finishedWorker,
    });
  });
});
