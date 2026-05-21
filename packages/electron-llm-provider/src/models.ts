import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import type { ModelDefinition, DownloadProgress } from './types.js';

export function createModelManager(
  modelsDir: string,
  log: (...args: any[]) => void,
) {
  function ensureDir() {
    if (!fs.existsSync(modelsDir)) {
      fs.mkdirSync(modelsDir, { recursive: true });
    }
  }

  function getModelPath(model: ModelDefinition): string {
    return path.join(modelsDir, model.filename);
  }

  function isDownloaded(model: ModelDefinition): boolean {
    return fs.existsSync(getModelPath(model));
  }

  function followRedirects(
    url: string,
    callback: (res: http.IncomingMessage) => void,
  ) {
    const proto = url.startsWith('https') ? https : http;
    proto.get(url, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        followRedirects(res.headers.location, callback);
      } else {
        callback(res);
      }
    });
  }

  async function download(
    model: ModelDefinition,
    onProgress?: (progress: DownloadProgress) => void,
  ): Promise<void> {
    ensureDir();
    const destPath = getModelPath(model);

    if (fs.existsSync(destPath)) {
      log('[models] Already downloaded:', model.id);
      return;
    }

    log('[models] Downloading:', model.id, 'from', model.url);
    const tmpPath = destPath + '.tmp';
    const fileStream = fs.createWriteStream(tmpPath);

    return new Promise((resolve, reject) => {
      followRedirects(model.url, (res) => {
        if (!res.statusCode || res.statusCode >= 400) {
          fileStream.close();
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }

        const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
        let downloadedBytes = 0;

        res.on('data', (chunk: Buffer) => {
          downloadedBytes += chunk.length;
          onProgress?.({
            modelId: model.id,
            downloaded: downloadedBytes,
            total: totalBytes,
            percent: totalBytes > 0 ? Math.round((downloadedBytes / totalBytes) * 100) : 0,
          });
        });

        res.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close();
          fs.renameSync(tmpPath, destPath);
          log('[models] Download complete:', model.id);
          resolve();
        });

        fileStream.on('error', (err) => {
          fileStream.close();
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          reject(err);
        });
      });
    });
  }

  function remove(model: ModelDefinition): void {
    const filePath = getModelPath(model);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      log('[models] Deleted:', model.id);
    }
  }

  return {
    getModelPath,
    isDownloaded,
    download,
    remove,
    ensureDir,
  };
}
