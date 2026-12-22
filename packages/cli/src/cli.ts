#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { type CliIo, run } from './index.js';

const io: CliIo = {
  exists: (path) => existsSync(path),
  readFile: (path) => readFileSync(path, 'utf8'),
  writeFile: (path, data) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, 'utf8');
  },
  stdout: (data) => process.stdout.write(data),
  stderr: (data) => process.stderr.write(data),
  stdin: () => readFileSync(0, 'utf8'),
  watch: (paths, onChange) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = (): void => {
      if (timer !== null) clearTimeout(timer);
      // 编辑器保存往往触发多次 change/rename 事件
      timer = setTimeout(() => {
        timer = null;
        onChange();
      }, 80);
    };
    // 监听父目录而不是文件本身：编辑器原子保存（写临时文件再 rename）不会让监听失效
    const normalize = (value: string): string =>
      process.platform === 'win32' ? value.toLowerCase() : value;
    const watchers = paths.map((path) => {
      const name = normalize(basename(path));
      const watcher = watch(dirname(path), (_event, filename) => {
        if (filename === null || normalize(filename.toString()) === name) schedule();
      });
      watcher.on('error', () => {
        /* 文件被删除时保持进程运行，等待用户恢复 */
      });
      return watcher;
    });
    const cleanup = (): void => {
      for (const watcher of watchers) watcher.close();
      if (timer !== null) clearTimeout(timer);
    };
    const stop = (): void => {
      cleanup();
      process.exit(0);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    return cleanup;
  },
};

process.exitCode = run(process.argv.slice(2), io);
