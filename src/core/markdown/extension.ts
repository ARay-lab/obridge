import type { TFile } from 'obsidian';

/** Boundary between the local parser and the existing preview renderers. */
export interface MDRendererCallback {
  note: TFile | null;
  cacheElement(category: string, id: string, data: string, sourcePath?: string): void;
  cacheImage(resourceUrl: string, filePath: string): void;
  isWechat(): boolean;
}
