import postcss, { Root } from 'postcss';
import { localWidgets } from './widget-definitions';

export interface CustomWidget { id: string; name: string; title: string; body: string; css: string; }
export const defaultWidgetCSS = `.widget { padding: 16px; border: 1px solid #ccd5df; border-radius: 8px; background: #f7faf9; color: #222; }\n.widget-title { font-weight: 700; color: #245e86; margin-bottom: 8px; }\n.widget-content p { margin: 8px 0; }`;

/** CSS is applied only to a detached, single-widget tree and exported inline.
 * No style element or user selector is ever installed in the host document. */
export function validateWidgetCSS(css: string): void {
  if (css.length > 20000) throw new Error('CSS 不能超过 20000 字符。');
  if (/\\|url\s*\(|expression\s*\(/i.test(css.replace(/\/\*[\s\S]*?\*\//g, ''))) throw new Error('组件 CSS 不支持转义、url() 或 expression()。');
  let root: Root;
  try { root = postcss.parse(css); } catch { throw new Error('CSS 语法错误，请检查括号、分号和声明。'); }
  root.walkAtRules(() => { throw new Error('组件 CSS 仅支持普通样式规则，不支持 @import、媒体查询或动画。'); });
  root.walkRules(rule => {
    if (rule.parent !== root) throw new Error('组件 CSS 不支持嵌套规则，请展开选择器。');
    for (const selector of rule.selectors) {
      if (!selector.trim() || /[{}]|::|:(?!not\(|is\(|where\()/i.test(selector)) throw new Error('组件 CSS 包含不支持的选择器：' + selector);
      // Validate with the same DOM selector engine used by the inline renderer.
      if (typeof document !== 'undefined') {
        try { document.createElement('div').querySelector(selector); } catch { throw new Error('CSS 选择器无效：' + selector); }
      }
    }
  });
  root.walkDecls(declaration => {
    if (declaration.parent?.type !== 'rule') throw new Error('CSS 声明必须放在选择器的花括号中。');
    if (/(?:https?:|data:|image-set\s*\()/i.test(declaration.value)) throw new Error('组件 CSS 不支持外部图片或嵌入资源。');
    if (/^(?:position|z-index|behavior|-moz-binding|contain|isolation)$/i.test(declaration.prop)) throw new Error('组件 CSS 不支持布局越界属性：' + declaration.prop);
  });
}

export function validateCustomWidgets(value: unknown): CustomWidget[] {
  if (!Array.isArray(value) || value.length > 200) throw new Error('自定义小部件必须是数组，最多 200 项。');
  const ids = new Set<string>();
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('每个组件必须是一个定义对象。');
    const row = entry as Record<string, unknown>;
    for (const key of Object.keys(row)) if (!['id', 'name', 'title', 'body', 'css'].includes(key)) throw new Error('未知组件字段：' + key);
    for (const key of ['id', 'name', 'title', 'body', 'css']) if (typeof row[key] !== 'string') throw new Error('组件字段必须是文字：' + key);
    const widget: CustomWidget = { id: (row.id as string).trim(), name: (row.name as string).trim(), title: row.title as string, body: row.body as string, css: row.css as string };
    if (!/^obridge-[a-z][a-z0-9-]{0,63}$/.test(widget.id)) throw new Error('ID 须以 obridge- 开头，后接小写字母、数字或短横线，最多 72 字符。');
    if (localWidgets.some(builtin => builtin.id === widget.id)) throw new Error('ID 与内置小部件冲突：' + widget.id);
    if (ids.has(widget.id)) throw new Error('重复的小部件 ID：' + widget.id);
    ids.add(widget.id);
    if (!widget.name || widget.name.length > 100) throw new Error('目录名称必填，最多 100 字符。');
    if (widget.title.length > 200 || /[\r\n]/.test(widget.title)) throw new Error('默认标题限单行，最多 200 字符。');
    if (widget.body.length > 20000) throw new Error('默认正文不能超过 20000 字符。');
    validateWidgetCSS(widget.css);
    return widget;
  });
}

export function exportCustomWidgets(widgets: CustomWidget[]): string {
  return JSON.stringify({ format: 'obridge-widgets', version: 1, widgets: validateCustomWidgets(widgets) }, null, 2) + '\n';
}
export function importCustomWidgets(source: string, existing: CustomWidget[], conflict: 'reject' | 'skip' | 'replace' = 'reject'): CustomWidget[] {
  if (source.length > 32000000) throw new Error('导入文件不能超过 32 MB。');
  let data;
  try { data = JSON.parse(source); } catch { throw new Error('JSON 语法错误。'); }
  if (!data || data.format !== 'obridge-widgets' || data.version !== 1) throw new Error('不是支持的 OBridge 小部件文件（版本 1）。');
  const incoming = validateCustomWidgets(data.widgets);
  const result = validateCustomWidgets(existing);
  for (const widget of incoming) {
    const index = result.findIndex(item => item.id === widget.id);
    if (index < 0) result.push(widget);
    else if (conflict === 'replace') result[index] = widget;
    else if (conflict !== 'skip') throw new Error('导入 ID 冲突：' + widget.id + '。请选择跳过或替换同 ID 定义。');
  }
  return validateCustomWidgets(result);
}
