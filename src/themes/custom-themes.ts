import { isThemeFilename, scopeThemeCSS } from './article-themes';

export interface CustomTheme {
  id: string;
  name: string;
  css: string;
}

export function validateCustomThemes(value: unknown): CustomTheme[] {
  if (!Array.isArray(value)) throw new Error('主题定义必须是列表。');
  const ids = new Set<string>();
  return value.map((entry: Partial<CustomTheme> | null) => {
    if (!entry || typeof entry.id !== 'string' || !entry.id.startsWith('css:') ||
        entry.id !== entry.id.toLowerCase() || !isThemeFilename(entry.id.slice(4)) ||
        typeof entry.name !== 'string' || !entry.name.trim() || typeof entry.css !== 'string') {
      throw new Error('主题须包含有效的 css: 文件 ID、名称和 CSS。');
    }
    if (ids.has(entry.id)) throw new Error('主题 ID 重复：' + entry.id);
    ids.add(entry.id);
    scopeThemeCSS(entry.css);
    return { id: entry.id, name: entry.name, css: entry.css };
  });
}

export function themeFromCSS(filename: string, css: string): CustomTheme {
  return validateCustomThemes([{ id: 'css:' + filename.toLowerCase(), name: filename.slice(0, -4), css }])[0];
}

export function exportCustomThemes(themes: CustomTheme[]): string {
  return JSON.stringify({ format: 'obridge-themes', version: 1, themes }, null, 2);
}

export function importCustomThemes(source: string): CustomTheme[] {
  const data = JSON.parse(source);
  if (data?.format !== 'obridge-themes' || data.version !== 1) throw new Error('请选择 OBridge 主题 JSON 或 CSS 文件。');
  return validateCustomThemes(data.themes);
}
