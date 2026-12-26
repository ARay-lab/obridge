import { parseYaml } from 'obsidian';

export function noteProperties(source: string): Record<string, unknown> {
  const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
  const metadata = frontmatter ? parseYaml(frontmatter[1]) : {};
  if (metadata !== null && (typeof metadata !== 'object' || Array.isArray(metadata))) throw new Error('文档属性必须是 YAML 映射。');
  return metadata ?? {};
}

/** Remove only a complete YAML frontmatter block at the start of a note. */
export function stripFrontmatter(source: string): string {
  return source.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
}

export function escapeHTML(value: string): string {
  return value.replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]!));
}

export function safeURL(value: string): string {
  const normalized = value.replace(/[\u0000-\u0020\u007f]/g, '');
  if (/^(?:javascript|vbscript|file):/i.test(normalized)) return '';
  if (/^data:/i.test(normalized) && !/^data:image\/(?:png|jpeg|gif|webp|svg\+xml);/i.test(normalized)) return '';
  return value;
}
