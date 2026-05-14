import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('modelManager', {
  getAvailableModels: () => ipcRenderer.invoke('get-available-models'),
  downloadModel: (modelId: string) => ipcRenderer.invoke('download-model', modelId),
  cancelDownload: (modelId: string) => ipcRenderer.invoke('cancel-download', modelId),
  deleteModel: (modelId: string) => ipcRenderer.invoke('delete-model', modelId),
  onDownloadProgress: (callback: (data: any) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on('download-progress', handler);
    return () => ipcRenderer.removeListener('download-progress', handler);
  },
});

contextBridge.exposeInMainWorld('llm', {
  loadModel: (modelId: string) => ipcRenderer.invoke('load-model', modelId),
  unloadModel: () => ipcRenderer.invoke('unload-model'),
  sendPrompt: (text: string, useTools: boolean) => ipcRenderer.invoke('send-prompt', text, useTools),
  stopGeneration: () => ipcRenderer.invoke('stop-generation'),
  getLoadedModel: () => ipcRenderer.invoke('get-loaded-model'),
  onTextChunk: (callback: (chunk: string) => void) => {
    const handler = (_event: any, chunk: string) => callback(chunk);
    ipcRenderer.on('llm-text-chunk', handler);
    return () => ipcRenderer.removeListener('llm-text-chunk', handler);
  },
  onToolCall: (callback: (data: { name: string; params: any }) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on('llm-tool-call', handler);
    return () => ipcRenderer.removeListener('llm-tool-call', handler);
  },
});
