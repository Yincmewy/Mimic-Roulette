/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_USE_MOCK?: string
  readonly VITE_WS_PORT?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module 'virtual:tavern-sounds' {
  export const clips: Record<string, string>
  export const voices: Record<string, string[]>
}
