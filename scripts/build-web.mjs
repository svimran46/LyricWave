#!/usr/bin/env node
/**
 * Copies the files the website needs into dist/web/, so the repository's docs, tests and the
 * Android and desktop projects are never published with it.
 *
 *   node scripts/build-web.mjs
 *
 * Cloudflare Pages: build command `npm run build:web`, output directory `dist/web`. The functions/
 * folder is picked up from the repository root by itself.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist', 'web');

/** The service worker's list is the app: every page and script it needs offline. */
export function webFiles() {
  const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  const list = sw.slice(sw.indexOf('STATIC_ASSETS'), sw.indexOf('];', sw.indexOf('STATIC_ASSETS')));
  const files = [...list.matchAll(/'\.\/([^'?]+)[^']*'/g)].map((m) => m[1]);
  return [...new Set([...files, 'index.html', 'privacy.html', 'sw.js', 'manifest.webmanifest', '_headers', '_redirects', 'icons', '.well-known'])];
}

function build() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  for (const file of webFiles()) {
    const from = join(ROOT, file);
    if (!existsSync(from)) throw new Error(`Missing file: ${file}`);
    cpSync(from, join(OUT, file), { recursive: true });
  }
  console.log(`Copied ${webFiles().length} entries to dist/web/`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) build();
