/** Built-in definitions stay independent of settings and custom widget validation. */
export const localWidgets = [
  { id: 'obridge-heading', name: '强调标题', description: '左侧色线与标题', title: '章节标题', body: '' },
  { id: 'obridge-note', name: '提示卡片', description: '带标题的正文提示', title: '提示', body: '在这里填写提示内容。' },
  { id: 'obridge-warning', name: '注意卡片', description: '需要留意的内容', title: '注意', body: '在这里填写注意事项。' },
  { id: 'obridge-quote', name: '引用卡片', description: '引用与补充说明', title: '摘录', body: '在这里填写引用内容。' },
  { id: 'obridge-card', name: '推荐卡片', description: '正文、链接与本地图片', title: '推荐阅读', body: '[文章标题](https://example.com)\n\n内容简介。' },
  { id: 'obridge-divider', name: '分隔标题', description: '带文字的分隔', title: '下一节', body: '' },
  { id: 'obridge-code', name: '代码卡片', description: '包裹普通代码块', title: '示例代码', body: '```js\nconst message = "你好";\n```' },
] as const;
