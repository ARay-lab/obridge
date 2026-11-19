import { zhihuCSS } from './platforms/zhihu';
import { sspaiCSS } from './platforms/sspai';
/** Platform content adaptation and measured article typography, never a user theme.
 * Clipboard content carries semantic HTML only; the destination owns its CSS.
 */
export function isNativePlatform(platform?: string): boolean {
  return platform === 'zhihu' || platform === 'sspai';
}

export function platformPreviewCSS(platform: string): string {
  const root = `.obridge-platform-${platform}`;
  return `
${root} { background:#fff; font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",Arial,sans-serif; font-weight:400; text-align:left; overflow-wrap:break-word; max-width:680px; margin:0 auto; }
${root} * { box-sizing:border-box; }
${root} h1, ${root} h2, ${root} h3, ${root} h4, ${root} h5, ${root} h6 { color:inherit; background:none; border:0; letter-spacing:normal; }
${root} p, ${root} strong, ${root} em { color:inherit; }
${root} pre { overflow:auto; white-space:pre; } ${root} code { font-family:Menlo,Consolas,"Liberation Mono",monospace; }
${root} pre code { background:none; border:0; white-space:inherit; } ${root} img { max-width:100%; height:auto; }
${root} ul { list-style-type:disc; } ${root} ol { list-style-type:decimal; }
` + (platform === 'zhihu' ? zhihuCSS : sspaiCSS);
}

/** Discard author formatting both before preview and after host-rendered embeds. */
export function cleanPlatformContent(container: HTMLElement, clipboard = false): void {
  for (const node of Array.from(container.querySelectorAll('style, link[rel="stylesheet"]'))) node.remove();
  for (const callout of Array.from(container.querySelectorAll('.note-callout'))) {
    const quote = document.createElement('blockquote');
    quote.append(...Array.from(callout.childNodes));
    callout.replaceWith(quote);
  }
  for (const token of Array.from(container.querySelectorAll('pre code span[class]'))) {
    token.setAttribute('data-obridge-code-token', token.className);
  }
  for (const node of Array.from(container.querySelectorAll('*'))) {
    for (const attr of ['style', 'class', 'color', 'bgcolor', 'face', 'size']) node.removeAttribute(attr);
  }
  // SSPAI's paste importer treats syntax-highlight spans as separate code lines.
  if (clipboard) for (const code of Array.from(container.querySelectorAll('pre code'))) code.textContent = code.textContent;
}

