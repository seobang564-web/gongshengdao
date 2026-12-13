/**
 * 构建配置：主进程、preload、渲染进程三份，产物在 out/。
 * 入口不在 electron-vite 默认的 src/ 下（我们用 app/），所以三个入口都明确写出来。
 */
import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'electron-vite'

const alias = { '@shared': resolve(__dirname, 'app/shared') }

export default defineConfig({
  main: {
    resolve: { alias },
    // watchdog：12 号的看门狗进程（ELECTRON_RUN_AS_NODE 跑的另一个入口，见 app/main/desktop/relaunch.ts）
    build: { lib: { entry: { index: resolve(__dirname, 'app/main/index.ts'), watchdog: resolve(__dirname, 'app/main/desktop/watchdog.ts') } } },
  },
  preload: {
    resolve: { alias },
    build: { lib: { entry: resolve(__dirname, 'app/preload/index.ts') } },
  },
  renderer: {
    root: resolve(__dirname, 'app/renderer'),
    resolve: { alias },
    plugins: [vue()],
    build: { rolldownOptions: { input: resolve(__dirname, 'app/renderer/index.html') } },
  },
})
