import type { App, FileSystemAdapter } from 'obsidian';
import { statSync } from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { PicGoSettings } from './picgo-core';

const fields = ['executable', 'node', 'config'] as const;
const emptyPaths = (): PicGoSettings => ({ executable: '', node: '', config: '' });
const storageKey = (vault: string) => 'obridge-picgo-paths-v1:' + encodeURIComponent(vault);

export function picGoVaultScope(app: App): string {
  const adapter = app.vault.adapter as FileSystemAdapter;
  return adapter.getBasePath?.() || app.vault.getName?.() || 'default';
}

function parsePaths(value: unknown): PicGoSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('本机图床路径格式错误，请重新填写。');
  const result = emptyPaths();
  for (const field of fields) {
    const entry = (value as Record<string, unknown>)[field];
    if (typeof entry !== 'string') throw new Error('本机图床路径格式错误，请重新填写。');
    result[field] = entry.trim();
  }
  return result;
}

function usableLegacyPath(value: string): boolean {
  const expanded = value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value;
  if (!path.isAbsolute(expanded)) return false;
  try { return statSync(expanded).isFile(); } catch { return false; }
}

/** Browser storage belongs to this Obsidian installation, outside the synced vault. */
export function loadDevicePicGoSettings(vault: string, legacy: unknown, storage: Pick<Storage, 'getItem' | 'setItem'> = window.localStorage): PicGoSettings {
  const saved = storage.getItem(storageKey(vault));
  if (saved !== null) return parsePaths(JSON.parse(saved));
  const result = emptyPaths();
  if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
    for (const field of fields) {
      const value = (legacy as Record<string, unknown>)[field];
      if (typeof value === 'string' && usableLegacyPath(value.trim())) result[field] = value.trim();
    }
  }
  // Record even empty paths, so later sync cannot re-import another device's paths.
  saveDevicePicGoSettings(vault, result, storage);
  return result;
}

export function saveDevicePicGoSettings(vault: string, value: PicGoSettings, storage: Pick<Storage, 'setItem'> = window.localStorage): void {
  try { storage.setItem(storageKey(vault), JSON.stringify(parsePaths(value))); }
  catch { throw new Error('无法保存本机图床路径，请检查 Obsidian 本机存储后重试。'); }
}
