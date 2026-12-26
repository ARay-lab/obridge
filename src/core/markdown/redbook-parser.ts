import type { App } from 'obsidian';
import { MarkedParser } from './parser';
import type { MDRendererCallback } from './extension';

/** Shared local parsing prevents a second, divergent interpretation of embeds. */
export class RedBookParser {
  private parser: MarkedParser;
  constructor(_app: App, private callback: MDRendererCallback) { this.parser = new MarkedParser(_app, callback); }
  async parse(source: string, kind: 'note' | 'fragment' = 'note'): Promise<string> {
    if (!this.callback.note) throw new Error('请先打开 Markdown 笔记。');
    const html = await this.parser.parse(source, this.callback.note, kind);
    const root = document.createElement('div');
    // The caller displays text only. Do not attach parsed note HTML to the document.
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    for (const node of Array.from(parsed.querySelectorAll('script,style'))) node.remove();
    for (const node of Array.from(parsed.querySelectorAll('img[data-obridge-formula]'))) node.replaceWith(node.getAttribute('alt') || '');
    for (const node of Array.from(parsed.querySelectorAll('br'))) node.replaceWith('\n');
    for (const node of Array.from(parsed.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,hr'))) node.append('\n\n');
    root.textContent = parsed.body.textContent;
    return (root.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  }
}
