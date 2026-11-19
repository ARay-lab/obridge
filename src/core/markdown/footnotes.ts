/* Derived from NoteToMP's FootnoteRenderer, Copyright (c) 2024-2025 Sun Booshi.
 * MIT; see LICENSE. Local implementation adds multiline definitions and backlinks.
 */
import type { Marked } from 'marked';
import { escapeHTML } from './source';

export function addFootnotes(marked: Marked, prefix: string): void {
  const definitions = new Map<string, string>();
  const references: string[] = [];
  let renderingNotes = false;
  marked.use({ extensions: [{
    name: 'obridgeFootnoteDefinition', level: 'block',
    tokenizer(source) {
      const match = /^ {0,3}\[\^([^\]\n]+)\]:[ \t]*([^\n]*)(?:\n|$)((?:(?: {4}|\t)[^\n]*(?:\n|$))*)/.exec(source);
      if (!match) return;
      definitions.set(match[1], match[2] + '\n' + match[3].replace(/^(?: {4}|\t)/gm, ''));
      return { type: 'obridgeFootnoteDefinition', raw: match[0] };
    },
    renderer() { return ''; },
  }, {
    name: 'obridgeFootnoteReference', level: 'inline',
    start(source) { const index = source.indexOf('[^'); return index < 0 ? undefined : index; },
    tokenizer(source) {
      const match = /^\[\^([^\]\n]+)\]/.exec(source);
      if (match) return { type: 'obridgeFootnoteReference', raw: match[0], text: match[1] };
    },
    renderer(token) {
      const label = token.text as string;
      if (!definitions.has(label)) return escapeHTML(token.raw);
      let index = references.indexOf(label);
      if (index < 0) { index = references.length; references.push(label); }
      return `<sup><a id="${prefix}-ref-${index + 1}" href="#${prefix}-${index + 1}">[${index + 1}]</a></sup>`;
    },
  }], hooks: { async postprocess(html) {
    if (!references.length || renderingNotes) return html;
    renderingNotes = true;
    try {
    const notes: string[] = [];
    // Definitions are rendered with the same Markdown parser as the body.
    for (const [index, label] of references.entries()) {
      const content = await marked.parse(definitions.get(label) || '');
      notes.push(`<li id="${prefix}-${index + 1}">${content}<a href="#${prefix}-ref-${index + 1}" aria-label="返回正文">↩</a></li>`);
    }
    return html + `<section class="footnotes"><hr><ol>${notes.join('')}</ol></section>`;
    } finally { renderingNotes = false; }
  } } });
}
