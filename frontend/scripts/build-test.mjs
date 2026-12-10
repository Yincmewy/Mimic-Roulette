// 把 selftest + src 打包成可执行的 Node CJS
import { build } from 'esbuild'
import { mkdirSync } from 'node:fs'

mkdirSync('.tmp', { recursive: true })
await build({
  entryPoints: ['scripts/selftest.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: '.tmp/selftest.cjs',
  target: 'node20',
  logLevel: 'warning',
  define: { 'import.meta.env': '{}' },
})
console.log('bundled → .tmp/selftest.cjs')
