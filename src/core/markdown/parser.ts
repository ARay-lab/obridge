import { addFootnotes } from './footnotes';
import { filterWechatOnlyContent } from './platform-content';
import { App, TFile } from 'obsidian';
import { Marked, Tokens, Lexer } from 'marked';
import hljs from 'highlight.js';
import { NMPSettings } from '../../settings';
import type { MDRendererCallback } from './extension';
import { resolveVaultFile } from './local-file';
import { escapeHTML, safeURL, stripFrontmatter } from './source';
import { formulaSVG, svgImage, localSVG, MathLanguage } from './math';
import { renderWidget } from '../../local-widgets';
import { ExpertSettings, defaultExpertSettings } from '../../expert-settings';

interface RenderContext { note: TFile; stack: string[]; explicitWidget?: boolean; }
type HTMLToken = { type: string; raw: string; text: string; html?: string };

/** Close/reopen highlight spans at each source newline, without losing token state. */
function highlightedLines(html: string): string[] {
  const lines: string[] = [];
  const spans: string[] = [];
  let line = '';
  for (const part of html.replace(/\n$/, '').split(/(<\/?span\b[^>]*>|\n)/g)) {
    if (part === '\n') {
      lines.push(line + '</span>'.repeat(spans.length));
      line = spans.join('');
    } else {
      if (part.startsWith('<span')) spans.push(part);
      else if (part === '</span>') spans.pop();
      line += part;
    }
  }
  lines.push(line);
  return lines;
}

/** Public local replacement, based on the documented behavior and renderer contracts. */
export class MarkedParser {
  private elementId = 0;
  private footnoteGroup = 0;
  constructor(private app: App, private callback: MDRendererCallback, private expert: ExpertSettings = defaultExpertSettings, private platform?: string) {}

  async parse(markdown: string, note: TFile, kind: 'note' | 'fragment' = 'note'): Promise<string> {
    this.elementId = 0;
    this.footnoteGroup = 0;
    return this.parseNote(kind === 'note' ? stripFrontmatter(markdown) : markdown, { note, stack: [note.path] });
  }

