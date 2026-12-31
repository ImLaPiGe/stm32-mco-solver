// Build a dependency-free single-file HTML app: dist/mco-solver.html
// Usage: node scripts/build.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFile(resolve(root, p), 'utf8');

function stripModuleSyntax(code, file) {
  let out = code
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+/gm, '');
  if (/^\s*import\s/m.test(out) || /^\s*export\s/m.test(out)) {
    throw new Error(`Unstripped module syntax remains in ${file}`);
  }
  return out.trim();
}

const html = await read('index.html');
const css = await read('src/styles.css');
const files = ['src/profiles.js', 'src/solver.js', 'src/app.js'];
const parts = [];
for (const f of files) {
  parts.push(`/* ===== ${f} ===== */\n${stripModuleSyntax(await read(f), f)}`);
}
const js = `(() => {\n'use strict';\n${parts.join('\n\n')}\n})();`;

let out = html.replace(
  /<link\s+rel="stylesheet"\s+href="\.\/src\/styles\.css"\s*>/,
  `<style>\n${css}\n  </style>`
);
out = out.replace(
  /<script\s+type="module"\s+src="\.\/src\/app\.js"\s*><\/script>/,
  `<script>\n${js}\n  </script>`
);
if (out.includes('./src/styles.css') || out.includes('./src/app.js')) {
  throw new Error('Failed to inline styles.css or app.js');
}
if (!out.includes('<style>') || !out.includes('<script>')) {
  throw new Error('Inlined output missing style or script block');
}
await mkdir(resolve(root, 'dist'), { recursive: true });
const target = resolve(root, 'dist/mco-solver.html');
await writeFile(target, out, 'utf8');
console.log(`built dist/mco-solver.html (${(out.length / 1024).toFixed(1)} KiB)`);
