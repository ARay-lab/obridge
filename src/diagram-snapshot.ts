import type { toPng } from 'html-to-image';

export type DiagramRasterizer = typeof toPng;

/** Bound both canvas edges and total allocation while preserving aspect ratio. */
export function rasterSize(width: number, height: number): { width: number; height: number } {
  if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0)) {
    throw new Error('图片尺寸无效，请检查宽高。');
  }
  const maxEdge = 16384;
  const maxPixels = 16 * 1024 * 1024;
  const scale = Math.min(2, maxEdge / width, maxEdge / height, Math.sqrt(maxPixels / width / height));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

/** Use image load events, not requestAnimationFrame (paused in background Electron windows). */
export async function rasterizeImage(source: string, document: Document, width?: number, height?: number): Promise<string> {
  const window = document.defaultView!;
  const image = new window.Image();
  let timer: number | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('图表图片无法解码。'));
      timer = window.setTimeout(() => reject(new Error('图片解码超时，请刷新重试。')), 10000);
      image.src = source;
    });
    const canvas = document.createElement('canvas');
    const size = rasterSize(width ?? image.naturalWidth, height ?? image.naturalHeight);
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建图表画布。');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
    image.onload = image.onerror = null;
  }
}

async function rasterizeLocally(wrapper: HTMLElement, options: { width?: number; height?: number } = {}): Promise<string> {
  const document = wrapper.ownerDocument;
  const window = document.defaultView!;
  const graphic = wrapper.firstElementChild as SVGSVGElement | HTMLImageElement;
  const width = options.width!;
  const height = options.height!;
  let source: string;
  if (graphic.tagName.toLowerCase() === 'svg') {
    graphic.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    graphic.setAttribute('width', String(width));
    graphic.setAttribute('height', String(height));
    const markup = new window.XMLSerializer().serializeToString(graphic);
    source = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
  } else source = (graphic as HTMLImageElement).src;
  return rasterizeImage(source, document, width, height);
}

/** Capture only host-rendered content. Never load a renderer or upload a drawing. */
export async function captureDiagram(
  container: HTMLElement,
  cancelled: () => boolean,
  rasterize: DiagramRasterizer = rasterizeLocally,
  timeout = 5000,
): Promise<string> {
  const document = container.ownerDocument;
  const window = document.defaultView!;
  const deadline = Date.now() + timeout;
  let graphic: SVGSVGElement | HTMLImageElement | null = null;
  while (!cancelled()) {
    // Excalidraw can insert its image asynchronously after MarkdownRenderer resolves.
    graphic = Array.from(container.querySelectorAll<SVGSVGElement | HTMLImageElement>('svg, img'))
      .find(node => !node.closest('button, .copy-code-button') && !node.classList.contains('svg-icon')) || null;
    if (graphic && (graphic.tagName.toLowerCase() === 'svg'
      || ((graphic as HTMLImageElement).complete && (graphic as HTMLImageElement).naturalWidth > 0))) break;
    if (Date.now() >= deadline) throw new Error('图表未生成可用 SVG/图片，请检查图表语法或 Excalidraw 插件是否已启用。');
    await new Promise(resolve => window.setTimeout(resolve, 50));
  }
  if (cancelled() || !graphic) throw new Error('图表渲染已取消。');
  const source = graphic;
  const clone = source.cloneNode(true) as typeof source;
  // Freeze inherited colors, fonts and SVG styles before moving outside the preview.
  const originals = [source, ...Array.from(source.querySelectorAll('*'))];
  const copies = [clone, ...Array.from(clone.querySelectorAll('*'))];
  const paintedProperties = new Set([
    'color', 'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity',
    'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset',
    'opacity', 'font-family', 'font-size', 'font-weight', 'font-style',
    'text-anchor', 'dominant-baseline', 'alignment-baseline', 'white-space',
    'line-height', 'text-align', 'text-decoration', 'background-color',
  ]);
  for (let index = 0; index < originals.length; index++) {
    const element = copies[index] as HTMLElement | SVGElement;
    const computed = window.getComputedStyle(originals[index]);
    for (const property of Array.from(computed)) {
      const value = computed.getPropertyValue(property);
      if (/url\(\s*["']?(?:https?:|\/\/)/i.test(value)) throw new Error('图表包含远程样式资源，请先改为本地资源。');
      // Computed geometry (transform, x/y, width/height, etc.) can override SVG
      // attributes and collapse every Mermaid node onto the origin.
      if (paintedProperties.has(property)) element.style.setProperty(property, value, computed.getPropertyPriority(property));
    }
    for (const attribute of ['src', 'href', 'xlink:href']) {
      const value = element.getAttribute(attribute) || '';
      if (value && !value.startsWith('#') && !/^(?:data:|blob:|app:|file:)/i.test(value)) {
        throw new Error('图表包含外部资源，请先改为本地资源。');
      }
    }
  }
  const box = source.getBoundingClientRect();
  const viewBox = (source.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const absoluteSize = (attribute: string) => {
    const value = source.getAttribute(attribute) || '';
    return /^\d+(?:\.\d+)?(?:px)?$/.test(value) ? parseFloat(value) : 0;
  };
  let width = box.width || (source as HTMLImageElement).naturalWidth || absoluteSize('width');
  let height = box.height || (source as HTMLImageElement).naturalHeight || absoluteSize('height');
  if (viewBox[2] > 0 && viewBox[3] > 0) {
    if (width > 0 && !height) height = width * viewBox[3] / viewBox[2];
    else if (height > 0 && !width) width = height * viewBox[2] / viewBox[3];
    else if (!width && !height) { width = viewBox[2]; height = viewBox[3]; }
  }
  if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) {
    throw new Error('无法确定图表尺寸，请为图表设置宽高或 viewBox。');
  }
  const wrapper = document.createElement('div');
  wrapper.setAttribute('aria-hidden', 'true');
  wrapper.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;height:${height}px;pointer-events:none;`;
  clone.style.setProperty('width', `${width}px`);
  clone.style.setProperty('height', `${height}px`);
  clone.style.setProperty('max-width', 'none');
  clone.style.setProperty('display', 'block');
  wrapper.append(clone);
  document.body.append(wrapper);
  let timer: number | undefined;
  try {
    // Font files are not fetched implicitly. The host's available fonts are used.
    const data = await Promise.race([rasterize(wrapper, {
      width, height, pixelRatio: 2, skipFonts: true,
      style: { position: 'static', left: '0', top: '0', margin: '0' },
    }), new Promise<never>((_resolve, reject) => {
      timer = window.setTimeout(() => reject(new Error('图表转图超时，请刷新重试。')), timeout);
    })]);
    if (cancelled()) throw new Error('图表渲染已取消。');
    if (!data.startsWith('data:image/png;base64,') || data.length <= 22) throw new Error('图表转图失败。');
    return data;
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
    wrapper.remove();
  }
}
