import { App, TFile, Vault, sanitizeHTMLToDom } from 'obsidian';

export interface ImageInfo {
  resUrl: string;
  filePath: string;
  id: number;
  url: string | null;
  media_id: string | null;
}

interface LegacyUploadResult { media_id: string; url: string; errcode: number; errmsg: string; }

const imageMimes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp',
};

export function resolveVaultFile(app: App, path: string, source: TFile | null): TFile | null {
  let decoded = path;
  try { decoded = decodeURIComponent(path); } catch { /* A literal % can be a filename. */ }
  return app.metadataCache.getFirstLinkpathDest(decoded, source?.path || '')
    ?? app.vault.getFileByPath(decoded);
}

export class LocalFile {
  static fileCache = new Map<string, string>();

  static async renderExcalidraw(html: string): Promise<string> {
    // The host plugin may already have supplied inline SVG. Never send its data out.
    const dom = sanitizeHTMLToDom(html);
    const svg = dom.querySelector('svg');
    if (svg) return svg.outerHTML;
    throw new Error('Excalidraw 本地 SVG 导出尚未接入；请先导出 PNG/SVG 作为普通图片使用。');
  }
}

/** Local files stay local; legacy upload entry points fail explicitly. */
export class LocalImageManager {
  private images = new Map<string, ImageInfo>();
  private sequence = 0;
  private encodedImages = new Map<string, Promise<string>>();

  getImageId(): number { return ++this.sequence; }
  setImage(url: string, info: ImageInfo): void { this.images.set(url, info); }
  cleanup(): void { this.images.clear(); this.encodedImages.clear(); }
  accountChanged(): void {
    for (const info of this.images.values()) { info.url = null; info.media_id = null; }
  }
  getImageInfos(root: HTMLElement): ImageInfo[] {
    return Array.from(root.querySelectorAll('img')).flatMap(img => {
      const info = this.images.get(img.getAttribute('src') || '') || this.images.get(img.src);
      return info ? [info] : [];
    });
  }
  async embleImages(root: HTMLElement, vault: Vault): Promise<string> {
    const clone = root.cloneNode(true) as HTMLElement;
    for (const image of Array.from(clone.querySelectorAll('img'))) {
      const src = image.getAttribute('src') || '';
      const info = this.images.get(src) || this.images.get(image.src);
      if (!info) {
        if (!/^(?:https?:|data:|\/\/)/i.test(src)) throw new Error('图片未登记，无法导出：' + (src || '空地址'));
        continue; // External URLs remain external; do not silently download them.
      }
      image.setAttribute('src', await this.encodeImage(info.filePath, vault));
    }
    return clone.innerHTML;
  }
  /** Freeze local bytes alongside the note, before publishing a ready preview. */
  async snapshotImages(vault: Vault): Promise<void> {
    await Promise.all(Array.from(this.images.values()).map(info => this.encodeImage(info.filePath, vault)));
  }
  private encodeImage(path: string, vault: Vault): Promise<string> {
    const existing = this.encodedImages.get(path);
    if (existing) return existing;
    const encoded = (async () => {
      const file = vault.getFileByPath(path);
      if (!file) throw new Error('图片文件不存在：' + path);
      const bytes = new Uint8Array(await vault.readBinary(file));
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      const mime = imageMimes[file.extension.toLowerCase()];
      if (!mime) throw new Error('不支持内嵌图片格式：' + file.extension);
      return `data:${mime};base64,${btoa(binary)}`;
    })();
    this.encodedImages.set(path, encoded);
    // Failed reads can be retried by an explicit refresh or a new snapshot.
    void encoded.catch(() => { if (this.encodedImages.get(path) === encoded) this.encodedImages.delete(path); });
    return encoded;
  }
  replaceImages(_root: HTMLElement): void { /* No uploaded URLs in the local adapter. */ }
  async uploadLocalImage(_token: string, _vault: Vault, _type = ''): Promise<never> { return this.uploadUnavailable(); }
  async uploadRemoteImage(_root: HTMLElement, _token: string, _type = ''): Promise<never> { return this.uploadUnavailable(); }
  async uploadImageFromUrl(_url: string, _token: string, _type = ''): Promise<LegacyUploadResult> { return this.uploadUnavailable(); }
  async uploadToOSS(_root: HTMLElement, _key: string, _vault: Vault): Promise<never> { return this.uploadUnavailable(); }
  private uploadUnavailable(): never { throw new Error('OBridge 当前阶段仅提供本地输出，尚未接入上传服务。'); }
}
