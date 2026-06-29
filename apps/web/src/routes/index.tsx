import { Badge } from "@plane-webhook/ui/components/badge";
import { Button } from "@plane-webhook/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@plane-webhook/ui/components/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@plane-webhook/ui/components/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@plane-webhook/ui/components/empty";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@plane-webhook/ui/components/message-scroller";
import { Separator } from "@plane-webhook/ui/components/separator";
import { Skeleton } from "@plane-webhook/ui/components/skeleton";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  applyOmpWorkersEvent,
  createOmpWorkersEventSource,
  type OmpWorkerSnapshot,
  type OmpWorkersState,
  type OmpWorkersStreamEvent,
} from "@/lib/omp-workers";

export const Route = createFileRoute("/")({
  component: HomeComponent,
});

type ConnectionState = "connected" | "connecting" | "reconnecting";

const connectionBadgeVariant: Record<
  ConnectionState,
  "default" | "outline" | "secondary"
> = {
  connected: "secondary",
  connecting: "outline",
  reconnecting: "default",
};

const workerStatusBadgeVariant: Record<
  OmpWorkerSnapshot["status"],
  "default" | "destructive" | "outline" | "secondary"
> = {
  queued: "outline",
  running: "default",
  completed: "secondary",
  failed: "destructive",
  skipped: "outline",
};

const streamLineBreakPattern = /\r?\n/;

const workerSkeletonIds = [
  "worker-skeleton-1",
  "worker-skeleton-2",
  "worker-skeleton-3",
] as const;

const renderLocalTimestamp = (value: string): string =>
  new Date(value).toLocaleTimeString();

const renderWorkerStreamLine = (line: string): string =>
  line.length > 0 ? line : " ";

