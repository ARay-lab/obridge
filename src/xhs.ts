import { App, TFile } from 'obsidian';
import { Marked } from 'marked';
import { RedBookParser } from './core/markdown/redbook-parser';
import { stripFrontmatter } from './core/markdown/source';

export interface XhsPost {
  title: string;
  body: string;
  tags: string;
  order: string[];
}

export function xhsText(post: XhsPost, part: string): string {
  if (part === 'title') return post.title;
  if (part === 'tags') return post.tags;
  if (part === 'body') return post.body ? [post.body, post.tags].filter(Boolean).join('\n\n') : '';
  throw new Error('part 必须为 title、body 或 tags。');
}

// Only read the literal filename array. Never evaluate a note's DataviewJS.
function imageOrder(code: string): string[] {
  const literal = /\border\s*:\s*(\[\s*(?:"(?:\\.|[^"\\])*"\s*(?:,\s*)?)*\])/.exec(code);
  if (!literal) return [];
  try { return JSON.parse(literal[1].replace(/,\s*\]$/, ']')); }
  catch { return []; }
}

export async function parseXhsPost(app: App, note: TFile, source: string, platformTitle: unknown): Promise<XhsPost> {
  const content = stripFrontmatter(source);
  const sections = content.replace(/%%[\s\S]*?%%/g, '').replace(/<!--[\s\S]*?-->/g, '');
  let section = '', markdown = '', tags = '';
  let order: string[] = [];
  // Top-level tokens keep example headings inside fenced code out of the section index.
  for (const token of new Marked().lexer(sections)) {
    if (token.type === 'heading' && token.depth === 1) {
      section = token.text.trim();
      continue;
    }
    if (token.type === 'code' && /^dataview(js)?\b/i.test(token.lang ?? '')) {
      if (section === '配图清单') order = imageOrder(token.text);
      continue;
    }
    if (section === '正文文案') markdown += token.raw;
    if (section === '话题标签') tags += token.type === 'code' ? token.text + '\n' : token.raw;
  }
  const title = typeof platformTitle === 'string' && platformTitle.trim() || note.basename;
  const callback = { note, isWechat: () => false, cacheImage() {}, cacheElement() {} };
  const body = await new RedBookParser(app, callback).parse(markdown.trim(), 'fragment');
  tags = tags.trim().replace(/\s+/g, ' ');
  if (tags === '#标签1 #标签2 #标签3') tags = '';
  return { title, body, tags, order };
}

/** Follow the studio gallery's cover, manual order, natural name and imported page rules. */
export function xhsGallery(note: TFile, order: string[]) {
  const byName = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
  const imported = (file: TFile) => Number(/^\d+-内页$/.test(file.basename));
  const files = (note.parent?.children ?? [])
    .filter((file): file is TFile => file instanceof TFile && /^(png|jpe?g|webp|gif|avif)$/i.test(file.extension))
    .sort((a, b) => imported(a) - imported(b) || byName.compare(a.name, b.name) || (a.name < b.name ? -1 : Number(a.name > b.name)));
  const cover = (file: TFile) => /^(cover|封面)$/i.test(file.basename);
  const covers = files.filter(cover);
  const pages = new Map(files.filter(file => !cover(file)).map(file => [file.name, file]));
  const images = covers.length === 1 ? [...covers] : [];
  for (const name of order) {
    const page = pages.get(name);
    if (page) { images.push(page); pages.delete(name); }
  }
  return { images: [...images, ...pages.values()], multipleCovers: covers.length > 1 };
}
