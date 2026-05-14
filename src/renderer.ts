import './index.css';

declare global {
  interface Window {
    modelManager: {
      getAvailableModels: () => Promise<any[]>;
      downloadModel: (modelId: string) => Promise<any>;
      cancelDownload: (modelId: string) => Promise<void>;
      deleteModel: (modelId: string) => Promise<any>;
      onDownloadProgress: (callback: (data: any) => void) => () => void;
    };
    llm: {
      loadModel: (modelId: string) => Promise<{ success?: boolean; error?: string }>;
      unloadModel: () => Promise<any>;
      sendPrompt: (text: string, useTools: boolean) => Promise<{ success?: boolean; response?: string; error?: string; aborted?: boolean }>;
      stopGeneration: () => Promise<void>;
      getLoadedModel: () => Promise<string | null>;
      onTextChunk: (callback: (chunk: string) => void) => () => void;
      onToolCall: (callback: (data: { name: string; params: any }) => void) => () => void;
    };
  }
}

const modelListEl = document.getElementById('model-list')!;
const messagesEl = document.getElementById('messages')!;
const promptInput = document.getElementById('prompt-input') as HTMLTextAreaElement;
const sendBtn = document.getElementById('send-btn') as HTMLButtonElement;
const activeModelNameEl = document.getElementById('active-model-name')!;
const modelStatusEl = document.getElementById('model-status')!;
const toolsToggle = document.getElementById('tools-toggle') as HTMLInputElement;

let currentModelId: string | null = null;
let isGenerating = false;
let downloadProgress: Record<string, { percent: number; downloaded: number; total: number }> = {};
let downloadingModels = new Set<string>();

// Listen for download progress
window.modelManager.onDownloadProgress((data) => {
  downloadProgress[data.modelId] = data;
  renderModelList();
});

async function loadModelList() {
  const models = await window.modelManager.getAvailableModels();
  renderModelListFromData(models);
}

function renderModelList() {
  window.modelManager.getAvailableModels().then(renderModelListFromData);
}

function renderModelListFromData(models: any[]) {
  modelListEl.innerHTML = '';
  for (const model of models) {
    const card = document.createElement('div');
    card.className = 'model-card' + (currentModelId === model.id ? ' active' : '');

    const isDownloading = downloadingModels.has(model.id);
    const progress = downloadProgress[model.id];

    let actionsHtml = '';
    if (model.downloaded) {
      const loadLabel = currentModelId === model.id ? 'Loaded' : 'Load';
      const loadDisabled = currentModelId === model.id || isGenerating ? 'disabled' : '';
      actionsHtml = `
        <button class="btn-load" data-action="load" data-id="${model.id}" ${loadDisabled}>${loadLabel}</button>
        <button class="btn-delete" data-action="delete" data-id="${model.id}" ${currentModelId === model.id ? 'disabled' : ''} title="Delete model">&#x2715;</button>
      `;
    } else if (isDownloading) {
      const pct = progress ? progress.percent : 0;
      const downloadedMB = progress ? (progress.downloaded / 1024 / 1024).toFixed(1) : '0';
      const totalMB = progress ? (progress.total / 1024 / 1024).toFixed(1) : '?';
      actionsHtml = `
        <div style="width:100%">
          <div class="progress-bar-container"><div class="progress-bar" style="width:${pct}%"></div></div>
          <div class="progress-text">${downloadedMB} MB / ${totalMB} MB (${pct}%)</div>
        </div>
      `;
    } else {
      actionsHtml = `<button class="btn-download" data-action="download" data-id="${model.id}">Download</button>`;
    }

    card.innerHTML = `
      <div class="model-name">${model.name}</div>
      <div class="model-size">${model.size}${model.downloaded ? ' &middot; Downloaded' : ''}</div>
      <div class="model-actions">${actionsHtml}</div>
    `;
    modelListEl.appendChild(card);
  }

  modelListEl.querySelectorAll('button[data-action]').forEach((btn) => {
    btn.addEventListener('click', handleModelAction);
  });
}

