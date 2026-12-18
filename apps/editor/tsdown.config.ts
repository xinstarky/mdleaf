import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/main.ts'],
  format: ['esm'],
  dts: false,
  clean: true,
  sourcemap: true,
  treeshake: true,
  // 桌面端每次启动都要解析整个 bundle；压缩比体积本身更重要
  minify: true,
  platform: 'browser',
  target: 'es2022',
  define: {
    __MDLEAF_LICENSE_API_URL__: JSON.stringify(process.env.MDLEAF_LICENSE_API_URL ?? ''),
  },
  // 浏览器产物：workspace 依赖与 CodeMirror / KaTeX / highlight.js 全部打进单文件
  deps: {
    alwaysBundle: () => true,
  },
});
