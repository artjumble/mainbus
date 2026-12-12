import { builtinModules } from 'node:module'
import { defineConfig } from 'vite'

// The npm package's launcher as one self-contained CommonJS file, which scripts/build-npm.mjs copies to
// packaging/npm/lib/launcher.js. The package has no dependencies of its own, so everything is bundled.
export default defineConfig({
  build: {
    ssr: 'src/cli/launcher/index.ts',
    outDir: 'out/launcher',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    sourcemap: false,
    rollupOptions: {
      external: [...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
      output: { format: 'cjs', entryFileNames: 'launcher.cjs', codeSplitting: false }
    }
  },
  ssr: { noExternal: true, target: 'node' }
})
