import { escapeHTML } from './core/markdown/source';

import { localWidgets } from './widget-definitions';
import { NMPSettings } from './settings';
import { CustomWidget, validateWidgetCSS } from './custom-widgets';
import { applyCSS } from './core/csstools';
import { sanitizeHTMLToDom } from 'obsidian';
export { localWidgets } from './widget-definitions';

export function allWidgets(): { id: string; name: string; title: string; body: string }[] {
  return [...localWidgets, ...NMPSettings.getInstance().customWidgets];
}
export function findCustomWidget(id: string): CustomWidget | undefined {
  return NMPSettings.getInstance().customWidgets.find(widget => widget.id === id);
}

export function requireWidget(value: unknown): string {
  if (typeof value !== 'string' || !allWidgets().some(widget => widget.id === value)) {
    throw new Error(`未知小部件 ID：${String(value)}。定义可能已删除或未导入，请到设置检查；旧数字 ID 不会访问远程模板。`);
  }
  return value;
}

export function widgetMarkdown(id: string, title?: string, body?: string): string {
  const widget = allWidgets().find(item => item.id === requireWidget(id))!;
  return `> [#${widget.id}] ${(title ?? widget.title).replace(/[\r\n]+/g, ' ')}\n` + (body ?? widget.body).split('\n').map(line => '> ' + line).join('\n') + '\n';
}

/** Input body is already parsed Markdown; user titles remain text. */
export function renderWidget(id: string, title: string, body: string): string {
  requireWidget(id);
  const custom = findCustomWidget(id);
  if (custom) return renderCustomWidget(custom, title, body);
  const color = id === 'obridge-warning' ? '#9a5800' : '#245e86';
  const box = id === 'obridge-heading' || id === 'obridge-divider' ? 'padding:8px 12px;border-left:4px solid ' + color : 'padding:16px;border:1px solid #ccd5df;border-radius:8px';
  return `<section data-obridge-widget="${id}" style="${box};margin:16px 0;">${title ? `<header style="font-weight:700;color:${color};margin-bottom:8px;">${escapeHTML(title)}</header>` : ''}${body}</section>`;
}

/** Detached CSS evaluation means even a broad selector cannot reach other widgets. */
export function renderCustomWidget(widget: CustomWidget, title: string, body: string): string {
  validateWidgetCSS(widget.css);
  const content = document.createElement('div'); content.append(sanitizeHTMLToDom(body));
  for (const element of Array.from(content.querySelectorAll('style,link,script,iframe,object,embed'))) element.remove();
  const html = `<section class="widget">${title ? `<header class="widget-title">${escapeHTML(title)}</header>` : ''}<section class="widget-content">${content.innerHTML}</section></section>`;
  const styled = applyCSS(html, widget.css);
  return `<section data-obridge-widget="${escapeHTML(widget.id)}" style="contain:layout paint;isolation:isolate;margin:16px 0;">${styled}</section>`;
}