  private async parseNote(markdown: string, context: RenderContext): Promise<string> {
    markdown = filterWechatOnlyContent(markdown, this.platform);
    const settings = NMPSettings.getInstance();
    const marked = new Marked({ gfm: true, breaks: true, async: true });
    const parser = this;
    addFootnotes(marked, `obridge-fn-${this.footnoteGroup++}`);
    marked.use({ renderer: {
      image(href, title, text) {
        const url = parser.imageURL(href, context.note);
        const image = `<img data-source="note" src="${escapeHTML(url)}" alt="${escapeHTML(text)}"${title ? ` title="${escapeHTML(title)}"` : ''}>`;
        return settings.useFigcaption && text ? `<figure>${image}<figcaption>${escapeHTML(text)}</figcaption></figure>` : image;
      },
      link(href, title, text) {
        const url = safeURL(href);
        return url ? `<a href="${escapeHTML(url)}"${title ? ` title="${escapeHTML(title)}"` : ''}>${text}</a>` : text;
      },
      code(code, language) {
        const lang = language?.trim().split(/\s/)[0] || '';
        if (lang === 'latex' || lang === 'asciimath' || lang === 'math') {
          const language = lang === 'math' ? settings.math as MathLanguage : lang;
          return svgImage(formulaSVG(code, language, true), code, true);
        }
        if (lang === 'svg') return localSVG(code, true);
        if (lang === 'mermaid') {
          const id = `obridge-mermaid-${parser.elementId++}`;
          parser.callback.cacheElement('mermaid', id, '```mermaid\n' + code + '\n```', context.note.path);
          return `<section id="${id}" class="note-mermaid"></section>`;
        }
        let highlighted = escapeHTML(code);
        if (lang && hljs.getLanguage(lang)) highlighted = hljs.highlight(code, { language: lang }).value;
        if (!parser.callback.isWechat()) {
          const html = `<pre><code class="hljs language-${escapeHTML(lang)}" data-obridge-code-language="${escapeHTML(lang)}">${highlighted}</code></pre>`;
          return !context.explicitWidget && parser.expert.render?.code ? renderWidget(parser.expert.render.code, lang || '代码', html) : html;
        }
        const lines = highlightedLines(highlighted);
        const numbers = settings.lineNumber ? `<ul>${lines.map((_, i) => `<li>${i + 1}</li>`).join('')}</ul>` : '';
        const html = `<section class="code-section code-snippet__fix hljs" data-obridge-code-lines>${numbers}<pre class="hljs language-${escapeHTML(lang)}">${lines.map(line => `<code>${line.replace(/<[^>]+>/g, '') ? line : line + '<br>'}</code>`).join('')}</pre></section>`;
        return !context.explicitWidget && parser.expert.render?.code ? renderWidget(parser.expert.render.code, lang || '代码', html) : html;
      },
      heading(text, level) {
        const widget = context.explicitWidget ? undefined : parser.expert.render?.[('h' + level) as 'h1'];
        // Marked has already escaped/parsed the heading; keep its inline markup as body.
        return widget ? renderWidget(widget, '', `<h${level}>${text}</h${level}>`) : `<h${level}>${text}</h${level}>`;
      },
      paragraph(text) { return /^(?:<figure\b[^>]*>[\s\S]*<\/figure>|<img\b[^>]*>)$/.test(text) ? text : `<p>${text}</p>`; },
      listitem(text) { return parser.callback.isWechat() ? `<li><section>${text}</section></li>` : `<li>${text}</li>`; },
      table(header, body) {
        const html = `<table><thead>${header}</thead><tbody>${body}</tbody></table>`;
        return parser.callback.isWechat() ? `<section class="note-table">${html}</section>` : html;
      },
    } });
    marked.use({
      extensions: [{
        name: 'obridgeWidget', level: 'block',
        tokenizer(source) {
          const header = /^ {0,3}> ?\[#([^\]\n]+)\][ \t]*([^\n]*)(?:\n|$)/.exec(source);
          if (!header) return;
          const lines = source.split('\n');
          let end = 1;
          let fence = '';
          while (end < lines.length) {
            const line = lines[end];
            if (!line.trim()) {
              let next = end;
              while (next < lines.length && !lines[next].trim()) next++;
              if (!/^ {0,3}>/.test(lines[next] || '') || /^ {0,3}> ?\[#/.test(lines[next] || '')) break;
              end = next;
              continue;
            }
            if (!/^ {0,3}>/.test(line)) break;
            const bodyLine = line.replace(/^ {0,3}> ?/, '');
            if (!fence && /^\[#/.test(bodyLine)) break;
            const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(bodyLine);
            if (marker) {
              if (!fence) fence = marker[1];
              else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = '';
            }
            end++;
          }
          const raw = lines.slice(0, end).join('\n') + (end < lines.length ? '\n' : '');
          return { type: 'obridgeWidget', raw, widget: header[1], title: header[2], text: lines.slice(1, end).map(line => line.replace(/^ {0,3}> ?/, '')).join('\n') };
        }, renderer: token => (token as HTMLToken).html || '',
      }, {
        name: 'obridgeMathBlock', level: 'block',
        start: source => { const i = source.indexOf('$$'); return i < 0 ? undefined : i; },
        tokenizer(source) {
          const match = /^\$\$[ \t]*\n?([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(source);
          if (match) return { type: 'obridgeMathBlock', raw: match[0], text: match[1] };
        },
        renderer: token => svgImage(formulaSVG(token.text as string, settings.math as MathLanguage, true), token.text as string, true),
      }, {
        name: 'obridgeMathInline', level: 'inline',
        start: source => { const i = source.indexOf('$'); return i < 0 ? undefined : i; },
        tokenizer(source) {
          // Currency with whitespace after the opening dollar stays ordinary text.
          const match = /^\$(?![\s$])((?:\\.|[^$\n\\])+?)\$(?!\d)/.exec(source);
          if (match && !/\s$/.test(match[1])) return { type: 'obridgeMathInline', raw: match[0], text: match[1] };
        },
        renderer: token => svgImage(formulaSVG(token.text as string, settings.math as MathLanguage, false), token.text as string, false),
      }, {
        name: 'obridgeSVGInline', level: 'inline',
        start: source => { const i = source.indexOf('<svg'); return i < 0 ? undefined : i; },
        tokenizer(source) {
          const match = /^<svg\b[\s\S]*?<\/svg>/i.exec(source);
          if (match) return { type: 'obridgeSVGInline', raw: match[0], text: match[0] };
        }, renderer: token => localSVG(token.text as string, false),
      }, {
        name: 'obridgeSVGBlock', level: 'block',
        tokenizer(source) {
          const match = /^<svg\b[\s\S]*?<\/svg>[ \t]*(?:\n|$)/i.exec(source);
          if (match) return { type: 'obridgeSVGBlock', raw: match[0], text: match[0].trim() };
        }, renderer: token => localSVG(token.text as string, true),
      }, {
        name: 'obridgeWiki', level: 'inline',
        start: source => { const i = source.search(/!?\[\[/); return i < 0 ? undefined : i; },
        tokenizer(source) {
          const match = /^(!?)\[\[([^\]\n]+)\]\]/.exec(source);
          if (!match) return;
          return { type: 'obridgeWiki', raw: match[0], text: match[2], embed: !!match[1] };
        },
        renderer: token => (token as HTMLToken).html || '',
      }, {
        name: 'obridgeHighlight', level: 'inline',
        start: source => source.indexOf('==') < 0 ? undefined : source.indexOf('=='),
        tokenizer(source) {
          const match = /^==([^\n]+?)==/.exec(source);
          if (match) return { type: 'obridgeHighlight', raw: match[0], text: match[1] };
        },
        renderer(token) { return `<mark>${this.parser.parseInline(Lexer.lexInline(token.text as string))}</mark>`; },
      }, {
        name: 'obridgeBlockID', level: 'inline',
        start: source => {
          const index = source.search(/(?:^|[ \t])\^[A-Za-z0-9-]+(?=[ \t]*(?:\n|$))/);
          return index < 0 ? undefined : index;
        },
        tokenizer(source) {
          const match = /^[ \t]*\^[A-Za-z0-9-]+[ \t]*(?=\n|$)/.exec(source);
          if (match) return { type: 'obridgeBlockID', raw: match[0] };
        },
        renderer: () => '',
      }, {
        name: 'obridgeComment', level: 'inline',
        start: source => source.indexOf('%%') < 0 ? undefined : source.indexOf('%%'),
        tokenizer(source) {
          const match = /^%%[\s\S]*?%%/.exec(source);
          if (match) return { type: 'obridgeComment', raw: match[0] };
        },
        renderer: () => '',
      }],
      walkTokens: async token => {
        if (token.type === 'obridgeWidget') {
          const widget = token as HTMLToken & { widget: string; title: string };
          widget.html = renderWidget(widget.widget, widget.title, await this.parseNote(widget.text, { ...context, explicitWidget: true }));
        } else if (token.type === 'obridgeWiki') {
          const wiki = token as HTMLToken & { embed: boolean };
          wiki.html = await this.renderWiki(wiki.text, wiki.embed, context);
        } else if (token.type === 'blockquote') {
          const quote = token as Tokens.Blockquote & { html?: string };
          const widget = /^\[#([^\]\n]+)\][ \t]*([^\n]*)(?:\n|$)/.exec(quote.text);
          if (widget) {
            const content = await this.parseNote(quote.text.slice(widget[0].length), { ...context, explicitWidget: true });
            quote.html = renderWidget(widget[1], widget[2], content);
            return;
          }
          const callout = /^\[!([\w-]+)\][+-]?[ \t]*([^\n]*)(?:\n|$)/.exec(quote.text);
          if (callout) {
            const type = callout[1].toLowerCase();
            const title = escapeHTML(callout[2] || callout[1]);
            const content = await this.parseNote(quote.text.slice(callout[0].length), context);
            const mapped = context.explicitWidget ? undefined : this.expert.render?.callout?.[type];
            if (mapped) { quote.html = renderWidget(mapped, callout[2] || callout[1], content); return; }
            if (!this.callback.isWechat()) {
              quote.html = `<blockquote>${callout[2] ? `<strong>${title}</strong>${content ? '<br>' : ''}` : ''}${content}</blockquote>`;
              return;
            }
            quote.html = `<section class="note-callout note-callout-${type}"><section class="note-callout-title-wrap">${title}</section><section class="note-callout-content">${content}</section></section>`;
          }
        }
      },
      renderer: { blockquote(quote) { return `<blockquote>${quote}</blockquote>`; } },
    });
    // Marked's extension renderer can use the async-prepared blockquote token.
    marked.use({ extensions: [{ name: 'blockquote', level: 'block', renderer(token) {
      const quote = token as Tokens.Blockquote & { html?: string };
      return quote.html || `<blockquote>${this.parser.parse(quote.tokens)}</blockquote>`;
    } }] });
    return await marked.parse(markdown);
  }

  private imageURL(path: string, note: TFile): string {
    if (/^(?:https?:|data:)/i.test(path)) return safeURL(path);
    if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return '';
    const file = resolveVaultFile(this.app, path, note);
    if (!file) throw new Error('找不到图片：' + path);
    const url = this.app.vault.getResourcePath(file);
    this.callback.cacheImage(url, file.path);
    return url;
  }

  private async renderWiki(link: string, embed: boolean, context: RenderContext): Promise<string> {
    const [target, alias] = link.split('|');
    const hash = target.indexOf('#');
    const path = hash < 0 ? target : target.slice(0, hash);
    const fragment = hash < 0 ? '' : target.slice(hash + 1);
    const file = path ? resolveVaultFile(this.app, path, context.note) : context.note;
    if (!file) return `<span class="obridge-unresolved">找不到文件：${escapeHTML(target)}</span>`;
    if (!embed) return `<a class="internal-link" href="${escapeHTML(safeURL(file.path + (fragment ? '#' + fragment : '')))}">${escapeHTML(alias || file.basename)}</a>`;
    if (/^(?:png|jpg|jpeg|gif|webp|bmp|svg)$/i.test(file.extension)) {
      const url = this.imageURL(file.path, context.note);
      const size = /^(\d+)(?:x(\d+))?$/.exec(alias || '');
      return `<img data-source="note" src="${escapeHTML(url)}" alt="${escapeHTML(file.basename)}"${size ? ` width="${size[1]}"${size[2] ? ` height="${size[2]}"` : ''}` : ''}>`;
    }
    if (/\.excalidraw(?:\.md)?$/i.test(file.path)) {
      const id = `obridge-excalidraw-${this.elementId++}`;
      this.callback.cacheElement('excalidraw', id, `![[${link}]]`, context.note.path);
      return `<section class="note-embed-excalidraw" id="${id}"></section>`;
    }
    if (file.extension !== 'md') return `<span>暂不支持嵌入：${escapeHTML(file.name)}</span>`;
    if (context.stack.includes(file.path) || context.stack.length >= 16) {
      return `<span class="obridge-unresolved">循环或过深的笔记嵌入：${escapeHTML(file.path)}</span>`;
    }
    let source = stripFrontmatter(await this.app.vault.cachedRead(file));
    if (fragment) source = this.selectFragment(source, fragment);
    const html = await this.parseNote(source, { ...context, note: file, stack: [...context.stack, file.path] });
    const tag = NMPSettings.getInstance().embedStyle === 'quote' ? 'blockquote' : 'section';
    return `<${tag} class="note-embed-file">${html}</${tag}>`;
  }

  private selectFragment(source: string, fragment: string): string {
    const lines = source.split(/\r?\n/);
    if (fragment.startsWith('^')) {
      const index = lines.findIndex(line => line.trimEnd().endsWith(fragment));
      if (index < 0) throw new Error('找不到块引用：' + fragment);
      let start = index;
      while (start > 0 && lines[start - 1].trim() && !/^#{1,6}\s/.test(lines[start - 1])) start--;
      return lines.slice(start, index + 1).join('\n').replace(new RegExp('\\s*\\^' + fragment.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$'), '');
    }
    const start = lines.findIndex(line => /^#{1,6}\s+/.test(line) && line.replace(/^#+\s+/, '').replace(/\s+#+$/, '').trim() === fragment);
    if (start < 0) throw new Error('找不到标题引用：' + fragment);
    const level = /^#+/.exec(lines[start])![0].length;
    let end = start + 1;
    while (end < lines.length) {
      const heading = /^(#{1,6})\s/.exec(lines[end]);
      if (heading && heading[1].length <= level) break;
      end++;
    }
    return lines.slice(start, end).join('\n');
  }
}
