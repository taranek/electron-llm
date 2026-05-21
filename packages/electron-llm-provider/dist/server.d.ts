import type { ServerOptions, ServerState } from './types.js';
export declare function createServer(options: ServerOptions | undefined, log: (...args: any[]) => void): {
    start: (modelPath: string) => Promise<void>;
    stop: () => Promise<void>;
    getState: () => ServerState;
    getBaseURL: () => string;
};
//# sourceMappingURL=server.d.ts.map