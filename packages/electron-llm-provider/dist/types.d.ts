import type { ChildProcess } from 'node:child_process';
export interface ModelDefinition {
    /** Unique model identifier */
    id: string;
    /** Human-readable name */
    name: string;
    /** Display size (e.g. "3.1 GB") */
    size: string;
    /** Direct download URL for the GGUF file */
    url: string;
    /** Filename of the GGUF file */
    filename: string;
}
export interface ServerOptions {
    /** Port for llama-server (default: 18080) */
    port?: number;
    /** Number of GPU layers to offload. Use 999 for all. (default: 999) */
    gpuLayers?: number;
    /** Context size in tokens (default: 4096) */
    contextSize?: number;
    /** Path to llama-server binary. If not set, uses bundled or PATH lookup. */
    serverBinary?: string;
    /** Additional CLI args to pass to llama-server */
    extraArgs?: string[];
    /** Startup timeout in ms (default: 120000) */
    startupTimeout?: number;
    /** Enable Jinja templates for tool call support (default: true) */
    jinja?: boolean;
}
export interface ElectronLLMProviderOptions {
    /** Directory to store downloaded models. Defaults to app.getPath('userData')/models */
    modelsDir?: string;
    /** Server configuration */
    server?: ServerOptions;
    /** Logging function. Set to false to disable. Defaults to console.log. */
    log?: ((...args: any[]) => void) | false;
}
export interface DownloadProgress {
    modelId: string;
    downloaded: number;
    total: number;
    percent: number;
}
export interface ServerState {
    process: ChildProcess | null;
    modelId: string | null;
    port: number;
}
//# sourceMappingURL=types.d.ts.map