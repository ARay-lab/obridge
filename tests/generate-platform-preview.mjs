// Generates local QA pages; no private vault content or platform writes.
import { JSDOM } from 'jsdom';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window;
for (const key of ['document', 'DOMParser', 'HTMLElement', 'Element', 'Node']) globalThis[key] = dom.window[key];
const { default: core } = await import(pathToFileURL(resolve('.test-build/harness.cjs')));
const { LocalRender, TFile, NMPSettings } = core;
const note = new TFile('platform-preview.md');
const source = await readFile('tests/fixtures/platform-preview.md', 'utf8');
const app = { vault: { cachedRead: async () => source, configDir: '.obsidian' } };
NMPSettings.getInstance().customCSSNote = '';
const out = '.test-build/platform-qa';
await mkdir(out, { recursive: true });
const measures = `<script>
addEventListener('load', () => {
 const article = document.querySelector('article');
 const rows = ['h2','h3','h4','p','blockquote','pre','ul','ol','li','strong','a','th','td','pre code','[data-obridge-code],.ss-code-wrapper','[data-obridge-code-header],.ss-code-header','[data-obridge-code-label],.ss-code-label'].map(selector => {
  const node = article.querySelector(selector); if (!node) return null;
  const style = getComputedStyle(node);
  const rect = node.getBoundingClientRect();
  return { selector, rect: Object.fromEntries(['x','y','width','height'].map(name => [name,rect[name]])), css: Object.fromEntries(['font-size','font-weight','line-height','margin-top','margin-bottom','padding-top','padding-right','padding-bottom','padding-left','color','background-color','border-left-width','border-radius'].map(name => [name, style.getPropertyValue(name)])) };
 }).filter(Boolean);
 const output = document.createElement('pre'); output.id = 'metrics'; output.textContent = JSON.stringify(rows);
 output.style.cssText = 'display:none'; document.body.append(output);
});</script>`;
for (const platform of ['zhihu', 'sspai']) {
 const render = new LocalRender(app, note, { platform });
 const host = document.createElement('div'); await render.render(host);
 const article = host.querySelector('.obridge-article');
 const html = `<!doctype html><html><head><meta charset="utf-8"><title>OBridge ${platform} QA</title><style>body { margin:32px auto;background:white;max-width:680px }${render.css}</style></head><body><article class="obridge-platform-${platform}">${article.innerHTML}</article>${measures}</body></html>`;
 await writeFile(`${out}/${platform}.html`, html);
 await writeFile(`${out}/${platform}-copy.html`, await render.output(host));
 await writeFile(`${out}/${platform}-warnings.json`, JSON.stringify(render.warnings, null, 2));
 if (platform === 'sspai' && process.env.OBRIDGE_REFERENCE_CSS_DIR) {
  const reference = await readFile(resolve(process.env.OBRIDGE_REFERENCE_CSS_DIR, 'sspai-ui.e8bc9726.css'), 'utf8');
  // Exact independently acquired stylesheet; not distributed in the plugin.
  await writeFile(`${out}/sspai-reference.html`, `<!doctype html><html><head><meta charset="utf-8"><style>${reference}body{margin:32px auto;background:white;max-width:680px}</style></head><body><article class="wangEditor-txt">${article.innerHTML.replace(/data-obridge-code-header=""/g, 'class="ss-code-header"').replace(/data-obridge-code-label=""/g, 'class="ss-code-label"').replace(/data-obridge-code=""/g, 'class="ss-code-wrapper"')}</article>${measures}</body></html>`);
 }
 render.dispose();
}
console.log('Generated original QA fixture pages in ' + out);
