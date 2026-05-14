import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import { ChildProcess, spawn } from 'node:child_process';
import started from 'electron-squirrel-startup';

if (started) {
  app.quit();
}

function log(...args: any[]) {
  console.log('[main]', ...args);
}

// ---- Llama server management ----
let llamaServerProcess: ChildProcess | null = null;
let currentModelId: string | null = null;
const LLAMA_PORT = 18080;

function getLlamaServerBin(): string {
  // In dev, use the vendor build
  const devPath = path.join(app.getAppPath(), 'vendor', 'llama.cpp', 'build', 'bin', 'llama-server');
  if (fs.existsSync(devPath)) return devPath;
  // Fallback: check if it's on PATH
  return 'llama-server';
}

function getModelsDir(): string {
  const dir = path.join(app.getPath('userData'), 'models');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

const AVAILABLE_MODELS = [
  {
    id: 'gemma-4-e2b',
    name: 'Gemma 4 E2B Instruct (Q4_K_M)',
    size: '3.1 GB',
    url: 'https://huggingface.co/unsloth/gemma-4-E2B-it-GGUF/resolve/main/gemma-4-E2B-it-Q4_K_M.gguf',
    filename: 'gemma-4-E2B-it-Q4_K_M.gguf',
  },
  {
    id: 'gemma-4-e4b',
    name: 'Gemma 4 E4B Instruct (Q4_K_M)',
    size: '5.0 GB',
    url: 'https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF/resolve/main/gemma-4-E4B-it-Q4_K_M.gguf',
    filename: 'gemma-4-E4B-it-Q4_K_M.gguf',
  },
  {
    id: 'llama-3.2-1b',
    name: 'Llama 3.2 1B Instruct (Q4_K_M)',
    size: '0.8 GB',
    url: 'https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q4_K_M.gguf',
    filename: 'Llama-3.2-1B-Instruct-Q4_K_M.gguf',
  },
  {
    id: 'llama-3.2-3b',
    name: 'Llama 3.2 3B Instruct (Q4_K_M)',
    size: '2.0 GB',
    url: 'https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf',
    filename: 'Llama-3.2-3B-Instruct-Q4_K_M.gguf',
  },
  {
    id: 'qwen2.5-3b',
    name: 'Qwen 2.5 3B Instruct (Q4_K_M)',
    size: '2.0 GB',
    url: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf',
    filename: 'qwen2.5-3b-instruct-q4_k_m.gguf',
  },
  {
    id: 'phi-3.5-mini',
    name: 'Phi-3.5 Mini 3.8B Instruct (Q4_K_M)',
    size: '2.3 GB',
    url: 'https://huggingface.co/bartowski/Phi-3.5-mini-instruct-GGUF/resolve/main/Phi-3.5-mini-instruct-Q4_K_M.gguf',
    filename: 'Phi-3.5-mini-instruct-Q4_K_M.gguf',
  },
];

// Built-in tools for the model
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'getCurrentDateTime',
      description: 'Get the current date and time',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate',
      description: 'Evaluate a math expression. Supports +, -, *, /, **, %, Math.sqrt, etc.',
      parameters: {
        type: 'object',
        properties: { expression: { type: 'string', description: 'The math expression' } },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'readFile',
      description: 'Read the contents of a file at the given absolute path.',
      parameters: {
        type: 'object',
        properties: { filePath: { type: 'string', description: 'Absolute path to the file' } },
        required: ['filePath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'listDirectory',
      description: 'List files and directories at the given absolute path.',
      parameters: {
        type: 'object',
        properties: { dirPath: { type: 'string', description: 'Absolute path to the directory' } },
        required: ['dirPath'],
      },
    },
  },
];

function executeToolCall(name: string, args: any): string {
  log('[tool]', name, JSON.stringify(args));
  switch (name) {
    case 'getCurrentDateTime': {
      const result = new Date().toLocaleString();
      log('[tool result]', result);
      return result;
    }
    case 'calculate': {
      try {
        const result = new Function(`"use strict"; return (${args.expression})`)();
        log('[tool result]', result);
        return String(result);
      } catch {
        return 'Error: could not evaluate expression';
      }
    }
    case 'readFile': {
      try {
        const content = fs.readFileSync(args.filePath, 'utf-8');
        return content.length > 4000 ? content.slice(0, 4000) + '\n... (truncated)' : content;
      } catch (err: any) {
        return `Error: ${err.message}`;
      }
    }
    case 'listDirectory': {
      try {
        const entries = fs.readdirSync(args.dirPath, { withFileTypes: true });
        return entries.map((e) => `${e.isDirectory() ? '[dir]' : '[file]'} ${e.name}`).join('\n');
      } catch (err: any) {
        return `Error: ${err.message}`;
      }
    }
    default:
      return `Unknown tool: ${name}`;
  }
}

// ---- Llama server lifecycle ----
async function startLlamaServer(modelPath: string): Promise<void> {
  await stopLlamaServer();

  const bin = getLlamaServerBin();
  log('Starting llama-server:', bin);
  log('Model:', modelPath);

  return new Promise((resolve, reject) => {
    const proc = spawn(bin, [
      '-m', modelPath,
      '--port', String(LLAMA_PORT),
      '-ngl', '999', // offload all layers to GPU (Metal)
      '-c', '4096',
      '--no-mmap',
      '--jinja',     // enable Jinja chat templates for proper tool call handling
    ]);

    llamaServerProcess = proc;

    proc.stdout?.on('data', (data: Buffer) => {
      const text = data.toString();
      log('[llama-server stdout]', text.trim());
    });

    proc.stderr?.on('data', (data: Buffer) => {
      const text = data.toString();
      log('[llama-server stderr]', text.trim());
      // llama-server logs "listening on port" to stderr when ready
      if (text.includes('listening') || text.includes('server is listening')) {
        resolve();
      }
    });

    proc.on('error', (err) => {
      log('[llama-server error]', err.message);
      reject(err);
    });

    proc.on('exit', (code) => {
      log('[llama-server exit]', code);
      llamaServerProcess = null;
    });

    // Timeout: if server doesn't start in 120s, reject
    setTimeout(() => {
      if (llamaServerProcess === proc) {
        reject(new Error('llama-server startup timed out'));
      }
    }, 120000);
  });
}

async function stopLlamaServer(): Promise<void> {
  if (llamaServerProcess) {
    log('Stopping llama-server...');
    llamaServerProcess.kill('SIGTERM');
    llamaServerProcess = null;
    // Give it a moment to shut down
    await new Promise((r) => setTimeout(r, 500));
  }
}

// ---- OpenAI-compatible API calls to llama-server ----
async function chatCompletion(
  messages: Array<{ role: string; content?: string; tool_call_id?: string; tool_calls?: any[] }>,
  useTools: boolean,
  onChunk: (text: string) => void,
  onToolCall: (name: string, args: any) => void,
  signal: AbortSignal,
): Promise<string> {
  const body: any = {
    model: 'local',
    messages,
    max_tokens: 1024,
    temperature: 0.7,
    stream: true,
  };

  if (useTools && TOOLS.length > 0) {
    body.tools = TOOLS;
  }

  log('Sending chat completion, messages:', messages.length, 'useTools:', useTools);

  const response = await fetch(`http://127.0.0.1:${LLAMA_PORT}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`llama-server error ${response.status}: ${errText}`);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('No response body');

  const decoder = new TextDecoder();
  let fullText = '';
  let toolCalls: Array<{ id: string; name: string; arguments: string }> = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunk = decoder.decode(value, { stream: true });
    const lines = chunk.split('\n');

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (data === '[DONE]') continue;

      try {
        const parsed = JSON.parse(data);
        const delta = parsed.choices?.[0]?.delta;
        if (!delta) continue;

        // Text content
        if (delta.content) {
          fullText += delta.content;
          onChunk(delta.content);
        }

        // Tool calls (streamed incrementally)
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            if (!toolCalls[idx]) {
              toolCalls[idx] = { id: tc.id || `call_${idx}`, name: '', arguments: '' };
            }
            if (tc.function?.name) toolCalls[idx].name += tc.function.name;
            if (tc.function?.arguments) toolCalls[idx].arguments += tc.function.arguments;
          }
        }
      } catch {
        // skip malformed JSON lines
      }
    }
  }

  // If the model made tool calls, execute them and continue
  if (toolCalls.length > 0 && toolCalls[0].name) {
    // Add assistant message with tool calls
    const assistantMsg: any = { role: 'assistant', content: fullText || null, tool_calls: [] };
    for (const tc of toolCalls) {
      assistantMsg.tool_calls.push({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments },
      });
    }
    messages.push(assistantMsg);

    // Execute each tool and add results
    for (const tc of toolCalls) {
      let args: any = {};
      try { args = JSON.parse(tc.arguments); } catch {}
      onToolCall(tc.name, args);
      const result = executeToolCall(tc.name, args);
      messages.push({ role: 'tool', content: result, tool_call_id: tc.id });
    }

    // Continue the conversation with tool results (non-recursive, one round)
    const followUp = await chatCompletionSimple(messages, signal);
    if (followUp) {
      onChunk(followUp);
      fullText += followUp;
    }
  }

  return fullText;
}

// Simple non-streaming follow-up after tool calls
async function chatCompletionSimple(
  messages: Array<{ role: string; content?: string; tool_call_id?: string; tool_calls?: any[] }>,
  signal: AbortSignal,
): Promise<string> {
  log('Follow-up completion after tool calls');
  const body = {
    model: 'local',
    messages,
    max_tokens: 1024,
    temperature: 0.7,
    stream: false,
  };

  const response = await fetch(`http://127.0.0.1:${LLAMA_PORT}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`llama-server error ${response.status}: ${errText}`);
  }

  const result = await response.json() as any;
  return result.choices?.[0]?.message?.content || '';
}

// ---- Download helpers ----
const activeDownloads = new Map<string, http.ClientRequest>();

function followRedirects(url: string, callback: (res: http.IncomingMessage) => void) {
  const proto = url.startsWith('https') ? https : http;
  proto.get(url, (res) => {
    if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      followRedirects(res.headers.location, callback);
    } else {
      callback(res);
    }
  });
}