async function handleModelAction(e: Event) {
  const btn = e.currentTarget as HTMLButtonElement;
  const action = btn.dataset.action;
  const modelId = btn.dataset.id!;

  if (action === 'download') {
    downloadingModels.add(modelId);
    renderModelList();
    const result = await window.modelManager.downloadModel(modelId);
    downloadingModels.delete(modelId);
    delete downloadProgress[modelId];
    if (result.error) {
      addSystemMessage(`Failed to download: ${result.error}`);
    }
    renderModelList();
  } else if (action === 'load') {
    await loadModel(modelId);
  } else if (action === 'delete') {
    await window.modelManager.deleteModel(modelId);
    if (currentModelId === modelId) {
      await window.llm.unloadModel();
      currentModelId = null;
      setModelStatus('offline', 'No model loaded');
      setInputEnabled(false);
    }
    renderModelList();
  }
}

async function loadModel(modelId: string) {
  const models = await window.modelManager.getAvailableModels();
  const model = models.find((m: any) => m.id === modelId);
  if (!model) return;

  setModelStatus('loading', model.name);
  addSystemMessage(`Loading ${model.name}...`);

  const result = await window.llm.loadModel(modelId);
  if (result.error) {
    setModelStatus('offline', 'No model loaded');
    addSystemMessage(`Failed to load: ${result.error}`);
  } else {
    currentModelId = modelId;
    setModelStatus('ready', model.name);
    setInputEnabled(true);
    addSystemMessage(`${model.name} loaded and ready. Tools: ${toolsToggle.checked ? 'enabled' : 'disabled'}.`);
    renderModelList();
  }
}

function setModelStatus(status: 'offline' | 'loading' | 'ready', name: string) {
  activeModelNameEl.textContent = name;
  modelStatusEl.textContent = status;
  modelStatusEl.className = 'status-badge' + (status !== 'offline' ? ` ${status}` : '');
}

function setInputEnabled(enabled: boolean) {
  promptInput.disabled = !enabled;
  sendBtn.disabled = !enabled;
  if (enabled) promptInput.focus();
}

function addMessage(role: 'user' | 'assistant' | 'system', text: string): HTMLElement {
  const div = document.createElement('div');
  div.className = `message ${role}`;
  div.textContent = text;
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return div;
}

function addToolCallMessage(name: string, params: any): HTMLElement {
  const div = document.createElement('div');
  div.className = 'message tool-call';
  div.innerHTML = `<span class="tool-label">Tool call:</span> <strong>${escapeHtml(name)}</strong><pre>${escapeHtml(JSON.stringify(params, null, 2))}</pre>`;
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return div;
}

function addSystemMessage(text: string) {
  addMessage('system', text);
}

function escapeHtml(str: string): string {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

async function sendMessage() {
  const text = promptInput.value.trim();
  if (!text || !currentModelId || isGenerating) return;

  promptInput.value = '';
  addMessage('user', text);

  isGenerating = true;
  sendBtn.textContent = 'Stop';
  sendBtn.disabled = false;
  promptInput.disabled = true;

  const assistantEl = addMessage('assistant', '');
  let fullResponse = '';

  // Listen for streaming chunks and tool calls
  const removeChunkListener = window.llm.onTextChunk((chunk) => {
    if (!chunk) return; // skip empty chunks
    console.log('[chunk]', JSON.stringify(chunk));
    fullResponse += chunk;
    assistantEl.textContent = fullResponse;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  });

  const removeToolListener = window.llm.onToolCall((data) => {
    console.log('[tool call]', data.name, data.params);
    addToolCallMessage(data.name, data.params);
  });

  const useTools = toolsToggle.checked;
  const result = await window.llm.sendPrompt(text, useTools);

  removeChunkListener();
  removeToolListener();

  if (result.error) {
    assistantEl.textContent = fullResponse || `Error: ${result.error}`;
  } else {
    // Use the final response from the main process as authoritative
    const finalText = result.response || fullResponse;
    if (finalText) {
      assistantEl.textContent = finalText;
    } else {
      assistantEl.textContent = '(no response)';
    }
  }

  isGenerating = false;
  sendBtn.textContent = 'Send';
  sendBtn.disabled = false;
  promptInput.disabled = false;
  promptInput.focus();
}

// Event listeners
sendBtn.addEventListener('click', () => {
  if (isGenerating) {
    window.llm.stopGeneration();
  } else {
    sendMessage();
  }
});

promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

// Initialize
loadModelList();
