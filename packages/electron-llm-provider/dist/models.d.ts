import type { ModelDefinition, DownloadProgress } from './types.js';
export declare function createModelManager(modelsDir: string, log: (...args: any[]) => void): {
    getModelPath: (model: ModelDefinition) => string;
    isDownloaded: (model: ModelDefinition) => boolean;
    download: (model: ModelDefinition, onProgress?: (progress: DownloadProgress) => void) => Promise<void>;
    remove: (model: ModelDefinition) => void;
    ensureDir: () => void;
};
//# sourceMappingURL=models.d.ts.map