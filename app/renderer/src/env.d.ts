/// <reference types="vite/client" />
import type { GsdApi } from '@shared/ipc'

declare global {
  interface Window {
    /** preload 暴露的接口，见 app/preload/index.ts */
    gsd: GsdApi
  }
}

export {}
