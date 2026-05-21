import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import { streamText, generateText, tool, stepCountIs } from 'ai';
import { z } from 'zod';
import fs from 'node:fs';
import started from 'electron-squirrel-startup';
import {
  createElectronLLMProvider,
  type ModelDefinition,
} from 'electron-llm-provider';

if (started) {
  app.quit();
}

function log(...args: any[]) {
  console.log('[main]', ...args);
}

// ---- Provider setup ----
let llmProvider: ReturnType<typeof createElectronLLMProvider>;

const AVAILABLE_MODELS: ModelDefinition[] = [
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

// ---- Conversation state ----
let conversationMessages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> = [];

function resetConversation() {
  conversationMessages = [
    { role: 'system', content: 'You are a helpful assistant. Answer the user directly and concisely. Do NOT explain your reasoning or thought process. Do NOT describe what tools you are calling or why. Just answer the question using the tool results.' },
  ];
}

// ---- IPC Handlers ----
let activeAbort: AbortController | null = null;

function setupIpcHandlers() {
  ipcMain.handle('get-available-models', () => {
    return AVAILABLE_MODELS.map((m) => ({
      ...m,
      downloaded: llmProvider.isDownloaded(m),
    }));
  });

  ipcMain.handle('download-model', (event, modelId: string) => {
    const model = AVAILABLE_MODELS.find((m) => m.id === modelId);
    if (!model) return { error: 'Model not found' };

    if (llmProvider.isDownloaded(model)) {
      return { success: true, alreadyDownloaded: true };
    }

    return llmProvider.downloadModel(model, (progress) => {
      const sender = event.sender;
      if (!sender.isDestroyed()) {
        sender.send('download-progress', progress);
      }
    }).then(() => ({ success: true })).catch((err) => ({ error: err.message }));
  });

  ipcMain.handle('delete-model', (_event, modelId: string) => {
    const model = AVAILABLE_MODELS.find((m) => m.id === modelId);
    if (!model) return { error: 'Model not found' };
    llmProvider.deleteModel(model);
    return { success: true };
  });

  ipcMain.handle('load-model', async (_event, modelId: string) => {
    log('load-model requested:', modelId);
    const model = AVAILABLE_MODELS.find((m) => m.id === modelId);
    if (!model) return { error: 'Model not found' };

    try {
      await llmProvider.loadModel(model);
      resetConversation();
      log('Model loaded:', model.name);
      return { success: true };
    } catch (err: any) {
      log('load-model error:', err);
      return { error: err.message || String(err) };
    }
  });

  ipcMain.handle('unload-model', async () => {
    await llmProvider.unloadModel();
    conversationMessages = [];
    return { success: true };
  });

  ipcMain.handle('send-prompt', async (event, text: string, useTools: boolean) => {
    log('send-prompt:', JSON.stringify(text), 'useTools:', useTools);
    if (!llmProvider.currentModelId()) return { error: 'No model loaded' };

    const sender = event.sender;
    activeAbort = new AbortController();
    const startTime = Date.now();

    conversationMessages.push({ role: 'user', content: text });

    try {
      const tools = useTools ? {
        getCurrentDateTime: tool({
          description: 'Get the current date and time',
          parameters: z.object({}),
          execute: async () => {
            log('[tool] getCurrentDateTime');
            const result = new Date().toLocaleString();
            if (!sender.isDestroyed()) sender.send('llm-tool-call', { name: 'getCurrentDateTime', params: {} });
            return result;
          },
        }),
        calculate: tool({
          description: 'Evaluate a math expression',
          parameters: z.object({ expression: z.string().describe('The math expression') }),
          execute: async ({ expression }) => {
            log('[tool] calculate:', expression);
            if (!sender.isDestroyed()) sender.send('llm-tool-call', { name: 'calculate', params: { expression } });
            try {
              return String(new Function(`"use strict"; return (${expression})`)());
            } catch {
              return 'Error: could not evaluate';
            }
          },
        }),
        readFile: tool({
          description: 'Read file contents at an absolute path',
          parameters: z.object({ filePath: z.string().describe('Absolute path') }),
          execute: async ({ filePath }) => {
            log('[tool] readFile:', filePath);
            if (!sender.isDestroyed()) sender.send('llm-tool-call', { name: 'readFile', params: { filePath } });
            try {
              const content = fs.readFileSync(filePath, 'utf-8');
              return content.length > 4000 ? content.slice(0, 4000) + '\n...(truncated)' : content;
            } catch (err: any) {
              return `Error: ${err.message}`;
            }
          },
        }),
        listDirectory: tool({
          description: 'List files and directories at an absolute path',
          parameters: z.object({ dirPath: z.string().describe('Absolute path') }),
          execute: async ({ dirPath }) => {
            log('[tool] listDirectory:', dirPath);
            if (!sender.isDestroyed()) sender.send('llm-tool-call', { name: 'listDirectory', params: { dirPath } });
            try {
              const entries = fs.readdirSync(dirPath, { withFileTypes: true });
              return entries.map((e) => `${e.isDirectory() ? '[dir]' : '[file]'} ${e.name}`).join('\n');
            } catch (err: any) {
              return `Error: ${err.message}`;
            }
          },
        }),
        getWeather: tool({
          description: 'Get the current weather for a city. Returns temperature, conditions, humidity, and wind.',
          parameters: z.object({
            city: z.string().describe('City name, e.g. "London" or "New York"'),
          }),
          execute: async ({ city }) => {
            log('[tool] getWeather:', city);
            if (!sender.isDestroyed()) sender.send('llm-tool-call', { name: 'getWeather', params: { city } });
            try {
              const url = `https://wttr.in/${encodeURIComponent(city)}?format=j1`;
              const res = await fetch(url);
              if (!res.ok) return `Error: weather service returned ${res.status}`;
              const data = await res.json() as any;
              const current = data.current_condition?.[0];
              if (!current) return 'Error: no weather data available';
              return JSON.stringify({
                city,
                temperature_c: current.temp_C,
                temperature_f: current.temp_F,
                condition: current.weatherDesc?.[0]?.value,
                humidity: current.humidity + '%',
                wind_kmph: current.windspeedKmph,
                wind_dir: current.winddir16Point,
                feels_like_c: current.FeelsLikeC,
              });
            } catch (err: any) {
              return `Error: ${err.message}`;
            }
          },
        }),
      } : undefined;

      const systemMsg = conversationMessages.find((m) => m.role === 'system');
      const chatMessages = conversationMessages.filter((m) => m.role !== 'system');

      const result = await generateText({
        model: llmProvider.chatModel(),
        system: systemMsg?.content,
        messages: chatMessages,
        tools,
        maxTokens: 1024,
        abortSignal: activeAbort.signal,
        stopWhen: stepCountIs(5),
      });

      log('[generateText] steps:', result.steps.length);
      for (const [i, step] of result.steps.entries()) {
        log(`[step ${i}] finishReason:`, step.finishReason, 'text:', JSON.stringify(step.text)?.slice(0, 200));
        if (step.toolCalls?.length) {
          for (const tc of step.toolCalls) {
            log(`[step ${i}] toolCall:`, tc.toolName, JSON.stringify(tc.args));
          }
        }
        if (step.toolResults?.length) {
          for (const tr of step.toolResults) {
            log(`[step ${i}] toolResult:`, tr.toolName, JSON.stringify(tr.result)?.slice(0, 200));
          }
        }
      }

      const fullText = result.text;
      if (fullText && !sender.isDestroyed()) {
        sender.send('llm-text-chunk', fullText);
      }

      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      log(`Prompt complete in ${elapsed}s, response length: ${fullText.length}`);

      conversationMessages.push({ role: 'assistant', content: fullText || '(tool call completed)' });

      activeAbort = null;
      return { success: true, response: fullText };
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

  ipcMain.handle('get-loaded-model', () => llmProvider.currentModelId());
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
  llmProvider = createElectronLLMProvider({
    modelsDir: path.join(app.getPath('userData'), 'models'),
    server: {
      serverBinary: path.join(app.getAppPath(), 'vendor', 'llama.cpp', 'build', 'bin', 'llama-server'),
    },
    log,
  });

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
  await llmProvider?.dispose();
});
