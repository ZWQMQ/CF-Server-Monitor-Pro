#!/usr/bin/env node
// 将 src/webssh/engine 下的 TypeScript 源码转译为可被 Node 与 Wrangler 直接加载的 ESM JS
// 输出目录：src/webssh/engine-dist（生成物，需提交；修改 TS 后重新运行本脚本）
// 说明：cfsm 生产测试不依赖 esbuild CLI（沙箱环境下子进程可能受限），这里直接用 TypeScript API。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src', 'webssh', 'engine');
const outDir = path.join(root, 'src', 'webssh', 'engine-dist');

function walk(dir) {
  const entries = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) entries.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith('.ts')) entries.push(full);
  }
  return entries;
}

function addJsExtensions(code) {
  return code
    .replace(/(from\s*['"])(\.{1,2}\/[^'"]+)(['"])/g, (match, head, spec, tail) => {
      if (spec.endsWith('.js') || spec.endsWith('.json')) return match;
      return `${head}${spec}.js${tail}`;
    })
    .replace(/(import\s*\(\s*['"])(\.{1,2}\/[^'"]+)(['"]\s*\))/g, (match, head, spec, tail) => {
      if (spec.endsWith('.js') || spec.endsWith('.json')) return match;
      return `${head}${spec}.js${tail}`;
    });
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const files = walk(srcDir);
let count = 0;
for (const file of files) {
  const relative = path.relative(srcDir, file);
  const output = path.join(outDir, relative.replace(/\.ts$/, '.js'));
  const source = fs.readFileSync(file, 'utf8');
  const result = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      removeComments: false,
      newLine: ts.NewLineKind.LineFeed,
    },
  });
  let code = addJsExtensions(result.outputText);
  code = `// 自动生成，请勿手改；源文件：src/webssh/engine/${relative.replace(/\\/g, '/')}\n${code}`;
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, code, 'utf8');
  count += 1;
}

console.log(`[build-webssh-engine] transpiled ${count} file(s) -> ${path.relative(root, outDir)}`);
