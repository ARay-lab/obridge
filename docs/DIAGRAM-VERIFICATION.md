# 0.1.11 本地图表快照增量

日期：2026-10-24。对应 TaskDock OBR-2。

> 本文保留首次自动验证记录。后续真实宿主发现并修复了多项问题；当前安装、实现和交付以 [实机验证记录](DIAGRAM-RUNTIME-VERIFICATION.md) 为准。本次推进图表导出子范围，不代表阶段 2 全量验收。

## 改动

- `src/diagram-snapshot.ts` 等待宿主输出 SVG／已加载图片（默认最多 5 秒），冻结计算样式，在所属 document 内挂载临时节点并复用已有 html-to-image 转为 2 倍 PNG；成功、异常或取消后清理临时节点。字体使用宿主现有字体，关闭字体文件自动获取；图中外部资源 URL 明确拒绝。
- `src/local-render.ts` 保存同一图片用于预览、富文本复制、HTML 和卡片 fragment，不在复制时重新渲染图表。失败时保留可用宿主内容并记录诊断，不静默输出缺图结果；dispose 清理缓存，取消中的结果不回填。
- 解析器回调增加可选 sourcePath，嵌入笔记中的 Mermaid／Excalidraw 按嵌入源笔记路径渲染。
- 没有新增依赖，不调用作者渲染服务，不包含独立 Excalidraw 引擎。Excalidraw 需要启用宿主插件并提供 SVG／图片；未输出图形或语法错误时明确报错。

## 本轮验证

- `npm test`：36/36 通过。新增用例覆盖异步 SVG、缺图、外部资源、缺尺寸、转图异常、图片固有尺寸、关闭期间取消、嵌入源路径、四平台导出快照一致性及原预览不变。
- `npm run package`：含 TypeScript 检查和生产构建通过；打包工具核对 ZIP 文件清单及 manifest。另逐文件校验最终 ZIP 与本地构建／资源字节。
- `git diff --check` 通过。
- Ego Lite 中使用本地产生的原创 SVG，经实际 captureDiagram 和实际 html-to-image 生成 640×320 PNG，57984 个像素具有非零 alpha；源 SVG 不变，临时节点为零。最终 PNG 已读回查看，包含中文、箭头、圆角和颜色。成品：`dist/verification/diagrams/diagram.png`。浏览器空间已关闭。
- 浏览器截图接口 Page.captureScreenshot 超时，未将页面截图作为证据；上项 PNG 来自实际转图结果，已单独保存。Ego Lite 提示可更新，本轮未升级。

## 验证边界

单元集成测试使用 MarkdownRenderer 与 PNG 转图替身，不能证明真实 Mermaid 或 Excalidraw 插件已接通。Chromium 烟测验证实际 PNG 转图，但使用原创 SVG，并非 Obsidian 宿主输出。

尚未验证：真实 Obsidian 中的 Mermaid／Excalidraw、延迟可见性触发的 Excalidraw 渲染、复杂图中的字体／外部资源、平台图表粘贴及保存后效果、图表卡片分页最终 PNG、Windows。外部图片不会由该转图链路隐式下载；宿主渲染阶段自身的行为由对应插件决定。

下一步用原创测试笔记，在真实 Obsidian 中测试 Mermaid、同目录和嵌入子目录 Excalidraw、错误语法及关闭重开；分别检查 HTML 内嵌图片和卡片 PNG，再做目标平台仅保存草稿验收。不要使用用户私人笔记作为上传素材。

## 本地交付

- 源码／包：0.1.11；现有 Obsidian 安装清单只读核对为 0.1.10，本轮未替换安装文件。
- `dist/obridge-0.1.11.zip`：112 文件、4585062 字节。
- SHA256：`c36e85f4022262a05a0e3d4edfdcf6499a03c524b0c59dd4b15363a15ae7ee10`。
- 用户笔记与 data.json 未修改；未提交 Git、推送或发布。安装包与 PNG 仅本地保存，TaskDock 仅记录文字结果。
