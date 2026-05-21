import { defineConfig } from 'vite';

// https://vitejs.dev/config
export default defineConfig({
  build: {
    rollupOptions: {
      external: [
        'ai',
        'zod',
        '@ai-sdk/openai-compatible',
        '@ai-sdk/provider',
        '@ai-sdk/provider-utils',
        'electron-llm-provider',
      ],
    },
  },
});
