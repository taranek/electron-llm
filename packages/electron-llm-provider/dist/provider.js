import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createServer } from './server.js';
import { createModelManager } from './models.js';
export function createElectronLLMProvider(options = {}) {
    const modelsDir = options.modelsDir ?? './models';
    const logFn = options.log === false
        ? () => { }
        : options.log ?? ((...args) => console.log('[electron-llm]', ...args));
    const server = createServer(options.server, logFn);
    const models = createModelManager(modelsDir, logFn);
    let loadedModelId = null;
    const aiProvider = createOpenAICompatible({
        name: 'electron-llm',
        baseURL: server.getBaseURL(),
    });
    async function loadModel(model) {
        const modelPath = models.getModelPath(model);
        if (!models.isDownloaded(model)) {
            throw new Error(`Model ${model.id} is not downloaded. Call downloadModel() first.`);
        }
        await server.start(modelPath);
        loadedModelId = model.id;
    }
    async function unloadModel() {
        await server.stop();
        loadedModelId = null;
    }
    function chatModel(modelId) {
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
//# sourceMappingURL=provider.js.map