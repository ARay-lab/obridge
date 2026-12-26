import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { builtinModules } from 'node:module';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://obridge.test', pretendToBeVisual: true });
for (const name of ['document', 'DocumentFragment', 'DOMParser', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLElement', 'Element', 'Node', 'NodeFilter', 'XMLSerializer', 'localStorage', 'CustomEvent', 'MutationObserver']) globalThis[name] = dom.window[name];
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
dom.window.ResizeObserver = globalThis.ResizeObserver;
globalThis.window = dom.window;
await mkdir('.test-build', { recursive: true });
await build({
  entryPoints: ['tests/harness.mjs'], bundle: true, platform: 'browser', format: 'cjs', target: 'es2018',
  outfile: '.test-build/harness.cjs', external: [...builtinModules, 'electron'], loader: { '.module.css': 'local-css', '.theme.css': 'text' },
  plugins: [{ name: 'test-obsidian-host', setup(builder) {
    builder.onResolve({ filter: /^(obsidian|electron)$/ }, () => ({ path: resolve('tests/obsidian-stub.mjs') }));
  } }],
});
const { default: core } = await import(pathToFileURL(resolve('.test-build/harness.cjs')));
const { MarkedParser, stripFrontmatter, applyCSS, compileCSS, LocalImageManager, RedBookParser,
  WorkflowDataManager, NMPSettings, OBridgePlugin, requests, TFile, LocalRender,
  createPreview, usePluginStore, useRenderStore, AssetsManager, WorkspaceWindow, MarkdownRenderer, captureDiagram, mermaidHost,
  rasterSize } = core;

function fixture(sources = {}) {
  const files = new Map(Object.keys(sources).map(path => [path, new TFile(path)]));
  const images = [];
  const elements = [];
  const app = {
    vault: {
      configDir: '.obsidian',
      getFileByPath: path => files.get(path) || null,
      getAbstractFileByPath: path => files.get(path) || null,
      getAllLoadedFiles: () => Array.from(files.values()),
      read: async file => sources[file.path],
      getResourcePath: file => 'app://test/' + encodeURI(file.path),
      cachedRead: async file => sources[file.path],
      readBinary: async file => new TextEncoder().encode(sources[file.path]).buffer,
      adapter: { exists: async path => Object.hasOwn(sources, path),
        read: async path => sources[path], stat: async path => files.has(path) ? { type: 'file', mtime: files.get(path).stat.mtime } : null },
    },
    metadataCache: { getFirstLinkpathDest(path, source) {
      const directory = source.slice(0, source.lastIndexOf('/') + 1);
      return files.get(directory + path) || files.get(directory + path + '.md') || files.get(path) || files.get(path + '.md') || null;
    } },
    workspace: { on: () => ({}), getLeavesOfType: () => [] },
  };
  const note = files.values().next().value || new TFile('note.md');
  const callback = { note, isWechat: () => true, cacheImage: (url, path) => images.push({ url, path }),
    cacheElement: (kind, id, markdown) => elements.push({ kind, id, markdown }) };
  return { app, note, callback, images, elements, files };
}

test('frontmatter removes only a complete leading block and preserves thematic breaks', () => {
  assert.equal(stripFrontmatter('---\na: 1\n---\n# 标题'), '# 标题');
  assert.equal(stripFrontmatter('---\n正文\n\n---\n尾部'), '尾部');
  assert.equal(stripFrontmatter('---\n没有结束标记'), '---\n没有结束标记');
  assert.equal(stripFrontmatter('正文\n---\n尾部'), '正文\n---\n尾部');
});

test('basic local parser preserves GFM, callouts, code, and Obsidian text syntax', async () => {
  const f = fixture({ 'note.md': '' });
  const html = await new MarkedParser(f.app, f.callback).parse('# 标题\n\n> [!note] 提示\n> 内容\n\n==强调== %%隐藏%%\n\n```js\nconst x = 1;\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |', f.note);
  assert.match(html, /<h1>标题<\/h1>/);
  assert.match(html, /note-callout-note/);
  assert.match(html, /<mark>强调<\/mark>/);
  assert.doesNotMatch(html, /隐藏/);
  assert.match(html, /hljs-keyword/);
  assert.match(html, /<li>1<\/li>/);
  assert.match(html, /<table>/);
});

test('relative images, Chinese filenames, and image dimensions retain vault identities', async () => {
  const f = fixture({ '文章/note.md': '', '文章/图片.png': 'binary' });
  const html = await new MarkedParser(f.app, f.callback).parse('![[图片.png|480x320]]\n\n![说明](图片.png)', f.note);
  assert.match(html, /width="480" height="320"/);
  assert.equal(f.images.length, 2);
  assert.ok(f.images.every(image => image.path === '文章/图片.png'));
  assert.doesNotMatch(html, /src="图片.png"/);
});

test('heading embeds stop at a parent heading; cycles stop with a visible diagnostic', async () => {
  const f = fixture({ 'main.md': '', 'nested.md': '# 父标题 含空格\nA\n## 子标题\nB\n# 下一标题\nC', 'cycle.md': '![[main]]' });
  const parser = new MarkedParser(f.app, f.callback);
  const html = await parser.parse('![[nested#父标题 含空格]]\n\n![[cycle]]', f.note);
  assert.match(html, /子标题/);
  assert.doesNotMatch(html, /下一标题/);
  assert.match(html, /循环或过深/);
});

test('block embeds remove the marker and use the source note for nested relative images', async () => {
  const f = fixture({ 'main.md': '', 'sub/other.md': '段落\n续行 ^abc\n\n![[图.png]]', 'sub/图.png': 'img' });
  const parser = new MarkedParser(f.app, f.callback);
  const block = await parser.parse('![[sub/other#^abc]]', f.note);
  assert.match(block, /段落/);
  assert.doesNotMatch(block, /\^abc/);
  await parser.parse('![[sub/other]]', f.note);
  assert.equal(f.images[0].path, 'sub/图.png');
});

test('unsafe Markdown URLs and attribute values cannot become executable attributes', async () => {
  const f = fixture();
  const html = await new MarkedParser(f.app, f.callback).parse('[点击](javascript:alert)\n\n![" onerror="alert](https://example.test/image.png)', f.note);
  assert.doesNotMatch(html, /href="javascript:/);
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  assert.equal(parsed.querySelector('[onerror]'), null);
});

test('Mermaid is queued for the Obsidian host instead of requiring author authorization', async () => {
  const f = fixture();
  const html = await new MarkedParser(f.app, f.callback).parse('```mermaid\ngraph LR\nA-->B\n```', f.note);
  assert.match(html, /obridge-mermaid-/);
  assert.equal(f.elements[0].kind, 'mermaid');
});

test('CSS inlining handles selector specificity, source order, inline styles, important and pseudo content', () => {
  const html = applyCSS('<section><p id="x" style="font-size:18px;color:red">Hello</p><p>Other</p></section>',
    '#x {color:blue} p {color:green;font-size:12px} p {font-weight:bold} p {color:purple!important} p::before {content:"→";margin-right:4px}');
  const root = new DOMParser().parseFromString(html, 'text/html');
  const first = root.querySelector('#x');
  assert.equal(first.style.color, 'purple');
  assert.equal(first.style.fontSize, '18px');
  assert.equal(first.style.fontWeight, 'bold');
  assert.equal(first.firstElementChild.textContent, '→');
  assert.equal(root.querySelectorAll('[data-obridge-before]').length, 2);
  const cascade = applyCSS('<p class="x">A</p>', '.x{color:blue} p{color:red}');
  assert.equal(new DOMParser().parseFromString(cascade, 'text/html').querySelector('p').style.color, 'blue');
});

test('Less compiles local variables/nesting and rejects external acquisition', async () => {
  assert.match(await compileCSS('@color: #123456; .a { color: @color; p { padding: 2px; } }'), /\.a p/);
  await assert.rejects(compileCSS('@import "https://example.test/x.less";'), /@import/);
  await assert.rejects(compileCSS('.x { x: `process.env.HOME`; }'), /JavaScript|javascript|Inline/);
});

test('local image export embeds data in a clone, retains external URLs, and never uploads', async () => {
  const f = fixture({ 'pic.png': 'PNG' });
  const manager = new LocalImageManager();
  const url = 'app://test/pic.png';
  manager.setImage(url, { resUrl: url, filePath: 'pic.png', id: 1, url: null, media_id: null });
  const root = document.createElement('div');
  root.innerHTML = `<p><img src="${url}"><img src="https://example.test/pic.png"></p>`;
  const html = await manager.embleImages(root, f.app.vault);
  assert.match(html, /data:image\/png;base64,UE5H/);
  assert.match(html, /https:\/\/example.test\/pic.png/);
  assert.match(root.innerHTML, /app:\/\/test/);
  await assert.rejects(manager.uploadLocalImage('', f.app.vault), /仅提供本地输出/);
});

test('text conversion retains embedded text and disabled workflows report unsupported', async () => {
  const f = fixture({ 'main.md': '', 'child.md': '嵌入正文' });
  const text = await new RedBookParser(f.app, f.callback).parse('# 标题\n\n![[child]]');
  assert.match(text, /嵌入正文/);
  assert.doesNotMatch(text, /<[^>]+>/);
  await assert.rejects(WorkflowDataManager.getInstance().runWorkflow(f.app, 'main.md', 'start'), /未启用/);
});

test('independent plugin startup registers its own identity with no default network calls', async () => {
  const f = fixture();
  const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  assert.equal(manifest.id, 'obridge');
  assert.equal(manifest.name, 'OBridge');
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.isDesktopOnly, true);
  const plugin = new OBridgePlugin(f.app, manifest);
  await plugin.onload();
  assert.equal(plugin.views.size, 0);
  assert.deepEqual(plugin.commands.map(command => command.id), ['open-preview', 'insert-local-widget']);
  assert.equal(NMPSettings.getInstance().authKey, '');
  assert.deepEqual(requests, []);
  plugin.onunload();
});

test('export uses a styled cloned snapshot with local images and sanitizes raw note HTML', async () => {
  const f = fixture({ 'note.md': '# Snapshot\n\n![[pic.png]]\n\n<script>alert(1)</script>', 'pic.png': 'PNG' });
  const root = document.createElement('div');
  const render = new LocalRender(f.app, f.note);
  await render.render(root);
  const before = root.innerHTML;
  const html = await render.output(root);
  assert.match(html, /data:image\/png;base64,UE5H/);
  assert.match(html, /style=/);
  assert.doesNotMatch(html, /<script/);
  assert.equal(root.innerHTML, before);
  render.dispose();
});

test('preview mounts and switches notes without showing an older async render', async () => {
  const f = fixture({ 'slow.md': '# Old', 'new.md': '# New' });
  let finishOld;
  f.app.vault.cachedRead = file => file.path === 'slow.md'
    ? new Promise(resolve => { finishOld = resolve; }) : Promise.resolve('# New');
  usePluginStore.getState().setApp(f.app);
  useRenderStore.getState().setNote(f.note);
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createPreview(mount);
  for (let i = 0; i < 30 && !finishOld; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(finishOld, 'first render started');
  useRenderStore.getState().setNote(f.files.get('new.md'));
  for (let i = 0; i < 30 && !mount.querySelector('h1'); i++) await new Promise(resolve => setTimeout(resolve, 5));
  finishOld('# Old');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(mount.querySelector('h1')?.textContent, 'New');
  assert.ok(mount.querySelector('[role="tablist"]'));
  assert.equal(mount.querySelector('button').disabled, false);
  root.unmount();
  mount.remove();
  assert.deepEqual(requests, []);
});

test('original article themes and packaged code highlights work without a legacy plugin', async () => {
  const highlights = JSON.parse(await readFile('resources/highlights.json', 'utf8'));
  assert.equal(highlights.length, 72);
  for (const item of highlights) {
    const css = await readFile(`resources/highlights/${item.name}.css`, 'utf8');
    assert.ok(css.length);
    for (const match of css.matchAll(/url\(([^)]+)\)/g)) assert.ok(match[1].replace(/^["']|["']$/g, '').startsWith('data:'), 'CSS resource must carry its image data');
  }
  const f = fixture();
  f.app.vault.adapter.exists = async () => false;
  AssetsManager.setup(f.app, { id: 'obridge', version: '0.1.1' });
  const assets = AssetsManager.getInstance();
  await assets.loadAssets();
  assert.deepEqual(assets.themes.map(theme => theme.className), ['obridge-clean', 'obridge-paper', 'obridge-ink']);
  for (const theme of assets.themes) {
    const css = await readFile(`src/themes/${theme.className}.theme.css`, 'utf8');
    assert.ok(theme.css.includes(css));
  }
  assert.equal(assets.getTheme('obsidian-light'), assets.defaultTheme);
  assets.themes.push({name: 'Local', className: 'local', css: '.note-to-mp { color: green; }'});
});

const xhsSource = '---\ntype: xhs\n平台标题: 测试笔记\n---\n# 配图清单\n\n```dataviewjs\nawait dv.view("gallery", { order: ["b.png", "a.png"] });\n```\n\n# 分图脚本\n\n内部脚本\n\n# 正文文案\n\n%% 私密提示 %%\n\n普通正文\n\n第二段 🎈\n\n# 话题标签\n\n```text\n#标签 #生活\n```';
const buttonNamed = (mount, name) => Array.from(mount.querySelectorAll('button')).find(button => button.textContent === name);

test('article theme and platform selection survive a switch to the standalone Xiaohongshu preview', async () => {
  const f = fixture({ 'note.md': '# 可用的界面\n\n普通正文', 'post.md': xhsSource });
  usePluginStore.getState().setApp(f.app);
  useRenderStore.getState().setNote(f.note);
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createPreview(mount);
  const waitFor = async predicate => {
    for (let i = 0; i < 80 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(predicate());
  };
  await waitFor(() => mount.querySelector('h1'));
  assert.equal(mount.querySelectorAll('[role="tab"]').length, 3);
  assert.doesNotMatch(mount.textContent, /小红书/);
  assert.ok(mount.querySelector('select[aria-label="排版主题"]'));
  assert.ok(mount.querySelector('select[aria-label="代码高亮"]'));
  const theme = mount.querySelector('select[aria-label="排版主题"]');
  theme.value = 'local';
  theme.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  await waitFor(() => mount.querySelector('style')?.textContent.includes('green'));
  mount.querySelectorAll('[role="tab"]')[2].click();
  await waitFor(() => mount.querySelector('[aria-label="复制原始 Markdown"]'));
  useRenderStore.getState().setNote(f.files.get('post.md'));
  await waitFor(() => buttonNamed(mount, '复制文案'));
  assert.equal(mount.querySelector('[role="tablist"]'), null);
  assert.match(mount.textContent, /普通正文/);
  assert.doesNotMatch(mount.textContent, /内部脚本|私密提示|配图清单|dv.view|话题标签|图文卡片|原始 Markdown/);
  assert.equal(mount.querySelector('[aria-label="小红书输出方式"], [aria-label="卡片排版设置"], .md-to-image-page-frame'), null);
  assert.ok(buttonNamed(mount, '导出配图'));
  useRenderStore.getState().setNote(f.note);
  await waitFor(() => mount.querySelector('[aria-label="复制原始 Markdown"]'));
  assert.equal(buttonNamed(mount, '复制标签'), undefined);
  assert.deepEqual(requests, []);
  root.unmount();
  mount.remove();
});

test('theme migration preserves original settings, source CSS, and all old binding forms', async () => {
  const folder = '@附件/主题';
  const config = '.obsidian/obridge-theme-folder.json';
  const path = folder + '/奶油.CSS';
  const dataPath = '.obsidian/plugins/obridge/data.json';
  const id = 'css:奶油.css';
  const css = ':root { background-color:#faefdb } h2 { color:#654321 }';
  const sources = {
    'default.md': '## Heading',
    'old.md': '---\n样式: css:奶油.css\n---\n\n## Heading',
    'mapped.md': '---\n版式: css:奶油.css\n---\n\n## Heading',
    'legacy.md': '---\n自定义样式笔记: styles/legacy.md\n---\n\n## Heading',
    'styles/legacy.md': '.note-to-mp h2 { color: teal }',
    'other/legacy.md': '.note-to-mp h2 { color: red }',
    'expert.md': 'frontmatter:\n  theme: 版式',
  };
  const f = fixture(sources);
  const original = { defaultStyle: id, customWidgets: [customSample()], expertSettingsNote: 'expert.md', oldOption: { enabled: true } };
  const originalText = JSON.stringify(original, null, 2);
  const stored = new Map([[config, JSON.stringify(folder)], [path, css], [dataPath, originalText], [folder + '/坏.css', 'h2 {']]);
  const adapter = f.app.vault.adapter;
  let available = true;
  adapter.exists = async path => stored.has(path) || (path === folder && available) || Object.hasOwn(sources, path);
  adapter.list = async () => ({ files: [...stored.keys()].filter(file => file.startsWith(folder + '/')), folders: [] });
  adapter.write = async (path, value) => { stored.set(path, value); };
  adapter.read = async path => stored.get(path) ?? sources[path];
  const settingsBefore = NMPSettings.allSettings();
  AssetsManager.setup(f.app, { id: 'obridge' });
  const assets = AssetsManager.getInstance();
  const previousThemes = assets.themes;
  const plugin = new OBridgePlugin();
  plugin.app = f.app;
  plugin.manifest = { id: 'obridge' };
  plugin.assetsManager = assets;
  plugin.loadData = async () => JSON.parse(stored.get(dataPath));
  plugin.saveData = async data => { stored.set(dataPath, JSON.stringify(data)); };
  const mount = document.createElement('div');
  document.body.append(mount);
  try {
    NMPSettings.loadSettings(original);
    const settings = NMPSettings.getInstance();
    const scanned = await assets.readLegacyThemeDefinitions(true);
    assert.deepEqual(scanned.themes.map(row => row.definition), [{ id, name: '奶油', css }]);
    assert.match(scanned.errors[0], /坏.css/);
    const migrated = scanned.themes.map(row => row.definition);
    const backup = await plugin.saveCustomThemes(migrated, settings.customThemes, true);
    assert.equal(stored.get(backup), originalText);
    assert.equal(stored.get(path), css);
    assert.deepEqual(await plugin.loadData(), { ...original, customThemes: migrated });
    assert.deepEqual(scanned.themes.map(row => row.definition), settings.customThemes);

    // Read-back corruption restores every byte and leaves the loaded definitions intact.
    const beforeFailure = stored.get(dataPath);
    const save = plugin.saveData;
    plugin.saveData = async data => save({ ...data, oldOption: 'corrupted' });
    await assert.rejects(plugin.saveCustomThemes([{ ...migrated[0], css: 'h2 { color: red }' }], settings.customThemes), /回读校验失败/);
    assert.equal(stored.get(dataPath), beforeFailure);
    assert.deepEqual(settings.customThemes, migrated);
    plugin.saveData = save;

    available = false;
    await assets.loadThemes();
    assert.equal(assets.getTheme(id).name, '奶油');
    for (const name of ['default.md', 'old.md', 'mapped.md', 'legacy.md']) {
      const render = new LocalRender(f.app, f.files.get(name));
      await render.render(mount);
      assert.deepEqual(render.warnings, []);
      const expected = name === 'legacy.md' ? 'rgb(0, 128, 128)' : 'rgb(101, 67, 33)';
      assert.equal(getComputedStyle(mount.querySelector('h2')).color, expected);
      for (const target of ['clipboard', 'document']) {
        const output = new DOMParser().parseFromString(await render.output(mount, target), 'text/html');
        assert.equal(output.querySelector('h2').style.color, name === 'legacy.md' ? 'teal' : expected);
      }
      render.dispose();
    }

    delete sources['styles/legacy.md'];
    const missing = new LocalRender(f.app, f.files.get('legacy.md'));
    await missing.render(mount);
    assert.match(missing.warnings.join(' '), /styles\/legacy.md/);
    assert.equal(getComputedStyle(mount.querySelector('h2')).color, 'rgb(101, 67, 33)');
    assert.match(await missing.output(mount, 'clipboard'), /Heading/);
    missing.dispose();
  } finally {
    mount.remove();
    assets.themes = previousThemes;
    NMPSettings.loadSettings(settingsBefore);
  }
});

test('custom LESS note refreshes preview and copied output, and failed compilation is retryable', async () => {
  const settings = NMPSettings.getInstance();
  const saved = settings.customCSSNote;
  const path = 'styles/custom.md';
  const sources = { 'article.md': '# Heading\n\nBody', [path]: '```less\n@paper: #faf7ed;\n.note-to-mp { background-color: @paper; h1 { color: #304d3e; } }\n```' };
  const f = fixture(sources);
  const assets = AssetsManager.getInstance();
  AssetsManager.setup(f.app, { id: 'obridge', version: '0.1.2' });
  settings.customCSSNote = path;
  assets.customCSS = '';
  assets.customNotePath = '';
  const mount = document.createElement('div');
  document.body.append(mount);
  try {
    const first = new LocalRender(f.app, f.note);
    await first.render(mount);
    assert.equal(getComputedStyle(mount.querySelector('.obridge-article')).backgroundColor, 'rgb(250, 247, 237)');
    const output = document.createElement('div');
    output.innerHTML = await first.output(mount);
    assert.equal(output.querySelector('h1').style.color, 'rgb(48, 77, 62)');
    first.dispose();
    sources[path] = '```less\n.note-to-mp { color: @missing; }\n```';
    f.files.get(path).stat.mtime++;
    const broken = new LocalRender(f.app, f.note);
    await broken.render(mount);
    assert.match(broken.warnings.join(" "), /missing/);
    assert.equal(mount.querySelector("h1").textContent, "Heading");
    assert.match(await broken.output(mount), /Heading/);
    assert.doesNotMatch(broken.css, /@missing/);
    broken.dispose();
    // Correcting a failed read must work even if the host retains that mtime.
    sources[path] = '```less\n.note-to-mp { background-color: #e6ece3; }\n```';
    const fixed = new LocalRender(f.app, f.note);
    await fixed.render(mount);
    assert.equal(getComputedStyle(mount.querySelector('.obridge-article')).backgroundColor, 'rgb(230, 236, 227)');
    fixed.dispose();
    settings.customCSSNote = '';
    await assets.loadCustomCSS();
    settings.customCSSNote = path;
    await assets.loadCustomCSS();
    assert.match(assets.customCSS, /#e6ece3/);
  } finally {
    settings.customCSSNote = saved;
    assets.customCSS = '';
    assets.customNotePath = '';
    mount.remove();
  }
});

test('missing per-note CSS preserves the selected theme, export, and recovery after removing the property', async () => {
  const settings = NMPSettings.getInstance();
  const saved = settings.customCSSNote;
  settings.customCSSNote = '';
  const sources = { 'article.md': '---\n样式: removed-theme\n自定义样式笔记: styles/missing.md\n---\n# Heading\n\nBody' };
  const f = fixture(sources);
  const assets = AssetsManager.getInstance();
  const themes = assets.themes;
  AssetsManager.setup(f.app, { id: 'obridge', version: '0.1.33' });
  assets.themes = [...themes, { name: 'Selected', className: 'selected', css: '.note-to-mp h1 { color: #123456; }' }];
  const mount = document.createElement('div');
  try {
    const render = new LocalRender(f.app, f.note, { theme: 'selected' });
    await render.render(mount);
    assert.equal(mount.querySelector('h1').textContent, 'Heading');
    assert.match(render.warnings.join('\n'), /旧样式引用.*styles\/missing.md/s);
    assert.match(render.warnings.join('\n'), /无法确认主题引用.*removed-theme/);
    const output = document.createElement('div');
    output.innerHTML = await render.output(mount);
    assert.equal(output.querySelector('h1').style.color, 'rgb(18, 52, 86)');
    assert.doesNotMatch(output.textContent, /预览提示|找不到/);
    render.dispose();
    sources['article.md'] = '# Heading\n\nBody';
    const fixed = new LocalRender(f.app, f.note, { theme: 'selected' });
    await fixed.render(mount);
    assert.deepEqual(fixed.warnings, []);
    assert.match(fixed.css, /#123456/);
    fixed.dispose();
  } finally { settings.customCSSNote = saved; assets.themes = themes; }
});

test('preview shows a missing-style warning while theme switching and copy remain available', async () => {
  const settings = NMPSettings.getInstance();
  const saved = { customCSSNote: settings.customCSSNote, defaultStyle: settings.defaultStyle };
  settings.customCSSNote = '';
  const f = fixture({ 'article.md': '---\n自定义样式笔记: styles/missing.md\n---\n# Heading\n\nBody' });
  const assets = AssetsManager.getInstance();
  const themes = assets.themes;
  AssetsManager.setup(f.app, { id: 'obridge', version: '0.1.33' });
  assets.themes = [...themes, { name: 'Selected', className: 'selected', css: '.note-to-mp h1 { color: #123456; }' }];
  usePluginStore.getState().setApp(f.app);
  usePluginStore.getState().setPlugin({ saveSettings: async () => {} });
  useRenderStore.getState().setNote(f.note);
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createPreview(mount);
  const wait = async condition => { for (let i = 0; i < 100 && !condition(); i++) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(condition()); };
  try {
    const previewReady = () => mount.querySelector('[aria-label="预览提示"]') && !mount.textContent.includes('正在渲染…');
    await wait(previewReady);
    assert.match(mount.querySelector('[aria-label="预览提示"]').textContent, /styles\/missing.md/);
    assert.equal(mount.querySelector('[role="alert"]'), null);
    assert.equal(mount.querySelector('h1').textContent, 'Heading');
    assert.equal(mount.querySelector('[aria-label="导出 HTML"]').disabled, false);
    const select = mount.querySelector('[aria-label="排版主题"]');
    select.value = 'selected';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
    await wait(() => previewReady() && mount.querySelector('.obridge-article') && mount.querySelector('style')?.textContent.includes('#123456'));
    assert.equal(mount.querySelector('[aria-label="导出 HTML"]').disabled, false);
    assert.equal(mount.querySelector('[aria-label="复制富文本"], [aria-label="上传图片并复制整篇"]').disabled, false);
  } finally { root.unmount(); mount.remove(); Object.assign(settings, saved); assets.themes = themes; }
});

test('custom theme loads from vault storage before metadata indexing, bypassing an empty cached read', async () => {
  const path = '@附件/排版/主题.md';
  const f = fixture();
  f.app.metadataCache.getFirstLinkpathDest = () => null;
  f.app.vault.getAllLoadedFiles = () => [];
  f.app.vault.cachedRead = async () => '';
  f.app.vault.adapter = {
    exists: async p => p === path,
    stat: async () => ({ type: 'file', mtime: 2 }),
    read: async () => '```less\n@paper: #faf7ed; .note-to-mp { background-color: @paper; }\n```',
  };
  const assets = AssetsManager.getInstance();
  const settings = NMPSettings.getInstance();
  const saved = settings.customCSSNote;
  AssetsManager.setup(f.app, { id: 'obridge', version: '0.1.3' });
  settings.customCSSNote = path;
  assets.customNotePath = '';
  try {
    await assets.loadCustomCSS();
    assert.equal(assets.customCSSError, '');
    assert.match(assets.customCSS, /#faf7ed/);
    assert.equal(assets.customNotePath, path);
    settings.customCSSNote = '../outside.md';
    await assets.loadCustomCSS();
    assert.ok(assets.customCSSError);
    assert.equal(assets.customCSS, '');
  } finally { settings.customCSSNote = saved; assets.customNotePath = ''; assets.customCSS = ''; assets.customCSSError = ''; }
});

test('native platforms never load custom themes and copy semantic content without author CSS', async () => {
  const settings = NMPSettings.getInstance();
  const saved = { customCSSNote: settings.customCSSNote, baseCSS: settings.baseCSS };
  settings.customCSSNote = 'missing-theme.md';
  settings.baseCSS = 'background: magenta;';
  const f = fixture({ 'article.md': '# Heading\n\n**Bold** and [link](https://example.com)\n\n<span style="color:red">raw</span>\n\n```js\nconst x = 1;\n```' });
  AssetsManager.setup(f.app, { id: 'obridge', version: '0.1.4' });
  try {
    for (const platform of ['zhihu', 'sspai']) {
      const render = new LocalRender(f.app, f.note, { platform });
      const mount = document.createElement('div');
      await render.render(mount);
      assert.doesNotMatch(render.css, /magenta|note-to-mp/);
      assert.equal(mount.querySelector('.note-to-mp'), null);
      assert.equal(mount.querySelector('[style]'), null);
      const html = await render.output(mount);
      assert.doesNotMatch(html, /style=|class=|<style|magenta|note-to-mp/);
      assert.match(html, /<strong>Bold<\/strong>/);
      assert.match(html, /href="https:\/\/example.com"/);
      assert.match(html, /<pre(?: lang="javascript")?><code/);
      render.dispose();
    }
  } finally { Object.assign(settings, saved); }
});

test('platform switching hides theme controls and restores them only for theme-capable output', async () => {
  const f = fixture({ 'article.md': '# Heading\n\nBody' });
  const settings = NMPSettings.getInstance();
  const saved = settings.customCSSNote;
  settings.customCSSNote = '';
  AssetsManager.setup(f.app, { id: 'obridge', version: '0.1.4' });
  usePluginStore.getState().setApp(f.app);
  useRenderStore.getState().setNote(f.note);
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createPreview(mount);
  const waitFor = async predicate => {
    for (let i = 0; i < 60 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(predicate());
  };
  try {
    await waitFor(() => mount.querySelector('.obridge-article'));
    assert.ok(mount.querySelector('[aria-label="排版主题"]'));
    for (const [index, platform] of [[1, 'zhihu'], [2, 'sspai']]) {
      mount.querySelectorAll('[role="tab"]')[index].click();
      await waitFor(() => mount.querySelector(`.obridge-platform-${platform}`));
      assert.equal(mount.querySelector('[aria-label="排版主题"]'), null);
      assert.equal(mount.querySelector('[aria-label="代码高亮"]'), null);
      assert.equal(mount.querySelector('input[aria-label="代码行号"]'), null);
      assert.doesNotMatch(mount.textContent, /自定义样式已加载/);
      assert.ok(mount.querySelector('[aria-label="导出 HTML"]'));
    }
    mount.querySelectorAll('[role="tab"]')[0].click();
    await waitFor(() => mount.querySelector('.note-to-mp'));
    assert.ok(mount.querySelector('[aria-label="排版主题"]'));
  } finally { root.unmount(); mount.remove(); settings.customCSSNote = saved; }
});

test('ported upstream content rules preserve native callouts, captions and footnotes', async () => {
  const f = fixture({ 'article.md': '' });
  const callback = { ...f.callback, isWechat: () => false };
  const settings = NMPSettings.getInstance();
  const saved = settings.useFigcaption;
  settings.useFigcaption = true;
  try {
    const html = await new MarkedParser(f.app, callback).parse('> [!note] Native title\n> **Quote body**\n\n> [!note]\n> No default label\n\nText[^a] and ==**marked**==.\n\n![Caption](https://example.com/image.png)\n\n[^a]: A **footnote**\n    continued.', f.note);
    assert.match(html, /<blockquote><strong>Native title<\/strong><br>/);
    assert.doesNotMatch(html, /note-callout|<strong>note<\/strong>/);
    assert.match(html, /<figure><img[^>]*><figcaption>Caption<\/figcaption><\/figure>/);
    assert.doesNotMatch(html, /<p><figure>/);
    assert.match(html, /<mark><strong>marked<\/strong><\/mark>/);
    assert.match(html, /href="#obridge-fn-0-1"/);
    assert.match(html, /A <strong>footnote<\/strong><br>continued/);
    assert.match(html, /返回正文/);
    assert.doesNotMatch(html, /\[\^a\]/);
  } finally { settings.useFigcaption = saved; }
});

test('platform structure adapters apply heading limits and SSPAI table fallback before copy', async () => {
  const f = fixture({ 'article.md': '# Large\n\n## Middle\n\n### Small\n\n==Mark==\n\n- [x] Done\n\n| Key | Value |\n| --- | --- |\n| A | B |' });
  for (const platform of ['zhihu', 'sspai']) {
    const render = new LocalRender(f.app, f.note, { platform });
    const mount = document.createElement('div');
    await render.render(mount);
    assert.equal(mount.querySelector('h1'), null);
    assert.equal(mount.querySelector('mark'), null);
    assert.equal(mount.querySelector('input'), null);
    assert.match(mount.textContent, /☑/);
    if (platform === 'sspai') {
      assert.equal(mount.querySelector('table'), null);
      assert.ok(mount.querySelector('h4'));
      assert.match(await render.output(mount), /Key：/);
      assert.ok(render.warnings.some(warning => warning.includes('表格')));
    } else assert.ok(mount.querySelector('table'));
    render.dispose();
  }
});

test('native clipboard keeps code without a duplicate language header; HTML export retains its preview structure', async () => {
  const f = fixture({ 'article.md': '```js\nconst value = 1;\n```' });
  const render = new LocalRender(f.app, f.note, { platform: 'sspai' });
  const mount = document.createElement('div');
  try {
    await render.render(mount);
    assert.equal(mount.querySelector('[data-obridge-code-label]').textContent, 'Javascript');
    const copy = await render.output(mount);
    assert.doesNotMatch(copy, /data-obridge-code-header|data-obridge-code-label/);
    const copied = document.createElement('div'); copied.innerHTML = copy;
    assert.equal(copied.querySelector('pre code').textContent, 'const value = 1;');
    assert.equal(copied.querySelector('pre').getAttribute('lang'), 'javascript');
    assert.equal(copied.querySelector('pre code span'), null);
    const exported = await render.output(mount, 'document');
    assert.match(exported, /data-obridge-code-header/);
    assert.match(exported, /obridge-platform-sspai/);
    assert.ok(mount.querySelector('[data-obridge-code-header]'), 'copy must not mutate preview');
  } finally { render.dispose(); }
});

test('native footnotes retain text without links that editors rewrite to draft URLs', async () => {
  const f = fixture({ 'article.md': 'Statement[^one].\n\n[^one]: Local note.' });
  for (const platform of ['zhihu', 'sspai']) {
    const render = new LocalRender(f.app, f.note, { platform });
    const mount = document.createElement('div');
    try {
      await render.render(mount);
      const html = await render.output(mount);
      assert.match(html, /Statement\[1\]/);
      assert.match(html, /<p>\[1\] Local note/);
      assert.match(html, /Local note/);
      assert.doesNotMatch(html, /href="#obridge-fn-|返回正文|↩/);
      assert.ok(render.warnings.some(message => message.includes('脚注')));
    } finally { render.dispose(); }
  }
});

test('SSPAI paste regressions: no token-created code lines, quote filler paragraphs or adjacent list gap', async () => {
  const f = fixture({ 'article.md': '> [!note] Title\n> Body\n\n```js\nconst value = 1;\nconsole.log(value);\n```\n\n| Key | Value |\n| --- | --- |\n| A | B |\n\n- [x] Done' });
  const render = new LocalRender(f.app, f.note, { platform: 'sspai' });
  const mount = document.createElement('div');
  try {
    await render.render(mount);
    assert.equal(mount.querySelector('blockquote').innerHTML, '<p><strong>Title</strong><br>Body</p>');
    assert.equal(mount.querySelectorAll('ul').length, 1);
    assert.ok(mount.querySelector('pre code [data-obridge-code-token]'), 'preview retains platform syntax tokens');
    const copy = document.createElement('div'); copy.innerHTML = await render.output(mount);
    assert.equal(copy.querySelector('section'), null);
    assert.equal(copy.querySelector('pre code').childNodes.length, 1);
    assert.equal(copy.querySelector('pre code').textContent, 'const value = 1;\nconsole.log(value);');
    assert.equal(copy.querySelector('pre').lang, 'javascript');
  } finally { render.dispose(); }
});

test('ribbon preview uses a single in-app modal, follows edits, cleans listeners and reopens', async () => {
  const f = fixture({ 'article.md': '# Modal' });
  const workspaceEvents = new Set(), vaultEvents = new Set();
  const emitter = events => ({
    on(name, callback) { const ref = { name, callback }; events.add(ref); return ref; },
    offref(ref) { events.delete(ref); },
  });
  Object.assign(f.app.workspace, emitter(workspaceEvents), { getActiveFile: () => f.note });
  Object.assign(f.app.vault, emitter(vaultEvents));
  usePluginStore.getState().setApp(f.app);
  useRenderStore.setState({ locked: false });
  const plugin = new OBridgePlugin(f.app, {});
  try {
    await Promise.all([plugin.activateView(), plugin.activateView(), plugin.activateView()]);
    assert.equal(document.querySelectorAll('.obridge-preview-modal').length, 1);
    assert.equal(workspaceEvents.size, 1);
    assert.equal(vaultEvents.size, 1);
    for (let i = 0; i < 80 && !document.querySelector('.obridge-preview-modal h1'); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(document.querySelector('.obridge-preview-modal h1')?.textContent, 'Modal');
    const version = useRenderStore.getState().renderVersion;
    [...vaultEvents][0].callback(f.note);
    assert.equal(useRenderStore.getState().renderVersion, version + 1);
    const explicit = new TFile('explicit.md');
    await plugin.activateView(explicit);
    assert.equal(useRenderStore.getState().note.path, explicit.path);
    plugin.previewModal.close();
    assert.equal(document.querySelector('.obridge-preview-modal'), null);
    assert.equal(workspaceEvents.size, 0);
    assert.equal(vaultEvents.size, 0);
    await plugin.activateView();
    assert.equal(document.querySelectorAll('.obridge-preview-modal').length, 1);
    assert.equal(workspaceEvents.size, 1);
    plugin.onunload();
    assert.equal(document.querySelector('.obridge-preview-modal'), null);
    assert.equal(workspaceEvents.size, 0);
    assert.equal(vaultEvents.size, 0);
  } finally { plugin.onunload(); }
});

test('locking keeps the selected note editable and unlocking follows the latest Markdown note', () => {
  const first = new TFile('first.md'), next = new TFile('next.md');
  const state = () => useRenderStore.getState();
  useRenderStore.setState({ locked: false, latestNote: null });
  state().setNote(first);
  state().toggleLocked();
  state().followNote(next);
  state().followNote(new TFile('image.png'));
  assert.equal(state().note.path, first.path);
  const version = state().renderVersion;
  state().triggerRender(first);
  assert.equal(state().renderVersion, version + 1);
  state().toggleLocked();
  assert.equal(state().note.path, next.path);
  state().followNote(null);
  assert.equal(state().note.path, next.path);
});

test('pop-out preview uses its own clipboard for article and XHS copies', async () => {
  const popout = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://obridge.test', pretendToBeVisual: true });
  const f = fixture({ 'article.md': '# Popout\n\nBody', 'post.md': xhsSource });
  const copied = [];
  popout.window.ClipboardItem = class { constructor(data) { this.data = data; } };
  Object.defineProperty(popout.window.navigator, 'clipboard', { value: { write: async items => copied.push(...items), writeText: async text => copied.push(text) } });
  popout.window.ResizeObserver = class { observe(node) { assert.equal(node.ownerDocument, popout.window.document); } disconnect() {} };
  useRenderStore.setState({ locked: false });
  usePluginStore.getState().setApp(f.app);
  useRenderStore.getState().setNote(f.note);
  const mount = popout.window.document.createElement('div');
  popout.window.document.body.append(mount);
  const root = createPreview(mount);
  const waitFor = async predicate => {
    for (let i = 0; i < 80 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(predicate());
  };
  try {
    await waitFor(() => mount.querySelector('h1'));
    const copy = mount.querySelector('[aria-label="复制富文本"]');
    await waitFor(() => !copy.disabled);
    copy.click();
    await waitFor(() => copied.length);
    assert.ok(copied[0] instanceof popout.window.ClipboardItem);
    useRenderStore.getState().setNote(f.files.get('post.md'));
    await waitFor(() => buttonNamed(mount, '复制文案'));
    buttonNamed(mount, '复制文案').click();
    await waitFor(() => copied.length === 2);
    assert.equal(copied[1], '普通正文\n\n第二段 🎈\n\n#标签 #生活');
  } finally { root.unmount(); popout.window.close(); }
});

test('preview tabs support keyboard navigation and disappear on XHS notes', async () => {
  const f = fixture({ 'article.md': '# Keyboard\n\nBody', 'post.md': xhsSource });
  usePluginStore.getState().setApp(f.app);
  useRenderStore.setState({ locked: false });
  useRenderStore.getState().setNote(f.note);
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createPreview(mount);
  const waitFor = async predicate => {
    for (let i = 0; i < 80 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(predicate());
  };
  try {
    await waitFor(() => mount.querySelector('h1'));
    const tabs = mount.querySelectorAll('[role="tab"]');
    assert.equal(mount.querySelector('[role="tablist"]').getAttribute('aria-orientation'), 'vertical');
    assert.equal(mount.querySelector('footer'), null);
    assert.equal(mount.textContent.includes('预览已就绪'), false);
    assert.equal(mount.querySelector('[aria-label="导出 HTML"]').title, '导出 HTML');
    assert.equal(mount.querySelector('[aria-label="复制富文本"]').textContent, '');
    assert.equal(Array.from(tabs).filter(tab => tab.tabIndex === 0).length, 1);
    tabs[0].focus();
    tabs[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await waitFor(() => tabs[1].getAttribute('aria-selected') === 'true');
    assert.equal(document.activeElement, tabs[1]);
    assert.equal(mount.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby'), tabs[1].id);
    assert.equal(mount.querySelector('[aria-label="排版主题"]'), null);
    assert.equal(mount.querySelector('[role="tabpanel"]').textContent.includes('正文标题已映射'), false);
    tabs[1].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    await waitFor(() => tabs[2].getAttribute('aria-selected') === 'true');
    assert.equal(tabs.length, 3);
    useRenderStore.getState().setNote(f.files.get('post.md'));
    await waitFor(() => buttonNamed(mount, '复制文案'));
    assert.equal(mount.querySelectorAll('[role="tab"]').length, 0);
  } finally { root.unmount(); mount.remove(); }
});

test('diagram capture waits for host SVG, freezes dimensions, and removes its staging element', async () => {
  const node = document.createElement('div');
  const insert = setTimeout(() => { node.innerHTML = '<svg viewBox="0 0 240 120"><text>流程</text></svg>'; }, 5);
  const png = 'data:image/png;base64,c25hcHNob3Q=';
  try {
    assert.equal(await captureDiagram(node, () => false, async (stage, options) => {
      assert.ok(stage.isConnected);
      assert.equal(options.width, 240);
      assert.equal(options.height, 120);
      assert.equal(options.skipFonts, true);
      assert.equal(stage.querySelector('svg').style.width, '240px');
      return png;
    }), png);
    assert.equal(document.querySelector('[aria-hidden="true"][style*="-100000px"]'), null);
    assert.ok(node.querySelector('svg'), 'source preview was not mutated');
  } finally { clearTimeout(insert); }
});

test('diagram capture reports missing host output, remote resources, missing dimensions and raster failure', async () => {
  const node = document.createElement('div');
  const unexpected = async () => { assert.fail('rasterizer must not run'); };
  await assert.rejects(captureDiagram(node, () => false, unexpected, 0), /未生成可用/);
  node.innerHTML = '<svg viewBox="0 0 20 20"><image href="https://example.test/private.png"/></svg>';
  await assert.rejects(captureDiagram(node, () => false, unexpected), /外部资源/);
  node.innerHTML = '<svg></svg>';
  await assert.rejects(captureDiagram(node, () => false, unexpected), /尺寸/);
  node.innerHTML = '<svg width="20" height="20"></svg>';
  await assert.rejects(captureDiagram(node, () => false, async () => { throw new Error('canvas failed'); }), /canvas failed/);
  assert.equal(document.querySelector('[aria-hidden="true"][style*="-100000px"]'), null);
  await assert.rejects(captureDiagram(node, () => true, unexpected), /取消/);
});

test('nested Mermaid and Excalidraw use their source paths and export the same immutable PNG snapshots', async () => {
  const f = fixture({ 'main.md': '![[sub/child]]', 'sub/child.md': '```mermaid\ngraph LR\nA-->B\n```\n\n![[drawing.excalidraw.md]]', 'sub/drawing.excalidraw.md': 'drawing' });
  const sources = [];
  const png = 'data:image/png;base64,c25hcHNob3Q=';
  MarkdownRenderer.handler = async (_app, markdown, node, path) => {
    sources.push({ path, markdown });
    node.innerHTML = '<svg viewBox="0 0 240 120"><text>图表</text></svg>';
  };
  try {
    for (const platform of ['wechat', 'zhihu', 'sspai', 'redbook']) {
      let captures = 0;
      const render = new LocalRender(f.app, f.note, { platform, diagramRasterizer: async () => { captures++; return png; } });
      const root = document.createElement('div');
      await render.render(root);
      assert.equal(captures, 2);
      assert.deepEqual(render.warnings.filter(value => /未生成|无法|图表/.test(value)), []);
      assert.equal(root.querySelectorAll('img').length, 2);
      const before = root.innerHTML;
      const html = await render.output(root);
      const fragment = await render.fragment(root);
      assert.equal(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('img').length, 2);
      assert.equal(new DOMParser().parseFromString(fragment, 'text/html').querySelectorAll('img').length, 2);
      assert.match(html, /data:image\/png;base64,c25hcHNob3Q=/);
      assert.equal(root.innerHTML, before);
      assert.equal(captures, 2, 'copy and HTML fragments reuse captured images');
      render.dispose();
      await assert.rejects(render.output(root), /预览已关闭/);
    }
    assert.equal(sources.length, 4);
    assert.ok(sources.every(source => source.path === 'sub/child.md'));
    assert.ok(sources.some(source => source.markdown.includes('drawing.excalidraw.md')));
  } finally { MarkdownRenderer.handler = async () => {}; }
});

test('diagram render failure stays visible and blocks incomplete exports', async () => {
  const f = fixture({ 'note.md': '```mermaid\ngraph LR\nA-->B\n```' });
  const previousMermaid = mermaidHost.handler;
  mermaidHost.handler = async () => { throw new Error('invalid diagram'); };
  const render = new LocalRender(f.app, f.note);
  try {
    const root = document.createElement('div');
    await render.render(root);
    assert.match(root.textContent, /invalid diagram/);
    assert.match(render.warnings.join(' '), /mermaid（note.md）/);
    await assert.rejects(render.output(root), /图表无法导出.*invalid diagram/);
    await assert.rejects(render.fragment(root), /图表无法导出.*invalid diagram/);
  } finally { render.dispose(); mermaidHost.handler = previousMermaid; }
});

test('host image snapshots wait for decoding and preserve intrinsic image size', async () => {
  const node = document.createElement('div');
  const image = document.createElement('img');
  image.src = 'data:image/png;base64,c25hcHNob3Q=';
  Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 640 }, naturalHeight: { value: 320 } });
  node.append(image);
  await captureDiagram(node, () => false, async (_stage, options) => {
    assert.equal(options.width, 640);
    assert.equal(options.height, 320);
    return image.src;
  });
  assert.equal(node.firstElementChild, image);
});

test('disposing while a diagram is rasterizing cancels its result and cleans capture nodes', async () => {
  const f = fixture({ 'note.md': '```mermaid\ngraph LR\nA-->B\n```' });
  MarkdownRenderer.handler = async (_app, _md, node) => { node.innerHTML = '<svg viewBox="0 0 20 20"></svg>'; };
  let release;
  const render = new LocalRender(f.app, f.note, { diagramRasterizer: () => new Promise(resolve => { release = resolve; }) });
  try {
    const root = document.createElement('div');
    const rendering = render.render(root);
    for (let i = 0; i < 30 && !release; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(release);
    render.dispose();
    release('data:image/png;base64,c25hcHNob3Q=');
    await rendering;
    assert.equal(document.querySelector('[aria-hidden="true"][style*="-100000px"]'), null);
    assert.equal(root.querySelector('img'), null);
    await assert.rejects(render.output(root), /预览已关闭/);
  } finally { render.dispose(); MarkdownRenderer.handler = async () => {}; }
});

test('diagram capture ignores toolbar SVG icons and bounds a stuck rasterizer', async () => {
  const node = document.createElement('div');
  node.innerHTML = '<pre><button class="copy-code-button"><svg width="24" height="24"></svg></button></pre>';
  let calls = 0;
  await assert.rejects(captureDiagram(node, () => false, async () => { calls++; return ''; }, 0), /未生成可用/);
  assert.equal(calls, 0);
  node.innerHTML += '<svg viewBox="0 0 240 120"><text>Actual diagram</text></svg>';
  await assert.rejects(captureDiagram(node, () => false, async (_stage, options) => {
    assert.equal(options.width, 240);
    return new Promise(() => {});
  }, 10), /转图超时/);
  assert.equal(document.querySelector('[aria-hidden="true"][style*="-100000px"]'), null);
});

test('local Mermaid API retains generated styles and foreignObject labels while dropping executable nodes', async () => {
  const f = fixture({ 'note.md': '```mermaid\ngraph LR\nA-->B\n```' });
  const previous = mermaidHost.handler;
  mermaidHost.handler = async () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120"><style>rect{fill:green}</style><script>alert(1)</script><rect width="20" height="20"/><foreignObject width="200" height="80"><div xmlns="http://www.w3.org/1999/xhtml">中文节点</div></foreignObject></svg>' });
  let captured = false;
  const render = new LocalRender(f.app, f.note, { diagramRasterizer: async stage => {
    captured = true;
    assert.ok(stage.querySelector('foreignObject'));
    assert.match(stage.textContent, /中文节点/);
    assert.match(stage.querySelector('style').textContent, /fill:green/);
    assert.equal(stage.querySelector('script'), null);
    return 'data:image/png;base64,c25hcHNob3Q=';
  } });
  try { await render.render(document.createElement('div')); assert.equal(captured, true); }
  finally { render.dispose(); mermaidHost.handler = previous; }
});

test('diagram snapshots keep SVG geometry attributes without computed CSS geometry overrides', async () => {
  const node = document.createElement('div');
  node.innerHTML = '<svg viewBox="0 0 200 100"><g transform="translate(50,20)"><rect x="10" y="10" width="80" height="30" fill="green"/></g></svg>';
  await captureDiagram(node, () => false, async stage => {
    const group = stage.querySelector('g');
    const rect = stage.querySelector('rect');
    assert.equal(group.getAttribute('transform'), 'translate(50,20)');
    assert.equal(group.style.transform, '');
    assert.equal(rect.getAttribute('width'), '80');
    assert.equal(rect.style.width, '');
    assert.equal(rect.style.getPropertyValue('x'), '');
    return 'data:image/png;base64,c25hcHNob3Q=';
  });
});

test('large raster allocations respect both edge and pixel budgets without stretching', () => {
  assert.deepEqual(rasterSize(750, 1560), { width: 1500, height: 3120 });
  for (const [w, h] of [[10000,10000], [750,100000], [100000,750], [0.1,10000], [5000,3500]]) {
    const size = rasterSize(w,h);
    assert.ok(size.width >= 1 && size.height >= 1);
    assert.ok(size.width <= 16384 && size.height <= 16384);
    assert.ok(size.width * size.height <= 16 * 1024 * 1024);
    if (Math.min(size.width,size.height) > 1) assert.ok(Math.abs((size.width / size.height) / (w / h) - 1) < 2 / Math.min(size.width, size.height));
  }
  for (const [w,h] of [[0,100],[-1,100],[NaN,10],[10,Infinity]]) assert.throws(() => rasterSize(w,h), /尺寸无效/);
});

test('responsive SVG snapshots derive a missing measured dimension from viewBox', async () => {
  const container = document.createElement('div');
  container.innerHTML = '<svg width="100%" viewBox="0 0 200 100"><rect width="200" height="100"/></svg>';
  container.firstChild.getBoundingClientRect = () => ({ width: 320, height: 0 });
  await captureDiagram(container, () => false, async (_stage, options) => {
    assert.equal(options.width,320); assert.equal(options.height,160);
    return 'data:image/png;base64,c25hcHNob3Q=';
  });
});

test('local image snapshots retain the preview bytes after replacement or deletion and deduplicate reads', async () => {
  const f = fixture({ '文章/主.md': '![[中文 图.svg]]\n\n![[中文 图.svg]]', '文章/中文 图.svg':'<svg>旧图</svg>' });
  let content = '<svg>旧图</svg>';
  let reads = 0;
  f.app.vault.readBinary = async () => { reads++; return new TextEncoder().encode(content).buffer; };
  const render = new LocalRender(f.app,f.note);
  const root = document.createElement('div');
  await render.render(root);
  content = '<svg>替换后的新图</svg>';
  f.files.delete('文章/中文 图.svg');
  const html = await render.output(root);
  const images = new DOMParser().parseFromString(html,'text/html').querySelectorAll('img');
  assert.equal(images.length,2);
  assert.equal(images[0].src,images[1].src);
  assert.equal(root.querySelector('img').src,images[0].src, 'preview and export share the frozen bytes');
  assert.equal(new TextDecoder().decode(Uint8Array.from(atob(images[0].src.split(',')[1]),x=>x.charCodeAt(0))),'<svg>旧图</svg>');
  assert.equal(reads,1);
  render.dispose();
});

test('failed local reads are retryable, and unmanaged relative images fail instead of producing broken HTML', async () => {
  const f=fixture({'pic.png':'PNG'});
  const manager=new LocalImageManager();
  manager.setImage('app://test/pic.png',{resUrl:'app://test/pic.png',filePath:'pic.png',id:1,url:null,media_id:null});
  let failed=true;
  f.app.vault.readBinary=async()=>{if(failed)throw new Error('temporary read failure');return new TextEncoder().encode('PNG').buffer;};
  await assert.rejects(manager.snapshotImages(f.app.vault),/temporary read failure/);
  failed=false;await manager.snapshotImages(f.app.vault);
  const root=document.createElement('div');root.innerHTML='<img src="app://test/pic.png">';
  assert.match(await manager.embleImages(root,f.app.vault),/data:image\/png/);
  root.innerHTML='<img src="unregistered-local.png">';
  await assert.rejects(manager.embleImages(root,f.app.vault),/图片未登记/);
  manager.cleanup();
});

test('Chinese nested heading and block embeds register the correct same-name SVG and drawing source paths', async () => {
  const f=fixture({'main.md':'','同名图.svg':'ROOT','子目录/章节.md':'# 图片章节\n![[同名图.svg|320]]\n\n![[同名图.svg]] ^image-block\n\n![[绘图.excalidraw]]\n# 下一节\n不应包含','子目录/同名图.svg':'CHILD','子目录/绘图.excalidraw':'{}'});
  const sources=[];f.callback.cacheElement=(category,id,markdown,sourcePath)=>sources.push({category,sourcePath});
  const parser=new MarkedParser(f.app,f.callback);
  const html=await parser.parse('![[子目录/章节#图片章节]]',f.note);
  assert.doesNotMatch(html,/不应包含/);
  assert.ok(f.images.every(image=>image.path==='子目录/同名图.svg'));
  assert.equal(sources[0].sourcePath,'子目录/章节.md');
  const block=await parser.parse('![[子目录/章节#^image-block]]',f.note);
  assert.doesNotMatch(block,/\^image-block/);
  assert.match(decodeURI(block),/app:\/\/test\/子目录\/同名图.svg/);
  await assert.rejects(parser.parse('![[子目录/章节#不存在]]',f.note),/找不到标题/);
  await assert.rejects(parser.parse('![[子目录/章节#^missing]]',f.note),/找不到块/);
  await assert.rejects(parser.parse('![缺失](不存在.png)',f.note),/找不到图片/);
});

test('the user acceptance kit has resolvable positive examples and deliberate, classified failures', async () => {
  const { readdir } = await import('node:fs/promises');
  const base='tests/fixtures/boundaries';
  const sources={};
  async function collect(path='') {
    for (const entry of await readdir(base+(path?'/'+path:''),{withFileTypes:true})) {
      const relative=(path?path+'/':'')+entry.name;
      if(entry.isDirectory()) await collect(relative);
      else sources[relative]=await readFile(base+'/'+relative,'utf8');
    }
  }
  await collect();
  const f=fixture(sources);
  for (const path of Object.keys(sources).filter(path=>/^0[1-5]-.*\.md$/.test(path))) {
    const html=await new MarkedParser(f.app,f.callback).parse(sources[path],f.files.get(path));
    assert.doesNotMatch(html,/obridge-unresolved/,path);
    assert.doesNotMatch(html,/OUTSIDE：/,path);
  }
  assert.ok(f.images.some(x=>x.path==='子目录/中文 图.svg'));
  assert.ok(f.images.some(x=>x.path==='子目录/同名图.svg'));
  assert.ok(f.elements.some(x=>x.kind==='excalidraw'));
  for (const [path,message] of [['错误-缺失图片.md',/找不到图片/],['错误-缺失标题.md',/找不到标题/],['错误-缺失块.md',/找不到块/]]) {
    await assert.rejects(new MarkedParser(f.app,f.callback).parse(sources[path],f.files.get(path)),message);
  }
  assert.match(await new MarkedParser(f.app,f.callback).parse(sources['错误-循环嵌入.md'],f.files.get('错误-循环嵌入.md')),/循环或过深/);
});

test('block IDs stay invisible in normal embeds while code literals and nonterminal carets remain intact', async () => {
  const f=fixture();
  const html=await new MarkedParser(f.app,f.callback).parse('普通段落 ^hidden-id\n\n`代码 ^keep-code`\n\n```text\n代码 ^keep-fenced\n```\n\n中间 ^keep-text 不是块标记',f.note);
  assert.doesNotMatch(html,/hidden-id/);
  assert.match(html,/\^keep-code/);
  assert.match(html,/\^keep-fenced/);
  assert.match(html,/\^keep-text/);
});

test('bundled formula engine produces self-contained LaTeX/AsciiMath glyph SVG without network or shared macros', () => {
  const before = requests.length;
  for (const [source, language] of [['\\frac{1}{2}+\\sqrt{x}', 'latex'], ['sum_(n=1)^oo 1/n^2', 'asciimath']]) {
    const svg = core.formulaSVG(source, language, true);
    assert.match(svg, /^<svg/); assert.match(svg, /<path/);
    assert.doesNotMatch(svg, /<use|<script|<image|href=|currentColor/);
    assert.equal(core.formulaSVG(source, language, true), svg);
  }
  core.formulaSVG('\\newcommand{\\obrtest}{x}\\obrtest', 'latex', false);
  assert.throws(() => core.formulaSVG('\\obrtest', 'latex', false), /公式错误/);
  assert.equal(requests.length, before);
  core.cleanMathCache();
});

test('invalid and excessive formulas fail visibly without enabling TeX resource loading', () => {
  for (const source of ['\\frac{1}{', '\\unknownObridge', '\\require{html}', '\\href{https://example.com}{x}', 'x'.repeat(10001), '']) {
    assert.throws(() => core.formulaSVG(source, 'latex', false), /公式/);
  }
});

test('formula syntax handles inline/block and explicit languages, preserving currency, code and escapes', async () => {
  const f = fixture({'note.md': ''});
  NMPSettings.getInstance().math = 'latex';
  const source = '行内 $x^2$，价格 $ 5 与 \\$10。`$literal$`\n\n$$\n\\sum_{n=1}^3 n\n$$\n\n```asciimath\nsqrt(x)+1/2\n```\n\n```text\n$x$\n```';
  const html = await new MarkedParser(f.app, f.callback).parse(source, f.note);
  const root = new DOMParser().parseFromString(html, 'text/html');
  assert.equal(root.querySelectorAll('img[data-obridge-formula]').length, 3);
  assert.match(root.body.textContent, /价格 \$ 5 与 \$10/);
  assert.match(html, /<code>\$literal\$<\/code>/);
  assert.match(html, /\$x\$/);
  for (const image of root.querySelectorAll('img')) assert.match(decodeURIComponent(image.src), /<svg.*<path/s);
  NMPSettings.getInstance().math = 'asciimath';
  assert.match(await new MarkedParser(f.app, f.callback).parse('$sqrt(x)$', f.note), /data:image\/svg\+xml/);
  NMPSettings.getInstance().math = 'latex';
});

test('raw inline/block and fenced SVG become embedded images while unsafe SVG fails', async () => {
  const f = fixture({'note.md': ''});
  const svg = '<svg viewBox="0 0 100 30" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="30" fill="#245e86"/></svg>';
  const html = await new MarkedParser(f.app, f.callback).parse(`内联 ${svg} 完毕\n\n${svg}\n\n\`\`\`svg\n${svg}\n\`\`\``, f.note);
  assert.equal((html.match(/data:image\/svg\+xml/g) || []).length, 3);
  for (const unsafe of ['<script>alert(1)</script>', '<image href="https://example.com/a.png"/>', '<rect onclick="alert(1)"/>', '<style>@import "https://example.com/a.css";</style>', '<use href="https://example.com/a.svg#x"/>']) {
    assert.throws(() => core.localSVG(`<svg xmlns="http://www.w3.org/2000/svg">${unsafe}</svg>`, false), /SVG/);
  }
  assert.throws(() => core.localSVG('<svg><g></svg>', true), /SVG/);
});

test('every local catalog template renders Markdown body and escaped titles, unknown legacy IDs fail', async () => {
  const f = fixture({'note.md': ''});
  for (const widget of core.localWidgets) {
    const markdown = core.widgetMarkdown(widget.id, '<img onerror=bad>', '**正文**\n\n第二段');
    const html = await new MarkedParser(f.app, f.callback).parse(markdown, f.note);
    assert.match(html, new RegExp('data-obridge-widget="' + widget.id + '"'));
    assert.match(html, /<strong>正文<\/strong>/);
    assert.match(html, /&lt;img onerror=bad&gt;/);
    assert.equal(new DOMParser().parseFromString(html, 'text/html').querySelector('[onerror]'), null);
  }
  await assert.rejects(new MarkedParser(f.app, f.callback).parse('> [#1008] 旧组件', f.note), /未知小部件 ID：1008/);
});

test('expert YAML validates real YAML, schema and local IDs, merges default frontmatter keys', () => {
  const expert = core.expertSettingsFromString('```yaml\nrender:\n  h2: obridge-heading\n  code: obridge-code\n  callout:\n    note: obridge-note\nfrontmatter:\n  theme: article_theme\n```');
  assert.equal(expert.render.h2, 'obridge-heading');
  assert.equal(expert.frontmatter.theme, 'article_theme');
  assert.equal(expert.frontmatter.title, '标题');
  for (const source of ['render: [', '- invalid', '', 'render:\n  h2: 1038', 'render:\n  nope: obridge-note', 'frontmatter:\n  theme: false', 'frontmatter:\n  nope: x', 'frontmatter:\n  theme: a\n  theme: b', 'render:\n  callout: [note]']) {
    assert.throws(() => core.expertSettingsFromString(source), /设置|映射|字段|部件|属性/);
  }
});

test('expert renderer maps headings/code/Callouts, preserves code and falls back for unmapped content', async () => {
  const f = fixture({'note.md': ''});
  const expert = core.expertSettingsFromString('render:\n  h2: obridge-heading\n  code: obridge-code\n  callout:\n    note: obridge-note');
  const html = await new MarkedParser(f.app, f.callback, expert).parse('# 普通\n\n## **章节**\n\n```js\nconst x = 1;\n```\n\n> [!note] 提示\n> 内容\n\n> [!warning] 原生\n> 警告', f.note);
  for (const id of ['obridge-heading', 'obridge-code', 'obridge-note']) assert.match(html, new RegExp('data-obridge-widget="'+id+'"'));
  assert.match(html, /<h1>普通<\/h1>/); assert.match(html, /<h2><strong>章节<\/strong><\/h2>/);
  assert.match(html, /hljs-keyword/); assert.match(html, /note-callout-warning/);
});

test('expert note reload reports errors, resets old rules and recovers after fixing or clearing configuration', async () => {
  const sources = { 'note.md': '## 内容', '专家.md': 'render:\n  h2: obridge-heading' };
  const f = fixture(sources);
  AssetsManager.setup(f.app, {id: 'obridge'});
  const assets = AssetsManager.getInstance();
  const settings = NMPSettings.getInstance(); settings.expertSettingsNote = '专家.md';
  assert.equal((await assets.loadExpertSettings()).render.h2, 'obridge-heading');
  sources['专家.md'] = 'render:\n  h2: 9999';
  await assert.rejects(assets.loadExpertSettings(), /9999/);
  assert.equal(assets.expertSettings.render, undefined);
  sources['专家.md'] = 'render:\n  h2: obridge-divider';
  assert.equal((await assets.loadExpertSettings()).render.h2, 'obridge-divider');
  settings.expertSettingsNote = '不存在.md'; await assert.rejects(assets.loadExpertSettings(), /找不到/);
  settings.expertSettingsNote = ''; assert.equal((await assets.loadExpertSettings()).render, undefined);
});

test('render snapshot applies expert mappings and named frontmatter styles without mutating global settings', async () => {
  const f = fixture({ 'note.md': '---\narticle_theme: obridge-test\narticle_css: style.md\n---\n## 章节\n\n公式 $x^2$\n\n> [#obridge-note] 提示\n> 内容',
    '专家.md': 'render:\n  h2: obridge-heading\nfrontmatter:\n  theme: article_theme\n  css: article_css', 'style.md': '.note-to-mp h2 { color: #123456; }' });
  AssetsManager.setup(f.app, {id:'obridge'}); const assets = AssetsManager.getInstance();
  assets.themes = [{className:'obridge-test',name:'测试',css:'.note-to-mp { color: #234567; }'}];
  assets.highlights = [{name:'默认',css:''}];
  const settings = NMPSettings.getInstance(); settings.expertSettingsNote = '专家.md'; settings.customCSSNote = '';
  const old = settings.defaultStyle;
  const render = new LocalRender(f.app, f.note); const host = document.createElement('div'); await render.render(host);
  assert.equal(host.querySelectorAll('img[data-obridge-formula]').length, 1);
  assert.ok(host.querySelector('[data-obridge-widget="obridge-heading"]'));
  const output = await render.output(host); const fragment = await render.fragment(host);
  assert.match(output, /rgb\(18, 52, 86\)/);
  const formula = new DOMParser().parseFromString(output, 'text/html').querySelector('img[data-obridge-formula]');
  assert.equal(formula.style.margin, '0px'); assert.equal(formula.style.display, 'inline-block');
  assert.match(output, /data:image\/svg\+xml/); assert.match(fragment, /data:image\/svg\+xml/);
  assert.equal(settings.defaultStyle, old);
  render.dispose(); settings.expertSettingsNote = '';
});

test('local widget gallery previews all components, filters and inserts into the captured editor offline', async () => {
  const f = fixture({'note.md':''}); let inserted = '';
  const editor = {replaceSelection: value => { inserted = value; }};
  f.app.workspace.getActiveViewOfType = () => ({editor, getMode: () => 'source'}); f.app.workspace.getActiveFile = () => f.note;
  const modal = new core.WidgetsModal(f.app); modal.open(); await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(modal.contentEl.querySelector('iframe,select,input,textarea'), null);
  assert.equal(modal.contentEl.querySelectorAll('[data-obridge-widget]').length, 7);
  const tab = Array.from(modal.contentEl.querySelectorAll('[role="tab"]')).find(t=>t.textContent==='卡片');tab.click();
  assert.equal(modal.contentEl.querySelectorAll('[data-widget-id]:not([hidden])').length,3);
  assert.equal(tab.getAttribute('aria-selected'),'true');
  const use=modal.contentEl.querySelector('[data-widget-id="obridge-warning"] [data-action="insert"]');
  assert.equal(use.disabled,false);use.click(); assert.match(inserted, /^> \[#obridge-warning\]/);
  assert.equal(document.contains(modal.containerEl), false);
  const html = await new MarkedParser(f.app, f.callback).parse(inserted, f.note); assert.match(html, /obridge-warning/);
});

test('native platforms keep formula images and explicit widget text without applying expert theme mappings', async () => {
  const f = fixture({'note.md':'## 标题\n\n$x^2$\n\n> [#obridge-note] 提示\n> 内容','专家.md':'render:\n  h2: obridge-heading'});
  const settings = NMPSettings.getInstance(); settings.expertSettingsNote = '专家.md';
  AssetsManager.setup(f.app,{id:'obridge'});
  const render = new LocalRender(f.app,f.note,{platform:'zhihu'}); const host=document.createElement('div');await render.render(host);
  assert.equal(host.querySelector('[data-obridge-widget="obridge-heading"]'),null);
  const html = await render.output(host); assert.match(html,/data:image\/svg\+xml/); assert.match(html,/提示/); assert.doesNotMatch(html,/style=/);
  render.dispose(); settings.expertSettingsNote='';
});

test('OBR-3 original acceptance fixtures render real formulas, embeds and every catalog item; deliberate failures stay classified', async () => {
  const {readdir} = await import('node:fs/promises');
  const sources = {};
  async function collect(directory = '') {
    for (const item of await readdir('tests/fixtures/obr3/' + directory, {withFileTypes:true})) {
      const relative = directory + item.name;
      if (item.isDirectory()) await collect(relative + '/');
      else sources[relative] = await readFile('tests/fixtures/obr3/' + relative,'utf8');
    }
  }
  await collect();
  const f = fixture(sources);
  for (const path of ['01-公式与SVG.md','02-本地小部件.md','03-专家映射.md']) {
    const expert = core.expertSettingsFromString(sources['专家设置-有效.md']);
    const html = await new MarkedParser(f.app,f.callback,expert).parse(sources[path],f.files.get(path));
    assert.doesNotMatch(html,/找不到文件|<iframe|<script/);
    if (path.startsWith('01')) {
      const root = new DOMParser().parseFromString(html,'text/html');
      assert.equal(root.querySelectorAll('img[data-obridge-formula]').length,9);
      assert.match(html,/EMBED-BEGIN/); assert.match(html,/EMBED-END/);
    }
    if (path.startsWith('02')) {
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      assert.equal(parsed.querySelectorAll('[data-obridge-widget]').length, 7);
      for (const widget of core.localWidgets) assert.ok(parsed.querySelector('[data-obridge-widget="'+widget.id+'"]'));
    }
  }
  NMPSettings.getInstance().math='asciimath';
  assert.match(await new MarkedParser(f.app,f.callback).parse(sources['04-AsciiMath模式.md'],f.files.get('04-AsciiMath模式.md')),/data:image\/svg\+xml/);
  NMPSettings.getInstance().math='latex';
  for (const [path,error] of [['错误-公式.md',/公式错误/],['错误-旧组件.md',/未知小部件/],['错误-外部SVG.md',/SVG/]]) {
    await assert.rejects(new MarkedParser(f.app,f.callback).parse(sources[path],f.files.get(path)),error);
  }
  for (const path of Object.keys(sources).filter(path=>path.startsWith('专家设置-错误'))) assert.throws(()=>core.expertSettingsFromString(sources[path]));
});

test('static SVG local gradients survive validation; external styles, escaped URLs and entities fail', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 20"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect width="100" height="20" fill="url(&quot;#g&quot;)"/></svg>';
  assert.match(core.localSVG(svg,true),/data:image\/svg\+xml/);
  for (const bad of ['<!DOCTYPE svg [<!ENTITY x "bad">]><svg/>','<?xml-stylesheet href="https://example.com/s.css"?><svg/>','<svg><rect style="fill:u\\72l(https://example.com/a)"/></svg>']) assert.throws(()=>core.localSVG(bad,true),/SVG/);
});

test('widget gallery supports copy and persistent favorites without an editor, including save failure rollback', async () => {
  const f = fixture({'note.md':''}); f.app.workspace.getActiveFile=()=>f.note;f.app.workspace.getActiveViewOfType=()=>null;
  const settings=NMPSettings.getInstance();const previous=[...settings.favoriteWidgets];settings.favoriteWidgets=[];
  let saved=0,copied='';const oldClipboard=Object.getOwnPropertyDescriptor(window.navigator,'clipboard');
  Object.defineProperty(window.navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copied=text}}});
  const modal=new core.WidgetsModal(f.app,{saveSettings:async()=>{saved++}});modal.open();await new Promise(resolve=>setTimeout(resolve,20));
  try {
    const card=modal.contentEl.querySelector('[data-widget-id="obridge-code"]');
    assert.equal(card.querySelector('[data-action="insert"]').disabled,true);
    assert.match(modal.contentEl.querySelector('[role="status"]').textContent,/编辑模式/);
    card.querySelector('[data-action="copy"]').click();await new Promise(resolve=>setTimeout(resolve,5));assert.match(copied,/\[#obridge-code\]/);
    card.querySelector('[data-action="favorite"]').click();await new Promise(resolve=>setTimeout(resolve,5));assert.equal(saved,1);
    assert.deepEqual(settings.favoriteWidgets,['obridge-code']);assert.deepEqual(NMPSettings.allSettings().favoriteWidgets,['obridge-code']);
    const favorites=Array.from(modal.contentEl.querySelectorAll('[role="tab"]')).find(t=>t.textContent==='收藏');favorites.click();
    assert.equal(modal.contentEl.querySelectorAll('[data-widget-id]:not([hidden])').length,1);
    card.querySelector('[data-action="favorite"]').click();await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(card.hidden,true);assert.equal(modal.contentEl.querySelector('.obridge-widget-empty').hidden,false);assert.equal(document.activeElement,favorites);
    modal.close();
    const failing=new core.WidgetsModal(f.app,{saveSettings:async()=>{throw Error('disk failure')}});failing.open();await new Promise(resolve=>setTimeout(resolve,20));
    failing.contentEl.querySelector('[data-action="favorite"]').click();await new Promise(resolve=>setTimeout(resolve,5));assert.deepEqual(settings.favoriteWidgets,[]);assert.match(failing.contentEl.querySelector('[role="status"]').textContent,/保存失败/);failing.close();
  } finally {modal.close();settings.favoriteWidgets=previous;if(oldClipboard)Object.defineProperty(window.navigator,'clipboard',oldClipboard);else delete window.navigator.clipboard;}
});

test('text exports retain formula source and code mappings also apply to Markdown parsing', async () => {
  const f=fixture({'note.md':'公式 $x^2$。\n\n$$\\frac{1}{2}$$'});
  const text=await new RedBookParser(f.app,f.callback).parse(await f.app.vault.cachedRead(f.note));
  assert.match(text,/x\^2/);assert.match(text,/\\frac\{1\}\{2\}/);assert.doesNotMatch(text,/data:image|<svg/);
  const expert=core.expertSettingsFromString('render:\n  code: obridge-code');
  f.callback.isWechat=()=>false;
  assert.match(await new MarkedParser(f.app,f.callback,expert).parse('```js\nconst x=1;\n```',f.note),/data-obridge-widget="obridge-code"/);
});

test('loading explicit empty expert and custom style paths clears prior in-memory rules', () => {
  const settings=NMPSettings.getInstance();
  NMPSettings.loadSettings({expertSettingsNote:'invalid-expert.md',customCSSNote:'previous-style.md'});
  assert.equal(settings.expertSettingsNote,'invalid-expert.md');
  NMPSettings.loadSettings({expertSettingsNote:'',customCSSNote:''});
  assert.equal(settings.expertSettingsNote,'');assert.equal(settings.customCSSNote,'');
});

test('adjacent empty widgets stay separate and quoted widget markers inside fenced code remain literals', async () => {
  const f=fixture({'note.md':''});
  const source='> [#obridge-divider] 分隔\n> \n\n> [#obridge-code] 代码\n> ```text\n> [#obridge-note] literal\n> ```\n\n> [#obridge-note] 尾部\n> 正文';
  const html=await new MarkedParser(f.app,f.callback).parse(source,f.note);
  const root=new DOMParser().parseFromString(html,'text/html');
  assert.equal(root.querySelectorAll('[data-obridge-widget]').length,3);
  assert.equal(root.querySelector('[data-obridge-widget="obridge-divider"]').textContent,'分隔');
  assert.match(root.querySelector('[data-obridge-widget="obridge-code"] pre').textContent,/\[#obridge-note\] literal/);
  assert.equal(root.querySelectorAll('[data-obridge-widget="obridge-note"]').length,1);
});

test('widget insertion is disabled in reading mode even when Obsidian exposes a hidden editor', async () => {
  const f=fixture({'note.md':''});let inserted=false;
  f.app.workspace.getActiveViewOfType=()=>({getMode:()=> 'preview',editor:{replaceSelection(){inserted=true}}});
  f.app.workspace.getActiveFile=()=>f.note;
  const modal=new core.WidgetsModal(f.app);modal.open();await new Promise(resolve=>setTimeout(resolve,15));
  const button=modal.contentEl.querySelector('[data-action="insert"]');assert.equal(button.disabled,true);
  assert.match(modal.contentEl.querySelector('[role="status"]').textContent,/编辑模式/);
  button.click();assert.equal(inserted,false);modal.close();
});

test('WeChat source rows retain indentation, blank lines and balanced multiline highlight spans', async () => {
  const settings = NMPSettings.getInstance();
  const saved = settings.lineNumber;
  settings.lineNumber = true;
  try {
    const source = 'ideas = [\n    "一个个人内容管理工具",\n    "一个桌面 AI 助手",\n]\n\nfor idea in ideas:\n    print(f"今天想研究：{idea}")';
    const multiline = 'message = """first\n\n    中文 third\nlast"""\nprint(message)';
    const f = fixture({ 'note.md': '' });
    for (const code of [source, multiline]) {
      const root = document.createElement('div');
      root.innerHTML = await new MarkedParser(f.app, f.callback).parse('```python\n' + code + '\n```', f.note);
      const rows = Array.from(root.querySelectorAll('.code-section > pre > code'));
      assert.deepEqual(rows.map(row => row.textContent), code.split('\n'));
      assert.deepEqual(Array.from(root.querySelectorAll('.code-section > ul > li'), node => node.textContent), code.split('\n').map((_, i) => String(i + 1)));
      assert.equal(root.querySelectorAll('code code').length, 0);
      assert.ok(rows.filter(row => !row.textContent).every(row => row.querySelector('br')));
      if (code === multiline) assert.ok(rows[2].querySelector('.hljs-string'), 'multiline token color continues after blank line');
    }
    settings.lineNumber = false;
    const html = await new MarkedParser(f.app, f.callback).parse('```python\n' + source + '\n```', f.note);
    assert.doesNotMatch(html, /<ul>/);
  } finally { settings.lineNumber = saved; }
});

test('WeChat copied code resets list spacing and inline-code metrics even under conflicting article CSS', async () => {
  const inlineCSS = core.InlineCSS;
  // Use actual CSS and inliner: these are the declarations sent to the platform.
  const f = fixture({ 'note.md': '' });
  const html = await new MarkedParser(f.app, f.callback).parse('```python\na = 1\n\n    print(a)\n```', f.note);
  const conflict = '.note-to-mp li { margin: 1em 0; padding: 3px; line-height: 2.5; font-size: 18px; } .note-to-mp code { display:flex; padding:2px 4px; font-size:90%; white-space:normal; }';
  const root = document.createElement('div');
  root.innerHTML = applyCSS('<section class="note-to-mp">' + html + '</section>', inlineCSS + conflict);
  for (const selector of ['.code-section > ul > li', '.code-section > pre > code']) {
    const node = root.querySelector(selector);
    assert.equal(node.style.margin, '0px');
    assert.equal(node.style.padding, '0px');
    assert.equal(node.style.fontSize, 'inherit');
    assert.equal(node.style.lineHeight, 'inherit');
    assert.equal(node.style.display, 'block');
  }
  assert.equal(root.querySelector('pre > code').style.whiteSpace, 'pre');
});

test('upload transform runs on embedded immutable copy before platform cleanup', async () => {
  const f = fixture({ 'article.md': '# 图片\n\n![[local.png]]', 'local.png': 'image' });
  const container = document.createElement('div');
  const render = new LocalRender(f.app, f.note, { platform: 'sspai' });
  await render.render(container);
  const original = container.innerHTML;
  let calls = 0;
  const html = await render.output(container, 'clipboard', async embedded => {
    calls++; assert.match(embedded, /data:image\/png;base64/);
    return embedded.replace(/data:image\/png;base64,[^"]+/, 'https://images.example/test.png');
  });
  assert.equal(calls, 1); assert.match(html, /https:\/\/images.example\/test.png/);
  assert.doesNotMatch(html, /class=|style=|<section/);
  assert.equal(container.innerHTML, original);
  await assert.rejects(render.output(container, 'clipboard', async () => { throw Error('上传失败'); }), /上传失败/);
  assert.equal(container.innerHTML, original);
  assert.match(await render.output(container, 'document'), /data:image\/png;base64/);
  render.dispose();
});

test('widget IDs use only obridge prefix in catalog, insertion, expert mapping and favorites', async () => {
  assert.ok(core.localWidgets.every(widget => widget.id.startsWith('obridge-')));
  assert.match(core.widgetMarkdown('obridge-heading'), /^> \[#obridge-heading\]/);
  assert.throws(() => core.widgetMarkdown('local-heading'), /未知小部件/);
  assert.throws(() => core.expertSettingsFromString('render:\n  h2: local-heading'), /未知小部件/);
  assert.equal(core.expertSettingsFromString('render:\n  h2: obridge-heading').render.h2, 'obridge-heading');
  const f=fixture({'note.md':'> [#local-note] 旧标记\n> 内容'});
  await assert.rejects(new MarkedParser(f.app,f.callback).parse(await f.app.vault.cachedRead(f.note),f.note),/未知小部件/);
  const saved=[...NMPSettings.getInstance().favoriteWidgets];
  NMPSettings.loadSettings({favoriteWidgets:['local-heading','obridge-heading','obridge-heading']});
  assert.deepEqual(NMPSettings.getInstance().favoriteWidgets,['obridge-heading']);
  NMPSettings.getInstance().favoriteWidgets=saved;
});

const customSample = (overrides = {}) => ({ id: 'obridge-my-note', name: '我的提示', title: '小提示', body: '**原创正文**', css: '.widget { padding: 16px; border: 1px solid #ccc; } .widget-title { color: #663399; } .widget-content strong { color: #008800; }', ...overrides });

test('custom definitions validate reserved IDs, duplicate IDs, fields, CSS syntax and unsupported rules', () => {
  assert.equal(core.validateCustomWidgets([customSample()])[0].id, 'obridge-my-note');
  for (const input of [[customSample({id:'obridge-note'})],[customSample({id:'local-note'})],[customSample(),customSample()],[customSample({name:''})],[customSample({title:'a\nb'})],[{...customSample(),template:'<script/>'}]]) assert.throws(()=>core.validateCustomWidgets(input));
  for (const css of ['.widget { color:','@import "https://example.com/a.css";', '.widget { position: fixed }', '.widget { color: red; & p { color:blue } }', '.widget { background:url(https://example.com/a.png) }', '.widget { background:image-set("https://example.com/a.png" 1x) }', 'body::before{content:"x"}']) assert.throws(()=>core.validateWidgetCSS(css),css);
});

test('custom JSON imports are atomic and require an explicit policy for conflicts', () => {
  const existing=[customSample()]; const incoming=core.exportCustomWidgets([customSample({name:'新名称'}),customSample({id:'obridge-second'})]);
  assert.throws(()=>core.importCustomWidgets(incoming,existing),/冲突/);
  assert.equal(existing[0].name,'我的提示');
  assert.equal(core.importCustomWidgets(incoming,existing,'skip')[0].name,'我的提示');
  assert.equal(core.importCustomWidgets(incoming,existing,'replace')[0].name,'新名称');
  assert.equal(core.importCustomWidgets(incoming,existing,'replace').length,2);
  assert.deepEqual(core.importCustomWidgets(core.exportCustomWidgets(existing),[]),existing);
  for(const source of ['{}','{','{"format":"obridge-widgets","version":2,"widgets":[]}',core.exportCustomWidgets(existing).replace('obridge-my-note','obridge-note')])assert.throws(()=>core.importCustomWidgets(source,existing));
});

test('custom definitions persist across settings reload; invalid records remain visible and are not silently lost', () => {
  const saved=NMPSettings.allSettings();
  try {
    NMPSettings.loadSettings({customWidgets:[customSample()]});
    const exported=NMPSettings.allSettings(); NMPSettings.getInstance().customWidgets=[]; NMPSettings.loadSettings(exported);
    assert.deepEqual(NMPSettings.getInstance().customWidgets,[customSample()]);
    NMPSettings.loadSettings({customWidgets:[{id:'invalid'}]});
    assert.match(NMPSettings.getInstance().customWidgetsError,/字段/); assert.deepEqual(NMPSettings.allSettings().customWidgets,[{id:'invalid'}]);
    NMPSettings.loadSettings({customWidgets:[]}); assert.equal(NMPSettings.getInstance().customWidgetsError,'');
  } finally {NMPSettings.loadSettings(saved);}
});

test('custom widgets parse repeat references and expert mappings with inline isolated styles and escaped titles', async () => {
  const settings=NMPSettings.getInstance(),saved=NMPSettings.allSettings();
  try {
    settings.customWidgets=[customSample()];
    const source='> [#obridge-my-note] 实例标题\n> **本次正文**\n\n> [#obridge-my-note] 第二处\n> 第二段';
    const f=fixture({'note.md':source});
    const html=await new MarkedParser(f.app,f.callback).parse(source,f.note);
    const holder=document.createElement('div'); holder.innerHTML=html;
    assert.equal(holder.querySelectorAll('[data-obridge-widget="obridge-my-note"]').length,2);
    assert.equal(holder.querySelector('.widget-title').style.color,'rgb(102, 51, 153)');
    assert.equal(holder.querySelector('strong').style.color,'rgb(0, 136, 0)');
    assert.equal(holder.querySelector('.widget-title').textContent,'实例标题');
    assert.doesNotMatch(html,/<style/); assert.equal(source,f.app.vault.getFileByPath('note.md')?await f.app.vault.cachedRead(f.note):'');
    const expert=core.expertSettingsFromString('render:\n  h2: obridge-my-note\n  code: obridge-my-note\n  callout:\n    note: obridge-my-note');
    const mapped=await new MarkedParser(f.app,f.callback,expert).parse('## 标题\n\n> [!note] 提示\n> 内容\n\n```js\nconst n=1;\n```',f.note);
    assert.equal((mapped.match(/data-obridge-widget="obridge-my-note"/g)||[]).length,3);
    settings.customWidgets=[customSample({css:'.widget-title { color: #ff0000 }'})];
    assert.match(await new MarkedParser(f.app,f.callback).parse(source,f.note),/rgb\(255, 0, 0\)/);
    settings.customWidgets=[]; await assert.rejects(()=>new MarkedParser(f.app,f.callback).parse(source,f.note),/未知小部件 ID/);
  } finally {NMPSettings.loadSettings(saved);}
});

test('custom rendering cannot install styles globally or change sibling widgets and native platforms strip custom CSS', () => {
  const outside=document.createElement('p'); outside.textContent='外部'; document.body.append(outside);
  try {
    const custom=core.renderCustomWidget(customSample({css:'p {color:red} .widget-title{color:purple}'}),'<img onerror=bad>', '<style>body{display:none}</style><p>正文</p>');
    const holder=document.createElement('div'); holder.innerHTML=custom+core.renderCustomWidget(customSample({id:'obridge-another',css:''}),'另一个','<p>不变</p>');
    assert.equal(outside.style.color,'');assert.equal(holder.querySelectorAll('.widget-content p')[1].style.color,'');
    assert.equal(holder.querySelector('.widget-title img'),null);assert.equal(holder.querySelector('style'),null);
    core.cleanPlatformContent(holder);
    assert.equal(holder.querySelector('[style]'),null);
    assert.match(holder.textContent,/正文/);
  } finally {outside.remove();}
});

test('custom gallery supports category, copy, favorites and insertion using the same IDs', async () => {
  const settings=NMPSettings.getInstance(),saved=NMPSettings.allSettings();const f=fixture({'note.md':''});let inserted='',copied='';
  f.app.workspace.getActiveFile=()=>f.note;f.app.workspace.getActiveViewOfType=()=>({getMode:()=> 'source',editor:{replaceSelection(text){inserted=text}}});
  const previous=Object.getOwnPropertyDescriptor(window.navigator,'clipboard');Object.defineProperty(window.navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copied=text}}});
  settings.customWidgets=[customSample()]; settings.favoriteWidgets=[];
  const modal=new core.WidgetsModal(f.app,{saveSettings:async()=>{}});modal.open();await new Promise(r=>setTimeout(r,30));
  try {
    assert.equal(modal.contentEl.querySelectorAll('[data-widget-id]').length,8);
    Array.from(modal.contentEl.querySelectorAll('[role=tab]')).find(e=>e.textContent==='自定义').click();
    assert.equal(modal.contentEl.querySelectorAll('[data-widget-id]:not([hidden])').length,1);
    const card=modal.contentEl.querySelector('[data-widget-id="obridge-my-note"]');
    card.querySelector('[data-action=copy]').click();await new Promise(r=>setTimeout(r,5));assert.match(copied,/\[#obridge-my-note\] 小提示/);
    card.querySelector('[data-action=favorite]').click();await new Promise(r=>setTimeout(r,5));assert.deepEqual(settings.favoriteWidgets,['obridge-my-note']);
    card.querySelector('[data-action=insert]').click();assert.equal(inserted,copied);
  } finally {modal.close();NMPSettings.loadSettings(saved);if(previous)Object.defineProperty(window.navigator,'clipboard',previous);else delete window.navigator.clipboard;}
});

test('custom manager saves, rolls back storage failure, protects unsaved drafts and confirms deletion', async () => {
  const settings=NMPSettings.getInstance(),saved=NMPSettings.allSettings();settings.customWidgets=[];settings.favoriteWidgets=[];
  const root=document.createElement('div');document.body.append(root);const f=fixture({'note.md':''});f.app.workspace.getActiveFile=()=>f.note;
  let fail=false,calls=0;const manager=new core.CustomWidgetManager(f.app,root,{saveSettings:async()=>{calls++;if(fail)throw Error('disk')}});
  const button=label=>Array.from(root.querySelectorAll('button')).find(e=>e.textContent===label);
  const input=label=>root.querySelector('[aria-label="'+label+'"]');const pause=()=>new Promise(r=>setTimeout(r,10));
  try {
    assert.doesNotMatch(root.textContent,/undefined/);
    button('新增小部件').click();
    input('组件 ID').value='obridge-my-note';button('保存').click();await pause();assert.equal(settings.customWidgets.length,1);assert.equal(calls,1);
    input('目录名称').value='未保存';input('目录名称').dispatchEvent(new window.Event('input'));button('返回组件库').click();assert.equal(root.querySelector('.obridge-custom-confirm').hidden,false);
    button('取消').click();assert.equal(input('目录名称').value,'未保存');
    fail=true;button('保存').click();await pause();assert.equal(settings.customWidgets[0].name,'我的提示');assert.match(root.querySelector('[role=status]').textContent,/保存失败/);
    fail=false;Array.from(root.querySelectorAll('.obridge-custom-view-tabs button')).find(e=>e.textContent==='样式与预览').click();button('保存').click();await pause();assert.equal(settings.customWidgets[0].name,'未保存');
    assert.equal(Array.from(root.querySelectorAll('.obridge-custom-view-tabs button')).find(e=>e.textContent==='样式与预览').getAttribute('aria-selected'),'true');
    settings.favoriteWidgets=['obridge-my-note'];button('删除').click();assert.match(root.querySelector('.obridge-custom-confirm').textContent,/已有笔记/);
    button('确认继续').click();await pause();assert.equal(settings.customWidgets.length,0);assert.deepEqual(settings.favoriteWidgets,[]);
  } finally {manager.dispose();root.remove();NMPSettings.loadSettings(saved);}
});

test('LocalRender reuses custom inline content for clipboard, HTML and document fragments while native outputs keep platform rules', async () => {
  const saved=NMPSettings.allSettings(),settings=NMPSettings.getInstance();
  const f=fixture({'note.md':'> [#obridge-my-note] 测试\n> **正文**'});
  AssetsManager.setup(f.app,{id:'obridge'});const assets=AssetsManager.getInstance();const oldThemes=assets.themes,oldHighlights=assets.highlights;
  assets.themes=[{className:'test',name:'测试',css:''}];assets.highlights=[{name:'默认',css:''}];
  settings.customWidgets=[customSample()];settings.customCSSNote='';settings.expertSettingsNote='';settings.baseCSS='';
  try {
    for(const platform of ['wechat','redbook','zhihu','sspai']) {
      const render=new LocalRender(f.app,f.note,{platform});const host=document.createElement('div');await render.render(host);
      try {
        const clipboard=await render.output(host);const fragment=await render.fragment(host);const output=await render.output(host,'document');
        for(const value of [clipboard,fragment,output])assert.match(value,/正文/);
        if(platform==='wechat'||platform==='redbook')for(const value of [clipboard,fragment,output])assert.match(value,/rgb\(102, 51, 153\)/);
        else {assert.doesNotMatch(clipboard,/style=|class=/);assert.doesNotMatch(output,/style=|class="widget/);}
      } finally {render.dispose();}
    }
  } finally {NMPSettings.loadSettings(saved);assets.themes=oldThemes;assets.highlights=oldHighlights;}
});

test('custom manager library and content/style/preview steps preserve drafts and cross-window input types', () => {
  const foreign=new JSDOM('<!doctype html><html><body><div id="manager"></div></body></html>',{pretendToBeVisual:true});
  const root=foreign.window.document.querySelector('#manager');const f=fixture({'note.md':''});f.app.workspace.getActiveFile=()=>f.note;
  let saves=0;const manager=new core.CustomWidgetManager(f.app,root,{saveSettings:async()=>{saves++}});
  try {
    assert.equal(root.querySelector('.obridge-custom-layout').hidden,true);
    Array.from(root.querySelectorAll('button')).find(button=>button.textContent==='新增小部件').click();
    assert.equal(root.querySelector('.obridge-custom-layout').hidden,false);
    const inputs=root.querySelectorAll('input[aria-label="组件 ID"],input[aria-label="目录名称"],input[aria-label="默认标题"]');
    assert.equal(inputs.length,3);for(const input of inputs){assert.equal(input instanceof HTMLInputElement,false);assert.equal(input.getAttribute('type'),'text');}
    const edit=root.querySelector('.obridge-custom-editor'),preview=root.querySelector('.obridge-custom-preview-panel');
    const tabs=Array.from(root.querySelectorAll('.obridge-custom-view-tabs [role=tab]'));assert.deepEqual(tabs.map(tab=>tab.textContent),['内容','样式与预览']);
    assert.equal(edit.hidden,false);assert.equal(preview.hidden,true);inputs[1].value='未保存的编辑';
    tabs[1].click();assert.equal(root.querySelector('[data-field="css"]').hidden,false);assert.equal(root.querySelector('[data-field="body"]').hidden,true);
    assert.equal(edit.hidden,false);assert.equal(preview.hidden,false);assert.equal(inputs[1].value,'未保存的编辑');
    tabs[1].dispatchEvent(new foreign.window.KeyboardEvent('keydown',{key:'Home',bubbles:true}));
    assert.equal(edit.hidden,false);assert.equal(preview.hidden,true);assert.equal(foreign.window.document.activeElement,tabs[0]);assert.equal(saves,0);
    assert.equal(root.querySelector('.obridge-custom-transfer-panel').open,false);
  } finally {manager.dispose();foreign.window.close();}
});

test('preview step refreshes immediately and library back navigation confirms discard once with focus recovery', async () => {
  const saved=NMPSettings.allSettings();NMPSettings.getInstance().customWidgets=[];
  const root=document.createElement('div');document.body.append(root);const f=fixture({'note.md':''});f.app.workspace.getActiveFile=()=>f.note;
  const manager=new core.CustomWidgetManager(f.app,root,{saveSettings:async()=>{}});
  const button=name=>Array.from(root.querySelectorAll('button')).find(e=>e.textContent===name);
  try {
    button('新增小部件').click();
    const title=root.querySelector('[aria-label="默认标题"]');title.value='立即更新的标题';title.dispatchEvent(new window.Event('input'));
    button('样式与预览').click();await new Promise(r=>setTimeout(r,10));
    assert.equal(root.querySelector('.obridge-custom-preview .widget-title').textContent,'立即更新的标题');
    const back=button('返回组件库');back.focus();back.click();assert.equal(root.querySelector('.obridge-custom-confirm').hidden,false);
    button('取消').click();assert.equal(document.activeElement,back);
    back.click();button('确认继续').click();await new Promise(r=>setTimeout(r,5));
    assert.equal(root.querySelector('.obridge-custom-layout').hidden,true);
    assert.equal(document.activeElement,button('新增小部件'));
    button('新增小部件').click();assert.equal(root.querySelector('.obridge-custom-confirm').hidden,true);
    assert.equal(root.querySelector('[aria-label="默认标题"]').value,'小提示');
  } finally {manager.dispose();root.remove();NMPSettings.loadSettings(saved);}
});

test('import disclosure controls a separate library region and preserves its visibility across editor navigation', () => {
  const root=document.createElement('div');document.body.append(root);const f=fixture({'note.md':''});f.app.workspace.getActiveFile=()=>f.note;
  const manager=new core.CustomWidgetManager(f.app,root,{saveSettings:async()=>{}});
  const toggle=root.querySelector('.obridge-custom-transfer-panel'),summary=toggle.querySelector('summary'),controls=root.querySelector('.obridge-custom-transfer');
  const button=name=>Array.from(root.querySelectorAll('button')).find(e=>e.textContent===name);
  try {
    assert.equal(toggle.contains(controls),false);assert.equal(root.querySelector('.obridge-custom-main-toolbar').contains(controls),false);
    assert.equal(summary.getAttribute('aria-controls'),controls.id);assert.equal(controls.hidden,true);
    toggle.open=true;toggle.dispatchEvent(new window.Event('toggle'));assert.equal(controls.hidden,false);assert.equal(summary.getAttribute('aria-expanded'),'true');
    button('新增小部件').click();assert.equal(controls.hidden,true);
    button('返回组件库').click();assert.equal(controls.hidden,false);assert.equal(summary.getAttribute('aria-expanded'),'true');
    toggle.open=false;toggle.dispatchEvent(new window.Event('toggle'));assert.equal(controls.hidden,true);assert.equal(summary.getAttribute('aria-expanded'),'false');
  } finally {manager.dispose();root.remove();}
});


test('synced settings exclude PicGo paths and cannot replace current device paths', () => {
 const settings = NMPSettings.getInstance(), savedPaths = settings.picgo, savedUpload = settings.uploadCopy;
 try {
  const local = {executable:'/local/picgo',node:'/local/node',config:'/local/config.json'};
  settings.picgo = local;
  NMPSettings.loadSettings({picgo:{executable:'foreign',node:'foreign',config:'foreign'},uploadCopy:true});
  assert.equal(settings.picgo,local);
  assert.equal(settings.uploadCopy,true);
  assert.equal(Object.hasOwn(NMPSettings.allSettings(),'picgo'),false);
  NMPSettings.loadSettings({uploadCopy:false}); assert.equal(settings.uploadCopy,false);
  assert.equal(settings.picgo,local);
 } finally {settings.picgo=savedPaths;settings.uploadCopy=savedUpload;}
});


test('plugin reload keeps device paths across synced data changes and drops legacy paths only on shared save', async () => {
 const f = fixture(),settings=NMPSettings.getInstance(),savedPaths=settings.picgo,savedUpload=settings.uploadCopy;
 const scope='/test/device-picgo-vault'; const key='obridge-picgo-paths-v1:'+encodeURIComponent(scope);
 const previous=localStorage.getItem(key);localStorage.removeItem(key);
 f.app.vault.adapter.getBasePath=()=>scope;
 const plugin=new OBridgePlugin(f.app,{id:'obridge',version:'test'});
 try {
  plugin.data={picgo:{executable:process.execPath,node:process.execPath,config:process.execPath},uploadCopy:true};
  await plugin.loadSettings();assert.equal(settings.picgo.node,process.execPath);
  assert.ok(localStorage.getItem(key));assert.ok(plugin.data.picgo,'load does not rewrite the synced file');
  plugin.data={picgo:{executable:'other-device',node:'other-device',config:'other-device'},uploadCopy:false};
  await plugin.loadSettings();assert.equal(settings.picgo.node,process.execPath);assert.equal(settings.uploadCopy,false);
  await plugin.saveSettings();assert.equal(Object.hasOwn(plugin.data,'picgo'),false);
  assert.equal(settings.picgo.node,process.execPath);
 } finally {
  if(previous===null)localStorage.removeItem(key);else localStorage.setItem(key,previous);
  settings.picgo=savedPaths;settings.uploadCopy=savedUpload;
 }
});


test('wechat-only blocks filter native preview and raw copy without parsing hidden images', async () => {
  const { filterWechatOnlyContent } = core;
  const block = '<!-- obridge:wechat-only -->\n![[missing-banner.png]]\n<!-- /obridge:wechat-only -->\n';
  const source = block + '# Body\n\nVisible content\n\n![[body.png]]\n\n' + block;
  for (const platform of ['zhihu', 'sspai']) {
    const filtered = filterWechatOnlyContent(source, platform);
    assert.ok(!filtered.includes('missing-banner'));
    assert.ok(filtered.includes('![[body.png]]'));
    const f = fixture({ 'main.md': source, 'body.png': 'image' });
    const html = await new MarkedParser(f.app, f.callback, undefined, platform).parse(source, f.note);
    assert.ok(html.includes('Visible content'));
    assert.ok(!html.includes('missing-banner'));
    assert.equal(f.images.length, 1);
    const nested = fixture({ 'main.md': '![[child]]', 'child.md': block + 'Nested body' });
    const embedded = await new MarkedParser(nested.app, nested.callback, undefined, platform).parse('![[child]]', nested.note);
    assert.ok(embedded.includes('Nested body'));
    assert.ok(!embedded.includes('missing-banner'));
  }
  for (const platform of [undefined, 'wechat', 'redbook']) assert.equal(filterWechatOnlyContent(source, platform), source);
  const example = '```md\n' + block + '```\n';
  assert.equal(filterWechatOnlyContent(example, 'zhihu'), example);
  assert.throws(() => filterWechatOnlyContent('<!-- obridge:wechat-only -->\nmissing end', 'sspai'), /结束标记/);
});


test('native preview and rich HTML both omit marked content while preserving body images', async () => {
  const source = '<!-- obridge:wechat-only -->\n![[missing-header.png]]\n<!-- /obridge:wechat-only -->\n\nBody text\n\n![[body.png]]\n\n<!-- obridge:wechat-only -->\n![[missing-footer.png]]\n<!-- /obridge:wechat-only -->\n';
  const f = fixture({ 'main.md': source, 'body.png': 'PNG' });
  AssetsManager.setup(f.app, { id: 'obridge', version: '0.1.31' });
  for (const platform of ['zhihu', 'sspai']) {
    const render = new LocalRender(f.app, f.note, { platform });
    const mount = document.createElement('div');
    await render.render(mount);
    assert.equal(mount.querySelectorAll('img').length, 1);
    for (const target of ['clipboard', 'document']) {
      const html = await render.output(mount, target);
      assert.match(html, /Body text/);
      assert.match(html, /data:image\/png;base64,UE5H/);
      assert.doesNotMatch(html, /missing-header|missing-footer|wechat-only/);
    }
    render.dispose();
  }
});


async function cliFixture(sources) {
  const f = fixture(sources);
  const plugin = new OBridgePlugin(f.app, { id: 'obridge' });
  const cleanup = [];
  let handler;
  plugin.register = callback => cleanup.push(callback);
  plugin.registerCliHandler = (name, description, flags, run) => {
    assert.equal(name, 'obridge:copy');
    assert.ok(flags.path.required && flags.platform.required);
    handler = run;
  };
  core.clipboard.writes.length = 0;
  await plugin.onload();
  return {
    ...f, writes: core.clipboard.writes,
    copy: async params => JSON.parse(await handler({ path: f.note.path, ...params })),
    unload() { cleanup.forEach(clean => clean()); plugin.onunload(); },
  };
}

test('CLI copies the requested note in all platform formats without opening or changing the preview', async () => {
  const path = '样例/排版 测试.md';
  const f = await cliFixture({
    [path]: '---\ntitle: private-meta\n---\n# 正文\n\n<!-- obridge:wechat-only -->\n刊头\n<!-- /obridge:wechat-only -->\n\n| Name | Qty |\n| --- | --- |\n| A | 2 |\n\n![[pic.png]]',
    '样例/pic.png': 'PNG', 'other.md': '# Other', 'post.md': xhsSource,
  });
  const settings = NMPSettings.getInstance(), saved = settings.uploadCopy;
  const before = document.body.innerHTML, preview = useRenderStore.getState().note;
  try {
    settings.uploadCopy = true; // CLI still defaults to local, even if manual copies upload.
    f.app.workspace.getActiveFile = () => f.files.get('other.md');
    for (const platform of ['wechat', 'zhihu', 'sspai', 'redbook']) {
      const target = platform === 'redbook' ? 'post.md' : path;
      const result = await f.copy({ platform, path: target });
      assert.equal(result.ok, true, result.error);
      assert.equal(result.path, target);
      assert.equal(result.upload, false);
      assert.equal(result.format, platform === 'redbook' ? 'text' : 'html');
      assert.doesNotMatch(JSON.stringify(result), /private-meta|<table>/);
      const { html, text } = f.writes.at(-1);
      assert.match(text, /正文/);
      assert.doesNotMatch(text, /Other|private-meta|<h1>|\.note-to-mp/);
      if (platform === 'redbook') { assert.equal(html, undefined); continue; }
      assert.match(html, /data:image\/png;base64,UE5H/);
      if (platform === 'wechat') {
        assert.match(html, /style=/);
        assert.match(html, /刊头/);
      } else {
        assert.doesNotMatch(html, /刊头|style=|class=/);
        assert.doesNotMatch(text, /刊头/);
        assert.match(html, /<h2>正文<\/h2>/);
        if (platform === 'sspai') {
          assert.match(html, /<ul>/);
          assert.ok(result.warnings.some(warning => warning.includes('表格')));
        } else assert.match(html, /<table>/);
      }
    }
    assert.equal((await f.copy({ platform: 'sspai', markdown: 'true' })).format, 'markdown');
    assert.equal(f.writes.length, 5);
    assert.match(f.writes[4].text, /# 正文/);
    assert.doesNotMatch(f.writes[4].text, /刊头|private-meta/);
    assert.equal(f.writes[4].html, undefined);
    assert.equal(document.body.innerHTML, before);
    assert.equal(useRenderStore.getState().note, preview);
  } finally { settings.uploadCopy = saved; f.unload(); }
});

test('CLI rejects invalid targets, disabled uploads, render failures and empty output before writing', async () => {
  const f = await cliFixture({ 'article.md': '# Good', 'a.png': 'PNG', 'blank.md': '', 'bad.md': '<!-- obridge:wechat-only -->\nBroken' });
  const before = document.body.innerHTML;
  try {
    for (const params of [
      { platform: 'unknown' }, { path: '' }, { path: 'a.png' }, { path: '../article.md' },
      { path: 'missing.md' }, { path: 'blank.md' }, { path: 'bad.md', platform: 'zhihu' },
      { upload: 'true' }, { markdown: 'true' }, { platform: 'redbook', upload: 'true' },
    ]) {
      const result = await f.copy({ platform: 'wechat', ...params });
      assert.equal(result.ok, false, JSON.stringify(params));
      assert.ok(result.error);
    }
    assert.equal(f.writes.length, 0);
    assert.equal(document.body.innerHTML, before);
    assert.equal((await f.copy({ platform: 'wechat' })).ok, true);
  } finally { f.unload(); }
});

test('CLI rejects simultaneous copies and never writes an unfinished job after unload', async () => {
  const f = await cliFixture({ 'article.md': 'Body' });
  let finish;
  f.app.vault.cachedRead = () => new Promise(resolve => { finish = resolve; });
  const pending = f.copy({ platform: 'zhihu' });
  const second = await f.copy({ platform: 'wechat' });
  f.unload();
  finish('# Late result');
  assert.equal(second.ok, false);
  assert.equal((await pending).ok, false);
  assert.equal(f.writes.length, 0);
  assert.equal(document.querySelector('.obridge-article'), null);
});

test('XHS uses the studio order, skips duplicates and missing images, and keeps cover ambiguity explicit', async () => {
  const f = fixture({ '笔记.md': xhsSource });
  const children = ['a.png', 'cover.png', 'b.png', 'p10.jpg', 'p2.jpg', '01-内页.png', 'alt.psd'].map(name => new TFile(name));
  f.note.parent = { children };
  const post = await core.parseXhsPost(f.app, f.note, xhsSource, ' ');
  assert.equal(post.title, '笔记');
  assert.deepEqual(post.order, ['b.png', 'a.png']);
  const order = ['missing.png', ...post.order, 'a.png', 'cover.png'];
  const gallery = core.xhsGallery(f.note, order);
  assert.equal(gallery.multipleCovers, false);
  assert.deepEqual(gallery.images.map(file => file.name), ['cover.png', 'b.png', 'a.png', 'p2.jpg', 'p10.jpg', '01-内页.png']);
  children.push(new TFile('封面.webp'));
  const ambiguous = core.xhsGallery(f.note, order);
  assert.ok(ambiguous.multipleCovers);
  assert.deepEqual(ambiguous.images, gallery.images.slice(1));
});

test('XHS preview and CLI keep the first paragraph between horizontal rules', async () => {
  for (const tail of ['', '\n\n尾段']) {
    const source = '---\ntype: xhs\nprivate: hidden\n---\n# 正文文案\n\n---\n\n首段\n\n---' + tail;
    const f = await cliFixture({ 'post.md': source });
    try {
      const post = await core.parseXhsPost(f.app, f.note, source);
      assert.equal(post.body, '首段' + tail);
      const result = await f.copy({ platform: 'redbook', part: 'body' });
      assert.ok(result.ok, result.error);
      assert.deepEqual(f.writes.at(-1), { text: '首段' + tail });
    } finally { f.unload(); }
  }
});

test('XHS agent copies only the requested part, rejects mismatched platforms and never copies the blank template', async () => {
  const draft = xhsSource.replace('普通正文\n\n第二段 🎈', '').replace('#标签 #生活', '#标签1 #标签2 #标签3');
  const f = await cliFixture({
    'post.md': xhsSource, 'template.md': draft, 'article.md': '---\ntype: article\n发布平台: [小红书]\n---\n# 正文文案\n\n跨平台稿',
    'blank.md': '---\ntype: xhs\n---\n# 分图脚本\n\n禁止复制',
  });
  try {
    const platform = 'redbook';
    for (const [part, expected] of [
      ['title', '测试笔记'], ['tags', '#标签 #生活'],
      ['body', '普通正文\n\n第二段 🎈\n\n#标签 #生活'], [undefined, '普通正文\n\n第二段 🎈\n\n#标签 #生活'],
    ]) {
      const result = await f.copy({ platform, part });
      assert.ok(result.ok, result.error);
      assert.equal(result.part, part ?? 'body');
      assert.deepEqual(f.writes.at(-1), { text: expected });
    }
    for (const params of [
      { platform: 'wechat' }, { platform: 'zhihu' }, { platform: 'sspai', markdown: 'true' },
      { platform, path: 'article.md' }, { platform: 'wechat', part: 'title', path: 'article.md' },
      { platform, part: 'all' }, { platform, path: 'template.md' }, { platform, path: 'template.md', part: 'tags' },
      { platform, path: 'blank.md' }, { platform, upload: 'true' },
    ]) assert.equal((await f.copy(params)).ok, false, JSON.stringify(params));
    assert.equal(f.writes.length, 4);
    assert.equal((await f.copy({ platform, path: 'blank.md', part: 'title' })).ok, true);
    assert.deepEqual(f.writes.at(-1), { text: 'blank' });
  } finally { f.unload(); }
});

test('XHS preview follows property changes, copies and exports the same ordered files without touching sources', async () => {
  const sources = { '稿件.md': xhsSource, 'a.png': 'A', 'b.png': 'B', 'cover.png': 'Cover' };
  const f = fixture(sources);
  f.note.parent = { children: [...f.files.values()] };
  const preview = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://obridge.test' });
  const win = preview.window;
  let archive, filename;
  const writes = [];
  Object.defineProperty(win.navigator, 'clipboard', { value: { writeText: async text => writes.push(text) } });
  win.URL.createObjectURL = blob => { archive = blob; return 'blob:download'; };
  win.URL.revokeObjectURL = () => {};
  win.HTMLAnchorElement.prototype.click = function () { filename = this.download; };
  usePluginStore.getState().setApp(f.app);
  useRenderStore.getState().setNote(f.note);
  const mount = win.document.createElement('div');
  win.document.body.append(mount);
  const root = createPreview(mount);
  const wait = async predicate => {
    for (let i = 0; i < 100 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(predicate());
  };
  try {
    await wait(() => buttonNamed(mount, '复制标签'));
    assert.equal(mount.querySelector('h1').textContent, '测试笔记');
    assert.equal(mount.querySelector('img').alt, 'cover.png');
    mount.querySelector('[aria-label="下一张"]').click();
    await wait(() => mount.querySelector('img').alt === 'b.png');
    buttonNamed(mount, '复制标题').click();
    buttonNamed(mount, '复制文案').click();
    buttonNamed(mount, '复制标签').click();
    assert.deepEqual(writes, ['测试笔记', '普通正文\n\n第二段 🎈\n\n#标签 #生活', '#标签 #生活']);
    buttonNamed(mount, '导出配图').click();
    await wait(() => filename);
    assert.equal(filename, '稿件-配图.zip');
    const { ZipReader, BlobReader, TextWriter } = await import('@zip.js/zip.js');
    const zip = new ZipReader(new BlobReader(archive), { useWebWorkers: false });
    const entries = await zip.getEntries();
    assert.deepEqual(entries.map(entry => entry.filename), ['01-cover.png', '02-b.png', '03-a.png']);
    assert.deepEqual(await Promise.all(entries.map(entry => entry.getData(new TextWriter()))), ['Cover', 'B', 'A']);
    await zip.close();
    assert.equal(sources['稿件.md'], xhsSource);
    sources['稿件.md'] = '---\ntype: zhihu\n---\n# 其他稿件';
    useRenderStore.getState().triggerRender(f.note);
    await wait(() => mount.querySelector('h1')?.textContent === '其他稿件');
    assert.deepEqual(Array.from(mount.querySelectorAll('[role="tab"]'), el => el.textContent), ['公众号', '知乎', '少数派']);
    assert.equal(buttonNamed(mount, '复制标签'), undefined);
  } finally { root.unmount(); win.close(); }
});
