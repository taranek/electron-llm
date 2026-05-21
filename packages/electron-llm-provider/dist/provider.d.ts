import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { ElectronLLMProviderOptions, ModelDefinition, DownloadProgress } from './types.js';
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
export declare function createElectronLLMProvider(options?: ElectronLLMProviderOptions): ElectronLLMProvider;
//# sourceMappingURL=provider.d.ts.map