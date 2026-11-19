import postcss from 'postcss';
import clean from './obridge-clean.theme.css';
import paper from './obridge-paper.theme.css';
import ink from './obridge-ink.theme.css';

export const DEFAULT_THEME_ID = 'obridge-clean';
export const builtinThemes = [
  { name: '清简', className: DEFAULT_THEME_ID, desc: '留白清晰的通用正文', author: 'OBridge', css: clean },
  { name: '纸页', className: 'obridge-paper', desc: '暖纸色与衬线正文', author: 'OBridge', css: clean + '\n' + paper },
  { name: '墨蓝', className: 'obridge-ink', desc: '浅蓝底色与蓝色章节标题', author: 'OBridge', css: clean + '\n' + ink },
];

export function isThemeFilename(name: string): boolean {
  return /^[^/\\:\x00-\x1f<>|?*"]+\.css$/i.test(name) && !name.startsWith('.');
}

export function isFileTheme(id: string): boolean {
  return id.startsWith('css:');
}

export function normalizeThemeFolder(input: string): string {
  const path = input.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const segments = path.split('/');
  if (segments.some(part => !part || /[. ]$/.test(part) || /[:\x00-\x1f<>"|?*]/.test(part))) {
    throw new Error('请输入仓库内的文件夹相对路径，例如「附件/排版主题」。');
  }
  return path;
}

/** Use flat article rules so the same selectors work in previews and inline exports. */
export function scopeThemeCSS(source: string): string {
  let stylesheet;
  try {
    stylesheet = postcss.parse(source);
  } catch (error) {
    if (error instanceof postcss.CssSyntaxError) {
      throw new Error(`CSS 第 ${error.line} 行语法错误：${error.reason}`);
    }
    throw error;
  }
  if (!stylesheet.nodes.some(node => node.type === 'rule')) throw new Error('CSS 文件中没有排版规则。');
  for (const node of [...stylesheet.nodes]) {
    if (node.type === 'comment') continue;
    if (node.type === 'atrule' && node.name.toLowerCase() === 'charset') {
      node.remove();
      continue;
    }
    if (node.type !== 'rule' || node.nodes.some(child => child.type !== 'decl' && child.type !== 'comment')) {
      throw new Error('主题支持普通 CSS 规则。请展开嵌套规则，并去掉 @import 等指令。');
    }
    node.selectors = node.selectors.map(selector => {
      const rooted = selector.replace(/^:root\b/, '.note-to-mp')
        .replace(/(?<!:):(before|after|first-line|first-letter)$/i, '::$1');
      const scoped = /^\.note-to-mp(?=$|[\s.#:[>+~])/.test(rooted) ? rooted : '.note-to-mp ' + rooted;
      // Require the matched element itself to belong to the article, even with sibling combinators.
      const pseudo = /::[\w-]+(?:\([^)]*\))?$/.exec(scoped);
      const end = pseudo?.index ?? scoped.length;
      return scoped.slice(0, end) + ':where(.note-to-mp, .note-to-mp *)' + scoped.slice(end);
    });
  }
  return stylesheet.toString();
}
