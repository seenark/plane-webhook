import {
  type AgentSessionEvent,
  type CreateAgentSessionOptions,
  type CustomTool,
  createAgentSession,
  discoverAuthStorage,
  ModelRegistry,
  SessionManager,
} from "@oh-my-pi/pi-coding-agent";
import {
  createPlaneWebhookOmpPrompt,
  type OmpPlaneWebhookRunInput,
  type OmpPlaneWebhookRunner,
  type OmpPlaneWebhookRunResult,
} from "./plane-webhook";

// biome-ignore lint/performance/noBarrelFile: plan requires root re-exports for package consumers.
export {
  type CreatePlaneOmpToolsOptions,
  createPlaneApiClient,
  createPlaneOmpTools,
  type PlaneApiClient,
  type PlaneApiClientOptions,
  type PlaneApiMethod,
  type PlaneApiRequestInput,
  type PlaneApiResponseDetails,
} from "./plane-tools";

interface OmpPlaneWebhookSession {
  dispose(): Promise<void>;
  prompt(text: string): Promise<boolean>;
  subscribe(listener: (event: AgentSessionEvent) => void): () => void;
}

interface OmpPlaneWebhookSessionFactoryResult {
  modelFallbackMessage?: string;
  session: OmpPlaneWebhookSession;
}

export type OmpPlaneWebhookSessionFactory =
  () => Promise<OmpPlaneWebhookSessionFactoryResult>;

export interface CreateOmpPlaneWebhookRunnerOptions {
  createSession?: OmpPlaneWebhookSessionFactory;
  customTools?: CustomTool[];
  cwd?: string;
  systemPrompt?: CreateAgentSessionOptions["systemPrompt"];
  thinkingLevel?: CreateAgentSessionOptions["thinkingLevel"];
}

const createDefaultSessionFactory = (
  options: CreateOmpPlaneWebhookRunnerOptions
): OmpPlaneWebhookSessionFactory => {
  let authStoragePromise: ReturnType<typeof discoverAuthStorage> | undefined;
  let modelRegistryPromise: Promise<ModelRegistry> | undefined;

  return async () => {
    authStoragePromise ??= discoverAuthStorage();
    modelRegistryPromise ??= (async () => {
      const authStorage = await authStoragePromise;
      const modelRegistry = new ModelRegistry(authStorage);
      await modelRegistry.refresh();
      return modelRegistry;
    })();

    const [authStorage, modelRegistry] = await Promise.all([
      authStoragePromise,
      modelRegistryPromise,
    ]);
    const model = modelRegistry.getAvailable()[0];

    if (!model) {
      throw new Error("No available OMP model is configured");
    }

    const result = await createAgentSession({
      sessionManager: SessionManager.inMemory(),
      authStorage,
      modelRegistry,
      model,
      thinkingLevel:
        options.thinkingLevel ??
        ("medium" as CreateAgentSessionOptions["thinkingLevel"]),
      systemPrompt: options.systemPrompt,
      customTools: options.customTools ?? [],
      cwd: options.cwd ?? process.cwd(),
      enableLsp: true,
      enableMCP: false,
    });

    return {
      session: result.session,
      modelFallbackMessage: result.modelFallbackMessage,
    };
  };
};

export const createOmpPlaneWebhookRunner = (
  options: CreateOmpPlaneWebhookRunnerOptions = {}
): OmpPlaneWebhookRunner => {
  const createSession =
    options.createSession ?? createDefaultSessionFactory(options);

  return {
    run: async (
      input: OmpPlaneWebhookRunInput
    ): Promise<OmpPlaneWebhookRunResult> => {
      const prompt = createPlaneWebhookOmpPrompt(input);
      const { session, modelFallbackMessage } = await createSession();
      let text = "";
      let unsubscribe: () => void = () => undefined;

      try {
        unsubscribe = session.subscribe((event) => {
          if (event.type !== "message_update") {
            return;
          }

          if (event.assistantMessageEvent.type !== "text_delta") {
            return;
          }

          if (typeof event.assistantMessageEvent.delta !== "string") {
            return;
          }

          input.logEvent?.({
            message: "plane_webhook_omp_session_event",
            deliveryId: input.deliveryId,
            eventType: "message_update",
            content: event.assistantMessageEvent.delta,
          });

          text += event.assistantMessageEvent.delta;
        });

        const promptAccepted = await session.prompt(prompt);

        return {
          promptAccepted,
          text,
          ...(modelFallbackMessage ? { modelFallbackMessage } : {}),
        };
      } finally {
        unsubscribe();
        await session.dispose();
      }
    },
  };
};
