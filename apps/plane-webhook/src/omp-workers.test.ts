import { describe, expect, it } from "bun:test";
import { createOmpWorkerStore } from "./omp-workers";

describe("createOmpWorkerStore", () => {
  it("starts a worker and exposes it in the active list", () => {
    const events: unknown[] = [];
    const store = createOmpWorkerStore({
      createId: () => "worker-test-1",
      now: () => new Date("2026-06-29T00:00:00.000Z"),
    });

    const unsubscribe = store.subscribe((event) => {
      events.push(event);
    });

    const worker = store.startWorker({
      deliveryId: "delivery-1",
      event: "issue",
      action: "created",
      reasons: ["agent_mention"],
    });

    unsubscribe();

    expect(worker).toEqual({
      id: "worker-test-1",
      deliveryId: "delivery-1",
      event: "issue",
      action: "created",
      reasons: ["agent_mention"],
      status: "queued",
      createdAt: "2026-06-29T00:00:00.000Z",
      text: "",
      textLength: 0,
    });
    expect(store.listWorkers()).toEqual([worker]);
    expect(events).toEqual([
      {
        type: "snapshot",
        workers: [],
      },
      {
        type: "worker_started",
        worker,
      },
    ]);
  });

  it("appends deltas and emits worker_updated", () => {
    const events: unknown[] = [];
    const store = createOmpWorkerStore({
      createId: () => "worker-test-1",
      now: () => new Date("2026-06-29T00:00:00.000Z"),
    });

    store.subscribe((event) => {
      events.push(event);
    });

    store.startWorker({
      deliveryId: "delivery-1",
      event: "issue",
      action: "created",
      reasons: ["agent_mention"],
    });

    store.appendDelta("worker-test-1", "hello");

    expect(store.listWorkers()).toEqual([
      {
        id: "worker-test-1",
        deliveryId: "delivery-1",
        event: "issue",
        action: "created",
        reasons: ["agent_mention"],
        status: "queued",
        createdAt: "2026-06-29T00:00:00.000Z",
        text: "hello",
        textLength: 5,
        lastDelta: "hello",
      },
    ]);
    expect(events.at(-1)).toEqual({
      type: "worker_updated",
      delta: "hello",
      worker: {
        id: "worker-test-1",
        deliveryId: "delivery-1",
        event: "issue",
        action: "created",
        reasons: ["agent_mention"],
        status: "queued",
        createdAt: "2026-06-29T00:00:00.000Z",
        text: "hello",
        textLength: 5,
        lastDelta: "hello",
      },
    });
  });

  it("finishes a worker, emits worker_finished, and removes it from active workers", () => {
    const events: unknown[] = [];
    const store = createOmpWorkerStore({
      createId: () => "worker-test-1",
      now: () => new Date("2026-06-29T00:00:00.000Z"),
    });

    store.subscribe((event) => {
      events.push(event);
    });

    store.startWorker({
      deliveryId: "delivery-1",
      event: "issue",
      action: "created",
      reasons: ["agent_mention"],
    });

    store.finishWorker("worker-test-1", { status: "completed" });

    expect(events.at(-1)).toEqual({
      type: "worker_finished",
      worker: {
        id: "worker-test-1",
        deliveryId: "delivery-1",
        event: "issue",
        action: "created",
        reasons: ["agent_mention"],
        status: "completed",
        createdAt: "2026-06-29T00:00:00.000Z",
        finishedAt: "2026-06-29T00:00:00.000Z",
        text: "",
        textLength: 0,
      },
    });
    expect(store.listWorkers()).toEqual([]);
  });

  it("replays an immediate snapshot of active workers to new subscribers", () => {
    const store = createOmpWorkerStore({
      createId: () => "worker-test-1",
      now: () => new Date("2026-06-29T00:00:00.000Z"),
    });

    store.startWorker({
      deliveryId: "delivery-1",
      event: "issue",
      action: "created",
      reasons: ["agent_mention"],
    });

    const events: unknown[] = [];
    store.subscribe((event) => {
      events.push(event);
    });

    expect(events).toEqual([
      {
        type: "snapshot",
        workers: [
          {
            id: "worker-test-1",
            deliveryId: "delivery-1",
            event: "issue",
            action: "created",
            reasons: ["agent_mention"],
            status: "queued",
            createdAt: "2026-06-29T00:00:00.000Z",
            text: "",
            textLength: 0,
          },
        ],
      },
    ]);
  });
});
