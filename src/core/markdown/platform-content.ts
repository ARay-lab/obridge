import { Marked } from 'marked';

/** Explicit editorial blocks; ordinary images and code examples are never guessed. */
export function filterWechatOnlyContent(source: string, platform?: string): string {
  if (platform !== 'zhihu' && platform !== 'sspai') return source;
  const marked = new Marked();
  marked.use({ extensions: [{
    name: 'obridgeWechatOnly', level: 'block',
    start: source => { const i = source.indexOf('<!-- obridge:wechat-only -->'); return i < 0 ? undefined : i; },
    tokenizer(source) {
      const opening = /^<!-- obridge:wechat-only -->[ \t]*(?:\r?\n|$)/.exec(source);
      if (!opening) return;
      const rest = source.slice(opening[0].length);
      const closing = /^<!-- \/obridge:wechat-only -->[ \t]*(?:\r?\n|$)/m.exec(rest);
      if (!closing) throw new Error('公众号专用区块缺少结束标记：<!-- /obridge:wechat-only -->');
      if (rest.slice(0, closing.index).includes('<!-- obridge:wechat-only -->')) throw new Error('公众号专用区块不支持嵌套。');
      return { type: 'obridgeWechatOnly', raw: opening[0] + rest.slice(0, closing.index + closing[0].length) };
    },
  }] });
  // Lexer preserves raw text and fenced code, unlike a global string replacement.
  return marked.lexer(source).map(token => token.type === 'obridgeWechatOnly' ? '' : token.raw).join('');
}
