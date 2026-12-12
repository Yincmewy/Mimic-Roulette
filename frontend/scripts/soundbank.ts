import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createHash } from 'node:crypto'
import type { Plugin } from 'vite'
import { A } from '../src/assets'

// 每段声音独立生成可缓存的 JSON 资源。主包只含索引，不发起媒体文件请求。
export function soundbank(): Plugin {
  const moduleId = 'virtual:tavern-sounds'
  const bank = new Map<string, string>()
  const clips: Record<string, string> = {}
  const voices: Record<string, string[]> = {}

  function register(file: string) {
    const data = readFileSync(file)
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 16)
    const url = `/sounds/${hash}.json`
    bank.set(url, file)
    return url
  }

  function encode(file: string) {
    const type = file.endsWith('.mp3') ? 'mpeg' : 'wav'
    return JSON.stringify(`data:audio/${type};base64,${readFileSync(file).toString('base64')}`)
  }

  return {
    name: 'tavern-sounds',
    configResolved({ root, publicDir }) {
      for (const key of [A.bgm, ...Object.values(A.sfx)]) {
        clips[key] = register(join(publicDir, key))
      }
      const dir = join(root, '../ai_brain/static/audio/presets')
      const manifest = JSON.parse(readFileSync(join(dir, 'audio_presets.json'), 'utf8'))
      for (const category of Object.keys(manifest.presets)) {
        voices[category] = manifest.presets[category].map(({ url }: { url: string }) =>
          register(join(dir, basename(url))))
      }
    },
    resolveId(id) {
      if (id === moduleId) return '\0' + id
    },
    load(id) {
      if (id === '\0' + moduleId) {
        return `export const clips = ${JSON.stringify(clips)}; export const voices = ${JSON.stringify(voices)}`
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = bank.get(req.url ?? '')
        if (!file) return next()
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        res.end(encode(file))
      })
    },
    generateBundle() {
      for (const [url, file] of bank) {
        this.emitFile({ type: 'asset', fileName: url.slice(1), source: encode(file) })
      }
    },
  }
}
