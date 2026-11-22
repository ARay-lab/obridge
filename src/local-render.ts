import { App, Component, MarkdownRenderer, TFile, sanitizeHTMLToDom, loadMermaid, parseYaml } from 'obsidian';
import { MarkedParser } from './core/markdown/parser';
import { LocalImageManager } from './core/markdown/local-file';
import { applyCSS } from './core/csstools';
import type { MDRendererCallback } from './core/markdown/extension';
import AssetsManager from './assets';
import { NMPSettings } from './settings';
import InlineCSS from './inline-css';
import { isNativePlatform, platformPreviewCSS, cleanPlatformContent, adaptPlatformContent } from './platform-preview';
import { captureDiagram, DiagramRasterizer } from './diagram-snapshot';
import { isFileTheme } from './themes/article-themes';

let diagramSequence = 0;

/** One immutable note snapshot per render; export works on clones of that snapshot. */
export class LocalRender implements MDRendererCallback {
  note: TFile;
  private images = new LocalImageManager();
  private cached = new Map<string, { id: string; category: string; markdown: string; sourcePath: string; image?: string; error?: string }>();
  private component = new Component();
  private disposed = false;
  css = '';
  warnings: string[] = [];

  constructor(private app: App, note: TFile, private options: {
    platform?: string; theme?: string; highlight?: string; diagramRasterizer?: DiagramRasterizer;
  } = {}) { this.note = note; }
  isWechat(): boolean { return !this.options.platform || this.options.platform === 'wechat'; }
  cacheElement(category: string, id: string, markdown: string, sourcePath = this.note.path): void {
    this.cached.set(id, { id, category, markdown, sourcePath });
  }
  cacheImage(url: string, path: string): void {
    this.images.setImage(url, { resUrl: url, filePath: path, id: this.images.getImageId(), url: null, media_id: null });
  }
  async render(container: HTMLElement): Promise<void> {
    const document = container.ownerDocument;
    this.component.load();
    const source = await this.app.vault.cachedRead(this.note);
    const assets = AssetsManager.getInstance();
    const expert = await assets.loadExpertSettings();
    if (this.disposed) return;
    const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
    const metadata = frontmatter ? parseYaml(frontmatter[1]) : {};
    if (metadata !== null && (typeof metadata !== 'object' || Array.isArray(metadata))) throw new Error('文档属性必须是 YAML 映射。');
    const property = (key: 'theme' | 'highlight' | 'css'): string | undefined => {
      const legacyField = key === 'theme' ? '样式' : key === 'css' ? '自定义样式笔记' : undefined;
      const mapped = metadata?.[expert.frontmatter[key]];
      const value = mapped === undefined || mapped === null || mapped === ''
        ? (legacyField ? metadata?.[legacyField] : mapped) : mapped;
      if (value === undefined || value === null || value === '') return;
      if (typeof value !== 'string') throw new Error('文档属性必须是文字：' + expert.frontmatter[key]);
      return value;
    };
    const body = await new MarkedParser(this.app, this, isNativePlatform(this.options.platform) ? { ...expert, render: undefined } : expert, this.options.platform).parse(source, this.note);
    if (this.disposed) return;
    await this.images.snapshotImages(this.app.vault);
    if (this.disposed) return;
    const platform = this.options.platform;
    const native = isNativePlatform(platform);
    if (native) {
      this.css = platformPreviewCSS(platform!);
    } else {
      const settings = NMPSettings.getInstance();
      const noteTheme = property('theme');
      const noteHighlight = property('highlight');
      if (noteHighlight && !assets.getHighlight(noteHighlight)) throw new Error('找不到文档指定的代码高亮：' + noteHighlight);
      const requestedTheme = noteTheme ?? this.options.theme ?? settings.defaultStyle;
      const resolved = assets.getTheme(requestedTheme);
      if (!resolved) this.warnings.push('无法确认主题引用「' + requestedTheme + '」，已使用可用主题。');
      const theme = resolved ?? assets.getTheme(this.options.theme ?? settings.defaultStyle) ?? assets.defaultTheme;
      const highlight = assets.getHighlight(noteHighlight ?? this.options.highlight ?? settings.defaultHighlight) ?? assets.highlights[0];
      const noteCSS = property('css');
      let customCSS = '';
      const reference = noteCSS ?? (!isFileTheme(theme.className) ? settings.customCSSNote.trim() : '');
      if (reference) {
        try {
          customCSS = await assets.loadCSSFromNote(reference);
        } catch (error) {
          this.warnings.push(`旧样式引用「${reference}」加载失败，已回退：${(error as Error).message}`);
        }
      }
      if (this.disposed) return;
      this.css = [InlineCSS, theme.className === 'custom-theme' && !customCSS ? assets.defaultTheme.css : theme.css,
        highlight.css, settings.baseCSS ? `.note-to-mp {${settings.baseCSS}}` : '', customCSS].join('\n');
    }
    const style = document.createElement('style');
    style.textContent = this.css;
    const content = document.createElement('div');
    content.append(sanitizeHTMLToDom(body));
    if (native) { cleanPlatformContent(content); this.warnings = adaptPlatformContent(content, platform!); }
    const className = native ? `obridge-platform-${platform}` : 'note-to-mp';
    const snapshotHTML = await this.images.embleImages(content, this.app.vault);
    if (this.disposed) return;
    container.replaceChildren(style, sanitizeHTMLToDom(`<section class="${className} obridge-article" data-plugin="obridge">${snapshotHTML}</section>`));
    for (const entry of this.cached.values()) {
      if (this.disposed) return;
      const node = container.querySelector<HTMLElement>('#' + entry.id);
      try {
        if (!node) throw new Error('图表占位元素丢失。');
        if (entry.category === 'mermaid') {
          const mermaid = await loadMermaid();
          if (this.disposed) return;
          const code = entry.markdown.replace(/^```mermaid\n/, '').replace(/\n```$/, '');
          // A visible, off-screen host lets Mermaid measure labels while the preview is staged hidden.
          const host = document.createElement('div');
          host.style.cssText = 'position:fixed;left:-100000px;top:0;width:680px;pointer-events:none';
          host.setAttribute('aria-hidden', 'true');
          document.body.append(host);
          try {
            const result = await mermaid.render(`obridge-diagram-${++diagramSequence}`, code, host);
            if (this.disposed) return;
            // Obsidian's general HTML sanitizer strips Mermaid foreignObject labels/styles.
            // Parse the locally generated SVG inertly, retaining its text layout and theme.
            const parsed = new document.defaultView!.DOMParser().parseFromString(result.svg, 'image/svg+xml');
            if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') throw new Error('Mermaid 未生成有效 SVG。');
            for (const unsafe of Array.from(parsed.querySelectorAll('script, iframe, object, embed, link'))) unsafe.remove();
            for (const element of Array.from(parsed.querySelectorAll('*'))) {
              for (const attribute of Array.from(element.attributes)) {
                if (/^on/i.test(attribute.name) || /^(?:javascript|vbscript):/i.test(attribute.value)) element.removeAttribute(attribute.name);
              }
            }
            for (const style of Array.from(parsed.querySelectorAll('style'))) {
              if (/@import|url\(\s*["']?(?:https?:|\/\/)/i.test(style.textContent || '')) throw new Error('图表包含远程样式资源。');
            }
            node.replaceChildren(document.importNode(parsed.documentElement, true));
          } finally { host.remove(); }
        } else {
          await MarkdownRenderer.render(this.app, entry.markdown, node, entry.sourcePath, this.component);
        }
        entry.image = await captureDiagram(node, () => this.disposed, this.options.diagramRasterizer);
        // Preview and all outputs use the same frozen image, including native platforms.
        const image = document.createElement('img');
        image.src = entry.image;
        image.alt = entry.category === 'mermaid' ? 'Mermaid 图表' : 'Excalidraw 图表';
        image.style.maxWidth = '100%';
        image.style.height = 'auto';
        node.replaceChildren(image);
      } catch (cause) {
        if (this.disposed) return;
        entry.error = `${entry.category}（${entry.sourcePath}）：${(cause as Error).message}`;
        this.warnings.push(entry.error);
        // Preserve any useful host preview, while making an empty placeholder visible.
        if (node && !node.hasChildNodes()) node.textContent = entry.error;
      }
    }
    if (native) {
      const article = container.querySelector<HTMLElement>('.obridge-article');
      if (article) cleanPlatformContent(article);
    }
  }
  async output(container: HTMLElement, target: 'clipboard' | 'document' = 'clipboard', transformImages?: (html: string) => Promise<string>): Promise<string> {
    const document = container.ownerDocument;
    const section = container.querySelector<HTMLElement>('.obridge-article');
    if (!section) throw new Error('没有可导出的内容。');
    const clone = document.createElement('div');
    clone.append(section.cloneNode(true));
    this.replaceDiagrams(clone);
    if (transformImages) {
      const originals = Array.from(section.querySelectorAll('img'));
      Array.from(clone.querySelectorAll('img')).forEach((image, index) => {
        if (!/^data:image\/svg\+xml/i.test(image.getAttribute('src') || '')) return;
        const size = originals[index]?.getBoundingClientRect();
        if (size && size.width > 0 && size.height > 0) {
          // A high-density PNG must keep the SVG's logical display size.
          image.setAttribute('width', String(size.width));
          image.setAttribute('height', String(size.height));
        }
      });
    }
    const embedded = await this.images.embleImages(clone, this.app.vault);
    const html = transformImages ? await transformImages(embedded) : embedded;
    if (isNativePlatform(this.options.platform)) {
      const clean = document.createElement('div');
      clean.append(sanitizeHTMLToDom(html));
      if (target === 'document') return clean.innerHTML;
      cleanPlatformContent(clean, true);
      for (const header of Array.from(clean.querySelectorAll('[data-obridge-code-header]'))) header.remove();
      for (const wrapper of Array.from(clean.querySelectorAll('[data-obridge-code]'))) wrapper.replaceWith(...Array.from(wrapper.childNodes));
      for (const wrapper of Array.from(clean.querySelectorAll('section'))) wrapper.replaceWith(...Array.from(wrapper.childNodes));
      return clean.innerHTML;
    }
    return applyCSS(html, this.css, document);
  }
  async fragment(container: HTMLElement): Promise<string> {
    const section = container.querySelector<HTMLElement>('.obridge-article');
    if (!section) throw new Error('没有可转换的内容。');
    const clone = section.cloneNode(true) as HTMLElement;
    this.replaceDiagrams(clone);
    return this.images.embleImages(clone, this.app.vault);
  }
  private replaceDiagrams(clone: HTMLElement): void {
    if (this.disposed) throw new Error('预览已关闭，请重新打开后导出。');
    for (const entry of this.cached.values()) {
      if (!entry.image) throw new Error('图表无法导出：' + (entry.error || entry.category));
      const node = clone.querySelector<HTMLElement>('#' + entry.id);
      if (!node) throw new Error('图表导出快照不完整，请刷新预览。');
      const image = clone.ownerDocument.createElement('img');
      image.src = entry.image;
      image.alt = entry.category === 'mermaid' ? 'Mermaid 图表' : 'Excalidraw 图表';
      image.style.maxWidth = '100%';
      image.style.height = 'auto';
      node.replaceWith(image);
    }
  }
  dispose(): void { this.disposed = true; this.component.unload(); this.images.cleanup(); this.cached.clear(); }
}