function HomeComponent() {
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("connecting");
  const [hasReceivedSnapshot, setHasReceivedSnapshot] = useState(false);
  const [workerState, setWorkerState] = useState<OmpWorkersState>({
    workers: [],
  });
  const [retainedSelectedWorker, setRetainedSelectedWorker] =
    useState<OmpWorkerSnapshot>();

  useEffect(() => {
    const eventSource = createOmpWorkersEventSource();
    const applyEvent = (streamEvent: OmpWorkersStreamEvent): void => {
      setWorkerState((currentState) =>
        applyOmpWorkersEvent(currentState, streamEvent)
      );
      setHasReceivedSnapshot(true);
    };
    const handleMessageEvent = (event: MessageEvent<string>): void => {
      applyEvent(JSON.parse(event.data) as OmpWorkersStreamEvent);
    };

    setConnectionState("connecting");

    eventSource.addEventListener("snapshot", handleMessageEvent);
    eventSource.addEventListener("worker_started", handleMessageEvent);
    eventSource.addEventListener("worker_updated", handleMessageEvent);
    eventSource.addEventListener("worker_finished", handleMessageEvent);
    eventSource.addEventListener("open", () => {
      setConnectionState("connected");
    });
    eventSource.addEventListener("error", () => {
      setConnectionState("reconnecting");
    });

    return () => {
      eventSource.close();
    };
  }, []);

  const selectedWorker = useMemo(() => {
    if (!workerState.selectedWorkerId) {
      return;
    }

    if (workerState.finishedSelection?.id === workerState.selectedWorkerId) {
      return workerState.finishedSelection;
    }

    return workerState.workers.find(
      (worker) => worker.id === workerState.selectedWorkerId
    );
  }, [
    workerState.finishedSelection,
    workerState.selectedWorkerId,
    workerState.workers,
  ]);

  useEffect(() => {
    if (!workerState.selectedWorkerId) {
      setRetainedSelectedWorker(undefined);
      return;
    }

    if (selectedWorker) {
      setRetainedSelectedWorker(selectedWorker);
    }
  }, [selectedWorker, workerState.selectedWorkerId]);

  const displayedWorker = useMemo(() => {
    if (selectedWorker) {
      return selectedWorker;
    }

    if (retainedSelectedWorker?.id === workerState.selectedWorkerId) {
      return retainedSelectedWorker;
    }
  }, [retainedSelectedWorker, selectedWorker, workerState.selectedWorkerId]);

  const streamItems = useMemo(() => {
    if (!displayedWorker) {
      return [];
    }

    let offset = 0;

    return displayedWorker.text.split(streamLineBreakPattern).map((line) => {
      const item = {
        key: `${displayedWorker.id}-${offset}`,
        line,
      };

      offset += line.length + 1;
      return item;
    });
  }, [displayedWorker]);

  let workerContent: React.ReactNode;

  if (!hasReceivedSnapshot) {
    workerContent = (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {workerSkeletonIds.map((skeletonId) => (
          <Card key={skeletonId}>
            <CardHeader className="gap-2">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-4 w-32" />
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Skeleton className="h-5 w-20" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </CardContent>
            <CardFooter className="justify-between">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-7 w-24" />
            </CardFooter>
          </Card>
        ))}
      </div>
    );
  } else if (workerState.workers.length === 0) {
    workerContent = (
      <Empty className="border border-dashed">
        <EmptyHeader>
          <EmptyTitle>No active OMP workers</EmptyTitle>
          <EmptyDescription>
            Worker cards appear here while webhook-triggered OMP runs are queued
            or running.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  } else {
    workerContent = (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {workerState.workers.map((worker) => (
          <Card className="flex flex-col" key={worker.id}>
            <CardHeader className="gap-1">
              <CardTitle className="break-all font-medium text-sm">
                {worker.deliveryId}
              </CardTitle>
              <CardDescription>
                {worker.event} / {worker.action}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={workerStatusBadgeVariant[worker.status]}>
                  {worker.status}
                </Badge>
                <Badge variant="outline">
                  {worker.textLength} chars streamed
                </Badge>
              </div>
              <div className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Reasons</span>
                <span className="text-muted-foreground">
                  {worker.reasons.join(", ")}
                </span>
              </div>
              {worker.lastDelta ? (
                <div className="flex flex-col gap-1 text-sm">
                  <span className="font-medium">Latest output</span>
                  <p className="line-clamp-2 whitespace-pre-wrap font-mono text-muted-foreground">
                    {worker.lastDelta}
                  </p>
                </div>
              ) : null}
            </CardContent>
            <CardFooter className="items-center justify-between gap-3">
              <span className="text-muted-foreground text-xs">
                Created {renderLocalTimestamp(worker.createdAt)}
              </span>
              <Button
                onClick={() => {
                  setWorkerState((currentState) => ({
                    ...currentState,
                    selectedWorkerId: worker.id,
                  }));
                }}
                type="button"
                variant="outline"
              >
                Open stream
              </Button>
            </CardFooter>
          </Card>
        ))}
      </div>
    );
  }

  return (
    <div className="container mx-auto flex h-full max-w-7xl flex-col gap-6 px-4 py-6">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="font-semibold text-2xl tracking-tight">
              OMP workers
            </h1>
            <p className="text-muted-foreground text-sm">
              Read-only view of queued and running webhook-triggered OMP work.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={connectionBadgeVariant[connectionState]}>
              {connectionState}
            </Badge>
            <Badge variant="outline">{workerState.workers.length} active</Badge>
          </div>
        </div>
        <Separator />
      </header>

      {workerContent}

      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            setRetainedSelectedWorker(undefined);
            setWorkerState((currentState) => ({
              ...currentState,
              selectedWorkerId: undefined,
            }));
          }
        }}
        open={workerState.selectedWorkerId !== undefined}
      >
        <DialogContent className="h-[calc(100svh-2rem)] w-[calc(100vw-2rem)] max-w-none p-0">
          <div className="flex h-full flex-col">
            <DialogHeader className="border-b px-6 py-4">
              <DialogTitle>
                OMP worker{" "}
                {displayedWorker?.deliveryId ?? workerState.selectedWorkerId}
              </DialogTitle>
              <DialogDescription>
                Read-only live stream for this worker.
              </DialogDescription>
            </DialogHeader>

            {displayedWorker ? (
              <MessageScrollerProvider>
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="flex flex-wrap items-center gap-2 border-b px-6 py-3">
                    <Badge
                      variant={workerStatusBadgeVariant[displayedWorker.status]}
                    >
                      {displayedWorker.status}
                    </Badge>
                    <Badge variant="outline">
                      {displayedWorker.textLength} chars streamed
                    </Badge>
                    {displayedWorker.promptAccepted === undefined ? null : (
                      <Badge variant="outline">
                        prompt accepted:{" "}
                        {displayedWorker.promptAccepted ? "yes" : "no"}
                      </Badge>
                    )}
                    {displayedWorker.modelFallbackMessage ? (
                      <Badge variant="outline">
                        {displayedWorker.modelFallbackMessage}
                      </Badge>
                    ) : null}
                    {displayedWorker.error ? (
                      <Badge variant="destructive">
                        {displayedWorker.error}
                      </Badge>
                    ) : null}
                  </div>
                  <MessageScroller className="flex-1">
                    <MessageScrollerViewport>
                      <MessageScrollerContent className="gap-3 px-6 py-4">
                        {streamItems.map((item, index) => (
                          <MessageScrollerItem
                            key={item.key}
                            scrollAnchor={index === streamItems.length - 1}
                          >
                            <div className="whitespace-pre-wrap font-mono text-sm">
                              {renderWorkerStreamLine(item.line)}
                            </div>
                          </MessageScrollerItem>
                        ))}
                      </MessageScrollerContent>
                    </MessageScrollerViewport>
                    <MessageScrollerButton className="absolute right-4 bottom-4" />
                  </MessageScroller>
                </div>
              </MessageScrollerProvider>
            ) : (
              <div className="flex flex-1 items-center justify-center px-6 py-8">
                <div className="flex max-w-md flex-col gap-2 text-center">
                  <h2 className="font-semibold text-lg">
                    Worker no longer active
                  </h2>
                  <p className="text-muted-foreground text-sm">
                    This worker finished before its final snapshot was retained.
                  </p>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