// ---- IPC Handlers ----
let activeAbort: AbortController | null = null;
// Conversation history per session
let conversationMessages: Array<{ role: string; content?: string; tool_call_id?: string; tool_calls?: any[] }> = [];

function setupIpcHandlers() {
  ipcMain.handle('get-available-models', () => {
    const modelsDir = getModelsDir();
    return AVAILABLE_MODELS.map((m) => ({
      ...m,
      downloaded: fs.existsSync(path.join(modelsDir, m.filename)),
    }));
  });

  ipcMain.handle('download-model', (event, modelId: string) => {
    const model = AVAILABLE_MODELS.find((m) => m.id === modelId);
    if (!model) return { error: 'Model not found' };

    const modelsDir = getModelsDir();
    const destPath = path.join(modelsDir, model.filename);

    if (fs.existsSync(destPath)) {
      return { success: true, alreadyDownloaded: true };
    }

    const tmpPath = destPath + '.tmp';
    const fileStream = fs.createWriteStream(tmpPath);

    return new Promise((resolve) => {
      followRedirects(model.url, (res) => {
        if (!res.statusCode || res.statusCode >= 400) {
          fileStream.close();
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          resolve({ error: `HTTP ${res.statusCode}` });
          return;
        }

        const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
        let downloadedBytes = 0;

        res.on('data', (chunk: Buffer) => {
          downloadedBytes += chunk.length;
          const sender = event.sender;
          if (!sender.isDestroyed()) {
            sender.send('download-progress', {
              modelId,
              downloaded: downloadedBytes,
              total: totalBytes,
              percent: totalBytes > 0 ? Math.round((downloadedBytes / totalBytes) * 100) : 0,
            });
          }
        });

        res.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close();
          fs.renameSync(tmpPath, destPath);
          resolve({ success: true });
        });

        fileStream.on('error', (err) => {
          fileStream.close();
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          resolve({ error: err.message });
        });
      });
    });
  });

  ipcMain.handle('cancel-download', (_event, modelId: string) => {
    const req = activeDownloads.get(modelId);
    if (req) {
      req.destroy();
      activeDownloads.delete(modelId);
    }
    const model = AVAILABLE_MODELS.find((m) => m.id === modelId);
    if (model) {
      const tmpPath = path.join(getModelsDir(), model.filename + '.tmp');
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    }
  });

  ipcMain.handle('delete-model', (_event, modelId: string) => {
    const model = AVAILABLE_MODELS.find((m) => m.id === modelId);
    if (!model) return { error: 'Model not found' };
    const filePath = path.join(getModelsDir(), model.filename);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return { success: true };
  });

  // ---- LLM session management ----
  ipcMain.handle('load-model', async (_event, modelId: string) => {
    log('load-model requested:', modelId);
    const model = AVAILABLE_MODELS.find((m) => m.id === modelId);
    if (!model) return { error: 'Model not found' };

    const modelPath = path.join(getModelsDir(), model.filename);
    log('Model path:', modelPath);
    if (!fs.existsSync(modelPath)) return { error: 'Model file not found. Download it first.' };

    try {
      await startLlamaServer(modelPath);
      currentModelId = modelId;
      conversationMessages = [
        { role: 'system', content: 'You are a helpful assistant. Answer the user\'s questions directly and concisely.' },
      ];
      log('Model loaded and server ready:', model.name);
      return { success: true };
    } catch (err: any) {
      log('load-model error:', err);
      return { error: err.message || String(err) };
    }
  });

  ipcMain.handle('unload-model', async () => {
    await stopLlamaServer();
    currentModelId = null;
    conversationMessages = [];
    return { success: true };
  });

  ipcMain.handle('send-prompt', async (event, text: string, useTools: boolean) => {
    log('send-prompt:', JSON.stringify(text), 'useTools:', useTools);
    if (!llamaServerProcess) return { error: 'No model loaded' };

    const sender = event.sender;
    activeAbort = new AbortController();
    const startTime = Date.now();

    conversationMessages.push({ role: 'user', content: text });

    try {
      const response = await chatCompletion(
        conversationMessages,
        useTools,
        (chunk) => {
          if (!sender.isDestroyed()) {
            sender.send('llm-text-chunk', chunk);
          }
        },
        (name, args) => {
          log('[function call]', name, JSON.stringify(args));
          if (!sender.isDestroyed()) {
            sender.send('llm-tool-call', { name, params: args });
          }
        },
        activeAbort.signal,
      );

      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      log(`Prompt complete in ${elapsed}s, response length: ${response.length}`);

      // Add assistant response to conversation history
      conversationMessages.push({ role: 'assistant', content: response });

      activeAbort = null;
      return { success: true, response };
    } catch (err: any) {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      log(`Prompt error after ${elapsed}s:`, err.name, err.message);
      activeAbort = null;
      if (err.name === 'AbortError') {
        return { success: true, response: '', aborted: true };
      }
      return { error: err.message || String(err) };
    }
  });

  ipcMain.handle('stop-generation', () => {
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
  });

  ipcMain.handle('get-loaded-model', () => {
    return currentModelId;
  });
}

const createWindow = () => {
  const mainWindow = new BrowserWindow({
    width: 1000,
    height: 700,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }
};

app.on('ready', async () => {
  setupIpcHandlers();
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on('before-quit', async () => {
  await stopLlamaServer();
});
