import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const DEFAULT_PORT = 18080;
const DEFAULT_STARTUP_TIMEOUT = 120_000;
export function createServer(options = {}, log) {
    const port = options.port ?? DEFAULT_PORT;
    const gpuLayers = options.gpuLayers ?? 999;
    const contextSize = options.contextSize ?? 4096;
    const startupTimeout = options.startupTimeout ?? DEFAULT_STARTUP_TIMEOUT;
    const jinja = options.jinja ?? true;
    let state = {
        process: null,
        modelId: null,
        port,
    };
    function resolveBinary() {
        if (options.serverBinary)
            return options.serverBinary;
        // Check common locations
        const candidates = [
            path.join(process.cwd(), 'vendor', 'llama.cpp', 'build', 'bin', 'llama-server'),
            path.join(process.cwd(), 'node_modules', '.llama-server', 'llama-server'),
        ];
        for (const candidate of candidates) {
            if (fs.existsSync(candidate))
                return candidate;
        }
        // Fall back to PATH
        return 'llama-server';
    }
    async function start(modelPath) {
        await stop();
        const bin = resolveBinary();
        log('[server] Starting:', bin);
        log('[server] Model:', modelPath);
        log('[server] Port:', port);
        const args = [
            '-m', modelPath,
            '--port', String(port),
            '-ngl', String(gpuLayers),
            '-c', String(contextSize),
            '--no-mmap',
            '--reasoning-budget', '0',
        ];
        if (jinja)
            args.push('--jinja');
        if (options.extraArgs)
            args.push(...options.extraArgs);
        return new Promise((resolve, reject) => {
            const proc = spawn(bin, args);
            state.process = proc;
            let resolved = false;
            proc.stdout?.on('data', (data) => {
                log('[server stdout]', data.toString().trim());
            });
            proc.stderr?.on('data', (data) => {
                const text = data.toString();
                log('[server stderr]', text.trim());
                if (!resolved && (text.includes('listening') || text.includes('server is listening'))) {
                    resolved = true;
                    resolve();
                }
            });
            proc.on('error', (err) => {
                log('[server error]', err.message);
                if (!resolved) {
                    resolved = true;
                    reject(err);
                }
            });
            proc.on('exit', (code) => {
                log('[server exit]', code);
                state.process = null;
                state.modelId = null;
                if (!resolved) {
                    resolved = true;
                    reject(new Error(`llama-server exited with code ${code}`));
                }
            });
            setTimeout(() => {
                if (!resolved) {
                    resolved = true;
                    reject(new Error('llama-server startup timed out'));
                }
            }, startupTimeout);
        });
    }
    async function stop() {
        if (state.process) {
            log('[server] Stopping...');
            state.process.kill('SIGTERM');
            state.process = null;
            state.modelId = null;
            await new Promise((r) => setTimeout(r, 500));
        }
    }
    return {
        start,
        stop,
        getState: () => state,
        getBaseURL: () => `http://127.0.0.1:${port}/v1`,
    };
}
//# sourceMappingURL=server.js.map