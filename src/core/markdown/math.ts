import { mathjax } from 'mathjax-full/js/mathjax';
import { TeX } from 'mathjax-full/js/input/tex';
import { AsciiMath } from 'mathjax-full/js/input/asciimath';
import { SVG } from 'mathjax-full/js/output/svg';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration';
import 'mathjax-full/js/input/tex/newcommand/NewcommandConfiguration';
import { escapeHTML } from './source';

export type MathLanguage = 'latex' | 'asciimath';
const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const cache = new Map<string, string>();

/** Bundled input parsers, glyph paths and SVG output. No loader, CDN or shared macros. */
export function formulaSVG(source: string, language: MathLanguage, display: boolean): string {
  if (!source.trim() || source.length > 10000) throw new Error('公式为空或超过 10000 字符。');
  if (language !== 'latex' && language !== 'asciimath') throw new Error('未知公式语言：' + language);
  const key = JSON.stringify([source, language, display]);
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const input = language === 'latex' ? new TeX({
      packages: ['base', 'ams', 'newcommand'], maxBuffer: 10000, maxMacros: 1000,
      formatError: (_jax: unknown, error: Error) => { throw error; },
    }) : new AsciiMath({});
    const document = mathjax.document('', { InputJax: input, OutputJax: new SVG({ fontCache: 'none' }) });
    const result = document.convert(source, { display, em: 16, ex: 8, containerWidth: 680 });
    const svg = adaptor.outerHTML(adaptor.firstChild(result) as any);
    if (!svg.startsWith('<svg') || /data-mml-node="merror"/.test(svg)) throw new Error('公式解析失败。');
    // Glyphs carry explicit color, so the data image remains visible outside the host theme.
    const fixed = svg.replace(/currentColor/g, '#222222');
    if (cache.size >= 128) cache.delete(cache.keys().next().value!);
    cache.set(key, fixed);
    return fixed;
  } catch (error) { throw new Error(`${language} 公式错误：${(error as Error).message}`); }
}

export function svgImage(svg: string, alt: string, display: boolean): string {
  const size = /\bwidth="([\d.]+)ex"/.exec(svg);
  const baseline = /vertical-align:\s*(-?[\d.]+)ex/.exec(svg);
  const align = !display && baseline ? `${Number(baseline[1]) * 0.5}em` : 'middle';
  const width = size ? `width:${Number(size[1]) * 0.5}em;` : '';
  const image = `<img data-obridge-formula="${display ? 'block' : 'inline'}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}" alt="${escapeHTML(alt)}" style="${width}max-width:100%;height:auto;display:inline-block!important;margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;vertical-align:${align};">`;
  return display ? `<section class="block-math-section" style="text-align:center;margin:1em 0;">${image}</section>` : image;
}

function hasExternalCSS(value: string): boolean {
  const stripped = value.replace(/url\(\s*(['"]?)#[A-Za-z_][\w:.-]*\1\s*\)/gi, '');
  return /\\|javascript:|@import|@font-face|expression\s*\(|url\(/i.test(stripped);
}

/** SVG supplied in notes stays local and self-contained; active or external content is rejected. */
export function localSVG(source: string, display: boolean): string {
  if (source.length > 200000 || /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source)) throw new Error('SVG 不支持文档声明、外部实体或超大内容。');
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = parsed.documentElement;
  if (parsed.querySelector('parsererror') || root.localName !== 'svg') throw new Error('SVG 语法错误。');
  const forbidden = 'script,foreignObject,iframe,object,embed,image,feImage,audio,video,animate,animateMotion,animateTransform,set';
  if (root.querySelector(forbidden)) throw new Error('SVG 只支持静态本地矢量元素。');
  for (const node of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const attr of Array.from(node.attributes)) {
      if (/^on/i.test(attr.name) || (/(?:^|:)href$/i.test(attr.name) && !/^#[\w:.-]+$/.test(attr.value)) || hasExternalCSS(attr.value)) {
        throw new Error('SVG 包含活动内容或外部资源。');
      }
    }
  }
  for (const style of Array.from(root.querySelectorAll('style'))) {
    if (hasExternalCSS(style.textContent || '')) throw new Error('SVG 包含外部样式。');
  }
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return svgImage(new XMLSerializer().serializeToString(root), '本地 SVG', display);
}

export function cleanMathCache(): void { cache.clear(); }
