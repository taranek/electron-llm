import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createServer } from './server.js';
import { createModelManager } from './models.js';
import type {
  ElectronLLMProviderOptions,
  ModelDefinition,
  DownloadProgress,
  ServerOptions,
} from './types.js';

export interface ElectronLLMProvider {
  /** The AI SDK provider — use with generateText, streamText, etc. */
  provider: ReturnType<typeof createOpenAICompatible>;

  /** Get a chat model for use with the AI SDK */
  chatModel: (modelId?: string) => ReturnType<ReturnType<typeof createOpenAICompatible>['chatModel']>;

  /** Load a model by starting llama-server with the given model file */
  loadModel: (model: ModelDefinition) => Promise<void>;

  /** Unload the current model and stop the server */
  unloadModel: () => Promise<void>;

  /** Download a model from its URL */
  downloadModel: (model: ModelDefinition, onProgress?: (progress: DownloadProgress) => void) => Promise<void>;

  /** Check if a model is downloaded */
  isDownloaded: (model: ModelDefinition) => boolean;

  /** Delete a downloaded model */
  deleteModel: (model: ModelDefinition) => void;

  /** Get the currently loaded model ID, or null */
  currentModelId: () => string | null;

  /** Shut down everything (call before app quit) */
  dispose: () => Promise<void>;
}

export function createElectronLLMProvider(
  options: ElectronLLMProviderOptions = {},
): ElectronLLMProvider {
  const modelsDir = options.modelsDir ?? './models';
  const logFn = options.log === false
    ? () => {}
    : options.log ?? ((...args: any[]) => console.log('[electron-llm]', ...args));

  const server = createServer(options.server, logFn);
  const models = createModelManager(modelsDir, logFn);

  let loadedModelId: string | null = null;

  const aiProvider = createOpenAICompatible({
    name: 'electron-llm',
    baseURL: server.getBaseURL(),
  });

  async function loadModel(model: ModelDefinition): Promise<void> {
    const modelPath = models.getModelPath(model);
    if (!models.isDownloaded(model)) {
      throw new Error(`Model ${model.id} is not downloaded. Call downloadModel() first.`);
    }
    await server.start(modelPath);
    loadedModelId = model.id;
  }

  async function unloadModel(): Promise<void> {
    await server.stop();
    loadedModelId = null;
  }

  function chatModel(modelId?: string) {
    // llama-server serves a single model, the modelId in the API is ignored
    return aiProvider.chatModel(modelId ?? 'local');
  }

  return {
    provider: aiProvider,
    chatModel,
    loadModel,
    unloadModel,
    downloadModel: models.download,
    isDownloaded: models.isDownloaded,
    deleteModel: models.remove,
    currentModelId: () => loadedModelId,
    dispose: () => server.stop(),
  };
}
