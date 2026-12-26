import { Plugin, TFile } from 'obsidian';
import { noteProperties } from './core/markdown/source';
import { parseXhsPost, xhsText } from './xhs';
import { originalMarkdown, richClipboard } from './article-copy';
import AssetsManager from './assets';
import { LocalRender } from './local-render';
import { NMPSettings } from './settings';
import styles from './ui/local-preview.module.css';

// The pinned Obsidian typings predate the optional desktop CLI (1.12.2).
type Params = Record<string, string>;
type CliPlugin = Plugin & {
  registerCliHandler?(command: string, description: string,
    flags: Record<string, { value?: string; description: string; required?: boolean }>,
    handler: (params: Params) => Promise<string>): void;
};

const platforms = ['wechat', 'zhihu', 'sspai', 'redbook'];

export function registerCopyCli(plugin: CliPlugin) {
  if (!plugin.registerCliHandler) return;
  let running: AbortController | undefined;
  plugin.register(() => running?.abort());
  plugin.registerCliHandler('obridge:copy', '将指定笔记按平台排版后复制到系统剪贴板', {
    path: { value: '<path>', description: '库内完整路径，包含 .md', required: true },
    platform: { value: '<platform>', description: platforms.join(' | '), required: true },
    part: { value: '<part>', description: '小红书复制 title、body（默认，含标签）或 tags' },
    markdown: { description: '少数派原始 Markdown' },
    upload: { description: '通过已开启的 PicGo 图床上传富文本中的本地图片' },
  }, async params => {
    if (running) return JSON.stringify({ ok: false, error: '上一次复制尚未完成。' });
    running = new AbortController();
    try {
      const result = await copyNote(plugin, params, running.signal);
      return JSON.stringify({ ok: true, ...result });
    } catch (cause) {
      return JSON.stringify({ ok: false, error: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      running = undefined;
    }
  });
}

async function copyNote({ app }: Plugin, params: Params, signal: AbortSignal) {
  const { platform, path } = params;
  if (!platforms.includes(platform)) throw new Error('platform 必须为 ' + platforms.join('、'));
  if (!path || /^(?:[a-z]:|\/)|\\|(?:^|\/)\.{1,2}(?:\/|$)/i.test(path)) throw new Error('请指定库内相对路径 path。');
  const note = app.vault.getAbstractFileByPath(path);
  if (!(note instanceof TFile) || note.extension.toLowerCase() !== 'md') throw new Error('找不到指定的 Markdown 笔记。');
  const source = await app.vault.cachedRead(note);
  const properties = noteProperties(source);
  const xhs = properties.type === 'xhs';
  if (xhs !== (platform === 'redbook')) throw new Error(xhs
    ? '小红书笔记仅支持 platform=redbook。' : '只有 type: xhs 的笔记支持小红书格式。');
  if (!xhs && params.part !== undefined) throw new Error('仅小红书支持 part。');
  const part = params.part ?? 'body';
  const markdown = params.markdown === 'true';
  const upload = params.upload === 'true';
  if (markdown && platform !== 'sspai') throw new Error('仅少数派支持 markdown。');
  if (upload && (markdown || platform === 'redbook')) throw new Error('纯文本复制不支持 upload。');
  if (upload && !NMPSettings.getInstance().uploadCopy) throw new Error('请先在 OBridge 设置中开启“复制时上传图片”。');

  let data: { text: string; html?: string };
  const warnings: string[] = [];
  if (xhs) {
    const post = await parseXhsPost(app, note, source, properties['平台标题']);
    data = { text: xhsText(post, part) };
    if (!data.text) throw new Error(part === 'tags' ? '没有可复制的话题标签。' : '请填写「正文文案」后再复制。');
  } else if (markdown) {
    data = { text: originalMarkdown(source) };
  } else {
    if (platform === 'wechat') warnings.push(...await AssetsManager.getInstance().loadThemes());
    const render = new LocalRender(app, note, { platform });
    // Keep layout for innerText, diagram capture and SVG sizing without opening a preview.
    const container = document.createElement('div');
    container.className = styles.Article;
    container.dataset.platform = platform;
    container.style.cssText = 'position:fixed;left:-100000px;top:0;pointer-events:none';
    container.setAttribute('aria-hidden', 'true');
    document.body.append(container);
    try {
      await render.render(container, source);
      if (signal.aborted) throw new Error('复制已取消。');
      warnings.push(...render.warnings);
      data = await richClipboard(app, render, container, signal, upload);
    } finally {
      container.remove();
      render.dispose();
    }
  }
  if (signal.aborted) throw new Error('复制已取消。');
  if (note.path !== path) throw new Error('笔记路径已变更，请重新复制。');
  if (!data.text.trim() && !data.html?.match(/<(?:img|hr|svg)\b/i)) throw new Error('没有可复制的正文。');
  // navigator.clipboard requires a focused document. CLI requests usually run in the background.
  require('electron').clipboard.write(data);
  return { path, platform, ...(xhs ? { part } : {}), format: data.html ? 'html' : markdown ? 'markdown' : 'text', upload, warnings };
}