/** Apply content constraints before both preview and copy, not CSS-only tab changes. */
export function adaptPlatformContent(container: HTMLElement, platform: string): string[] {
  const warnings: string[] = [];
  for (const quote of Array.from(container.querySelectorAll('blockquote'))) {
    const [title, lineBreak, body] = Array.from(quote.children);
    if (title?.tagName !== 'STRONG' || lineBreak?.tagName !== 'BR' || body?.tagName !== 'P') continue;
    body.prepend(title, lineBreak);
  }
  const maxLevel = platform === 'zhihu' ? 3 : 4;
  for (const heading of Array.from(container.querySelectorAll('h1,h2,h3,h4,h5,h6'))) {
    const depth = Number(heading.tagName.slice(1));
    const mapped = Math.min(depth + 1, maxLevel);
    const replacement = document.createElement('h' + mapped);
    replacement.append(...Array.from(heading.childNodes));
    heading.replaceWith(replacement);
  }
  if (container.querySelector('h' + maxLevel)) warnings.push('正文标题已映射到平台支持的层级，较深层级会合并。');
  for (const mark of Array.from(container.querySelectorAll('mark'))) {
    const strong = document.createElement('strong'); strong.append(...Array.from(mark.childNodes)); mark.replaceWith(strong);
  }
  // Rich-text editors rewrite local fragment URLs to the editor/draft URL and
  // discard the target IDs. Keep the note text without exporting broken jumps.
  for (const reference of Array.from(container.querySelectorAll('a[id^="obridge-fn-"][href^="#obridge-fn-"]'))) {
    const target = reference.parentElement?.tagName === 'SUP' ? reference.parentElement : reference;
    target.replaceWith(document.createTextNode(reference.textContent || ''));
    if (!warnings.includes('脚注已保留为编号与文末注释；平台粘贴不保留本地跳转。')) warnings.push('脚注已保留为编号与文末注释；平台粘贴不保留本地跳转。');
  }
  for (const backlink of Array.from(container.querySelectorAll('a[aria-label="返回正文"][href^="#obridge-fn-"]'))) backlink.remove();
  for (const list of Array.from(container.querySelectorAll('ol'))) {
    const notes = Array.from(list.children);
    if (!notes.length || !notes.every(node => node.id.startsWith('obridge-fn-'))) continue;
    const paragraphs = notes.map(note => {
      const paragraph = document.createElement('p');
      paragraph.append(document.createTextNode('[' + note.id.split('-').pop() + '] '));
      for (const node of Array.from(note.childNodes)) {
        if (node instanceof HTMLElement && node.tagName === 'P') {
          if (paragraph.childNodes.length > 1) paragraph.append(document.createElement('br'));
          paragraph.append(...Array.from(node.childNodes));
        } else paragraph.append(node);
      }
      return paragraph;
    });
    list.replaceWith(...paragraphs);
  }
  for (const link of Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    const href = link.getAttribute('href') || '';
    if (!/^(https?:|mailto:|#)/i.test(href)) {
      link.replaceWith(...Array.from(link.childNodes));
      if (!warnings.includes('仓库内部链接已转为文字。')) warnings.push('仓库内部链接已转为文字。');
    }
  }
  for (const checkbox of Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))) {
    checkbox.replaceWith(document.createTextNode(checkbox.checked ? '☑ ' : '☐ '));
    if (!warnings.includes('任务列表已转为文字勾选标记。')) warnings.push('任务列表已转为文字勾选标记。');
  }
  if (platform === 'sspai') {
    for (const pre of Array.from(container.querySelectorAll('pre'))) {
      const originalLanguage = pre.querySelector('code')?.getAttribute('data-obridge-code-language') || '';
      const aliases: Record<string, string> = { js: 'javascript', html: 'htmlembedded', bash: 'shell', sh: 'shell', py: 'python', md: 'markdown' };
      const language = aliases[originalLanguage.toLowerCase()] || originalLanguage.toLowerCase();
      const supported = ['javascript', 'php', 'htmlembedded', 'css', 'python', 'jsx', 'vue', 'markdown', 'shell'].includes(language);
      if (supported) pre.setAttribute('lang', language);
      if (originalLanguage && !supported) warnings.push('少数派不支持代码语言 ' + originalLanguage + '，将作为文本代码块保留。');
      const wrapper = document.createElement('div'); wrapper.setAttribute('data-obridge-code', '');
      const header = document.createElement('div'); header.setAttribute('data-obridge-code-header', '');
      const label = document.createElement('span'); label.setAttribute('data-obridge-code-label', '');
      const labels: Record<string, string> = { javascript: 'Javascript', php: 'PHP', htmlembedded: 'HTML', css: 'CSS', python: 'Python', jsx: 'JSX', vue: 'Vue', markdown: 'Markdown', shell: 'Shell' };
      label.textContent = supported ? labels[language] : '文本';
      header.append(label);
      pre.replaceWith(wrapper); wrapper.append(header, pre);
    }
    for (const table of Array.from(container.querySelectorAll('table'))) {
      const rows = Array.from(table.querySelectorAll('tr'));
      const headers = Array.from(rows[0]?.children || []).map(cell => cell.textContent || '');
      const list = document.createElement('ul');
      for (const row of rows.slice(1)) {
        const item = document.createElement('li');
        Array.from(row.children).forEach((cell, index) => {
          if (index) item.append(document.createTextNode('；'));
          const label = document.createElement('strong'); label.textContent = (headers[index] || String(index + 1)) + '：';
          item.append(label, ...Array.from(cell.childNodes));
        });
        list.append(item);
      }
      table.replaceWith(list);
      if (!warnings.includes('少数派不支持 Markdown 表格；已转换为带列名的列表。')) warnings.push('少数派不支持 Markdown 表格；已转换为带列名的列表。');
    }
    for (const list of Array.from(container.querySelectorAll('ul,ol'))) {
      const previous = list.previousElementSibling;
      if (previous?.tagName === list.tagName) {
        previous.append(...Array.from(list.childNodes)); list.remove();
      }
    }
  }
  return warnings;
}
