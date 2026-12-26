import type { App } from 'obsidian';
import type { LocalRender } from './local-render';
import { NMPSettings } from './settings';
import { usePluginStore } from './store/PluginStore';
import { stripFrontmatter } from './core/markdown/source';
import { filterWechatOnlyContent } from './core/markdown/platform-content';
import { createPicGoUploader } from './picgo-core';
import { uploadArticleImages, checkCancelled, UploadCache } from './image-upload';

export function originalMarkdown(source: string): string {
  return filterWechatOnlyContent(stripFrontmatter(source), 'sspai');
}

/** Prepare both clipboard formats before either the preview or the CLI writes them. */
export async function richClipboard(app: App, render: LocalRender, container: HTMLElement,
  signal: AbortSignal, upload: boolean, progress?: (message: string) => void) {
  const document = container.ownerDocument;
  const article = container.querySelector<HTMLElement>('.obridge-article');
  if (!article) throw new Error('没有可复制的内容。');
  const text = article.innerText ?? article.textContent ?? '';
  let transformImages: ((html: string) => Promise<string>) | undefined;
  if (upload) {
    progress?.('正在准备 PicGo Core…');
    const uploader = await createPicGoUploader({ ...NMPSettings.getInstance().picgo });
    checkCancelled(signal);
    const plugin = usePluginStore.getState().plugin;
    const cachePath = `${app.vault.configDir}/plugins/${plugin.manifest.id}/upload-cache.json`;
    let cache: UploadCache = {};
    if (await app.vault.adapter.exists(cachePath)) {
      try {
        const saved = JSON.parse(await app.vault.adapter.read(cachePath));
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
          for (const [key, value] of Object.entries(saved)) if (/^[a-f0-9]{64}$/.test(key) && typeof value === 'string') cache[key] = value;
        }
      } catch { /* A corrupt cache does not block a fresh upload. */ }
    }
    transformImages = html => uploadArticleImages(html, document, uploader, cache, {
      signal,
      progress: (done, total) => progress?.(`上传图片 ${done} / ${total}`),
      saveCache: async () => {
        const entries = Object.entries(cache).slice(-2000);
        await app.vault.adapter.write(cachePath, JSON.stringify(Object.fromEntries(entries)));
      },
    });
  }
  const html = await render.output(container, 'clipboard', transformImages);
  checkCancelled(signal);
  return { html, text };
}
