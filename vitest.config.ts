import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  // Exercise the private card with its real JSX without exporting a production API.
  plugins: [{
    name: 'workflow-card-test',
    enforce: 'pre',
    transform(source, id) {
      if (id.endsWith('/src/components/chat/AIChat.tsx?workflow-card')) {
        return source + '\nexport { WorkflowProgressCard }'
      }
    },
  }],
  test: {
    environment: 'node',
    globals: true,
    setupFiles: ['./companion/test-agent-launches.ts', './lib/privacy/aiConsentTestSetup.ts'],
  },
  resolve: {
    alias: { '@/components': path.resolve(__dirname, 'src/components'), '@': path.resolve(__dirname, './') },
  },
})
