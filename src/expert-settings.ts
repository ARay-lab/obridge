/*
 * Copyright (c) 2024-2025 Sun Booshi
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { parseYaml } from "obsidian";
import { requireWidget } from "./local-widgets";

export interface ExpertSettings {
  render?: Partial<Record<'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'code', string>> & { callout?: Record<string, string> },
  frontmatter: {
    title: string;
    author: string;
    digest: string;
    content_source_url: string;
    cover: string;
    thumb_media_id: string
    need_open_comment: string;
    only_fans_can_comment: string;
    appid: string;
    theme: string;
    highlight: string;
    crop: string;
    css: string;
    disable_image_background: string;
  }
}

export const defaultExpertSettings: ExpertSettings = {
  render: undefined,
  frontmatter: {
    title: '标题',
    author: '作者',
    digest: '摘要',
    content_source_url: '原文地址',
    cover: '封面',
    thumb_media_id: '封面素材ID',
    need_open_comment: '打开评论',
    only_fans_can_comment: '仅粉丝可评论',
    appid: '公众号',
    theme: '样式',
    highlight: '代码高亮',
    crop: '封面裁剪',
    css: '自定义样式笔记',
    disable_image_background: '禁用图片背景',
  }
};

function mapping(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(path + ' 必须是 YAML 映射。');
  return value as Record<string, unknown>;
}

export function expertSettingsFromString(content: string): ExpertSettings {
  const fenced = /^\s*```(?:yaml|yml)\s*\n([\s\S]*?)\n```\s*$/i.exec(content);
  let parsed: Record<string, unknown>;
  try { parsed = mapping(parseYaml(fenced ? fenced[1] : content), '专家设置'); }
  catch (error) { throw new Error('专家设置解析失败：' + (error as Error).message); }
  for (const key of Object.keys(parsed)) if (!['render', 'frontmatter'].includes(key)) throw new Error('未知专家设置字段：' + key);
  const result: ExpertSettings = { frontmatter: { ...defaultExpertSettings.frontmatter } };
  if (parsed.render !== undefined) {
    const render = mapping(parsed.render, 'render');
    result.render = {};
    for (const [key, value] of Object.entries(render)) {
      if (key === 'callout') {
        const callouts: Record<string, string> = Object.create(null);
        for (const [type, id] of Object.entries(mapping(value, 'render.callout'))) {
          if (!/^[a-z][a-z0-9-]*$/.test(type)) throw new Error('Callout 类型无效：' + type);
          callouts[type] = requireWidget(id);
        }
        result.render.callout = callouts;
      } else if (/^(h[1-6]|code)$/.test(key)) {
        (result.render as Record<string, unknown>)[key] = requireWidget(value);
      } else throw new Error('未知渲染映射：' + key);
    }
  }
  if (parsed.frontmatter !== undefined) {
    for (const [key, value] of Object.entries(mapping(parsed.frontmatter, 'frontmatter'))) {
      if (!Object.prototype.hasOwnProperty.call(defaultExpertSettings.frontmatter, key)) throw new Error('未知文档属性映射：' + key);
      if (typeof value !== 'string' || !value.trim() || value.length > 100) throw new Error('文档属性名称必须是非空文字：' + key);
      (result.frontmatter as unknown as Record<string, string>)[key] = value;
    }
  }
  return result;
}
