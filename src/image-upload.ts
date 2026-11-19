import { createHash } from 'crypto';
import { rasterizeImage } from './diagram-snapshot';

export interface UploadCache { [key: string]: string; }
export interface ImageUploader {
  scope: string;
  upload(bytes: Uint8Array, extension: string, signal: AbortSignal): Promise<string>;
}
export function checkCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new Error('已取消上传；剪贴板未更改。');
}
export function publicImageURL(value: string): string {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(host) || !host.includes('.')) {
    throw new Error('图床必须返回公网 HTTPS 图片直链。');
  }
  return url.href;
}
export function decodeImageData(source: string): { bytes: Uint8Array; extension: string; svg: boolean } {
  const match = /^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml)(;[^,]*)?,([\s\S]*)$/i.exec(source);
  if (!match) throw new Error('不支持的图片数据格式。');
  const raw = /;base64/i.test(match[2] || '') ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
  if (!raw.length || raw.length > 32 * 1024 * 1024) throw new Error('图片为空或超过 32 MiB。');
  return { bytes: raw, extension: /jpe?g/i.test(match[1]) ? 'jpg' : match[1].toLowerCase(), svg: match[1].toLowerCase() === 'svg+xml' };
}

/** Works on a detached output copy; never changes the preview, source note or clipboard. */
export async function uploadArticleImages(html: string, document: Document, uploader: ImageUploader, cache: UploadCache, options: {
  signal: AbortSignal; progress?: (done: number, total: number) => void;
  saveCache?: () => Promise<void>;
  rasterize?: (source: string, document: Document) => Promise<string>;
}): Promise<string> {
  const root = document.createElement('div'); root.innerHTML = html;
  const images = Array.from(root.querySelectorAll('img'));
  const pending = images.filter(img => !/^(?:https?:|\/\/)/i.test(img.getAttribute('src') || ''));
  let done = 0;
  options.progress?.(done, pending.length);
  for (const image of pending) {
    checkCancelled(options.signal);
    try {
      let source = image.getAttribute('src') || '';
      let data = decodeImageData(source);
      if (data.svg) {
        source = await (options.rasterize ?? rasterizeImage)(source, document);
        checkCancelled(options.signal);
        data = decodeImageData(source);
        if (data.extension !== 'png') throw new Error('SVG 转 PNG 失败。');
      }
      // v1 may point different images at an overwritten image.png; re-upload with content-based names.
      const key = createHash('sha256').update('obridge-upload-v2\0' + uploader.scope + '\0').update(data.bytes).digest('hex');
      let url = cache[key];
      if (url) {
        try { url = publicImageURL(url); } catch { delete cache[key]; url = ''; }
      }
      if (!url) {
        url = publicImageURL(await uploader.upload(data.bytes, data.extension, options.signal));
        // Keep successful uploads for retries, including a cancellation arriving after remote success.
        cache[key] = url;
        await options.saveCache?.();
      }
      checkCancelled(options.signal);
      image.setAttribute('src', url);
      image.removeAttribute('srcset');
      done++;
      options.progress?.(done, pending.length);
    } catch (cause) {
      checkCancelled(options.signal);
      throw new Error(`第 ${done + 1} 张图片${image.alt ? `（${image.alt.slice(0, 80)}）` : ''}：${(cause as Error).message}`);
    }
  }
  checkCancelled(options.signal);
  return root.innerHTML;
}
