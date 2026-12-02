#!/usr/bin/env node
// Exports the Excalidraw drawings your notes embed to PNG, next to each drawing:
//   ![[Q02.excalidraw]]                     → Q02.excalidraw.png (the Excalidraw plugin's
//                                             own auto-export name)
//   ![[SUI-answers.excalidraw#^group=abc]]  → SUI-answers.excalidraw.abc.png (that group only)
// PNG, not SVG: Claude reads SVG files as text, and these carry embedded fonts.
// ("#^group=abc" names an element; its outermost group is exported.)
// The quiz (Markdown backend) and tools/notion-import.mjs then use the PNGs as images, so Claude
// sees the drawings. Rendering uses Excalidraw's own exportToSvg in headless Chromium.
//
//   cd tools && npm install && npx playwright install chromium
//   node tools/excalidraw-to-png.mjs <vault> [notes folder=SZZ] [--force]
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import LZString from 'lz-string';
import { chromium } from 'playwright';

const [vault, notesDir = 'SZZ'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const force = process.argv.includes('--force');
if (!vault) {
  console.error('usage: node tools/excalidraw-to-png.mjs <vault> [notes folder] [--force]');
  process.exit(2);
}

function files(dir, test) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return e.name.startsWith('.') ? [] : files(full, test);
    return test(e.name) ? [full] : [];
  });
}

// Drawings by name ("Q02.excalidraw" → <vault>/Attachments/Q02.excalidraw.md)
const drawings = new Map(files(vault, (n) => n.endsWith('.excalidraw.md')).map((f) => [basename(f, '.md'), f]));

// Every drawing (and group) the notes embed
const wanted = new Map();
for (const note of files(join(vault, notesDir), (n) => n.endsWith('.md'))) {
  for (const [, target, group] of readFileSync(note, 'utf8').matchAll(/!\[\[([^\]|#]+\.excalidraw)(?:\.md)?(?:#\^group=([\w-]+))?[^\]]*\]\]/g)) {
    const file = drawings.get(basename(target.trim()));
    if (!file) {
      console.log(`missing drawing: ${target} (in ${basename(note)})`);
      continue;
    }
    const out = file.replace(/\.md$/, group ? `.${group}.png` : '.png');
    wanted.set(out, { file, group });
  }
}

function scene(file) {
  const text = readFileSync(file, 'utf8');
  const compressed = text.match(/```compressed-json\n([\s\S]*?)\n```/);
  const plain = text.match(/```json\n([\s\S]*?)\n```/);
  if (compressed) return JSON.parse(LZString.decompressFromBase64(compressed[1].replace(/\s+/g, '')));
  if (plain) return JSON.parse(plain[1]);
  throw new Error(`${file}: no drawing data`);
}

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<html><body></body></html>');
await page.addScriptTag({
  type: 'module',
  content: `
    import { exportToBlob } from 'https://esm.sh/@excalidraw/excalidraw@0.18.1?deps=react@19.1.0,react-dom@19.1.0';
    window.exportScene = async (data, group) => {
      let elements = data.elements.filter((e) => !e.isDeleted);
      if (group) {
        // "#^group=<element id>": the outermost group of that element (Obsidian Excalidraw)
        const anchor = elements.find((e) => e.id === group);
        const outer = anchor?.groupIds?.at(-1);
        const inGroup = new Set(elements.filter((e) => e.id === group || (outer && (e.groupIds ?? []).includes(outer))).map((e) => e.id));
        elements = elements.filter((e) => inGroup.has(e.id) || inGroup.has(e.containerId));
      }
      const blob = await exportToBlob({
        elements,
        appState: { ...data.appState, exportBackground: true, viewBackgroundColor: '#ffffff', exportWithDarkMode: false, exportEmbedScene: false },
        files: data.files ?? {},
        exportPadding: 16,
        mimeType: 'image/png',
        // 2x for sharp text, but at most 2400 px on the long side
        getDimensions: (w, h) => {
          const scale = Math.min(2, 2400 / Math.max(w, h));
          return { width: w * scale, height: h * scale, scale };
        },
      });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    };
    window.ready = true;`,
});
await page.waitForFunction(() => window.ready === true, null, { timeout: 120000 });

let written = 0;
for (const [out, { file, group }] of wanted) {
  if (existsSync(out) && !force) continue;
  try {
    const png = Buffer.from(await page.evaluate(([data, g]) => window.exportScene(data, g), [scene(file), group ?? null]), 'base64');
    writeFileSync(out, png);
    written++;
    console.log(`${out.slice(vault.length + 1)} (${Math.round(png.length / 1024)} kB)`);
  } catch (e) {
    console.log(`failed: ${basename(file)}${group ? '#' + group : ''}: ${e.message.slice(0, 200)}`);
  }
}
await browser.close();
console.log(`${written} PNGs written, ${wanted.size - written} already there or failed`);
