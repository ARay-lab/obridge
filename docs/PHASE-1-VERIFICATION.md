# 第一阶段验证与交接

日期：2026-10-23。TaskDock：OBR-1。

## 已实现

- 插件 ID `obridge`、名称 `OBridge`、版本 `0.1.0`，桌面端优先。
- `src/core` 改为本仓库公开维护的 TypeScript 文件；移除私有 Git 子模块。
- 独立预览视图、命令、本地设置；不自动迁移原插件配置。
- 基础 Markdown/GFM、代码高亮/行号、Callout、Wiki 链接、图片尺寸、笔记/标题/块嵌入。
- 本地 CSS 内联、独立 LESS 编译、富文本复制与 HTML 导出；本地图片导出为 data URI。
- 默认预览不请求作者授权、公告或统计。旧上传/云工作流适配器明确报告未启用。
- 原有高级 UI、分页图片、图像背景及发布源码保留，等待后续阶段迁移。
- CI 改用 npm ci，不取子模块、不下载上游资源、不使用 CORE_PAT。
- ZIP 打包包含版权与安装说明，固定 ZIP 时间戳并校验最终清单和 manifest。

## 已实际验证

1. `npm run typecheck`：通过，包含保留的上游 TypeScript 文件。
2. `npm test`：14/14 通过。
3. `npm run package`：生产构建和最终 ZIP 读回通过。
4. 将源码复制到不含 `.git`、`node_modules`、`main.js` 或私有资源的临时目录，执行 `npm ci --no-audit --no-fund && npm test && npm run package`：全部通过。
5. 独立源码副本与工作区生成的 ZIP 逐字节相同。
6. ZIP CRC 检查通过；六个文件与输入逐字节一致；manifest 为 obridge/OBridge/0.1.0。
7. `git diff --check`：通过。构建输出和测试缓存已忽略。

14 项回归覆盖：frontmatter、GFM/Callout/代码、中文图片与尺寸、标题嵌入边界与循环、块嵌入和相对路径、Markdown URL/属性转义、Mermaid 宿主排队、CSS 层叠与伪元素、本地 LESS 与禁用外部获取、图片内嵌克隆、正文转换与禁用工作流、独立身份及无默认网络调用的模拟启动、样式化导出快照、异步切换笔记不覆盖新预览。

这些是 Node/jsdom/小型 Obsidian 测试宿主的结果，不能替代真实桌面 Obsidian、系统剪贴板和平台编辑器验证。REA 证据不参与构建或测试输入。

## 最终产物

- `dist/obridge-0.1.0.zip`：4080689 字节。
- SHA-256：`67d425d5a6813b203d6ec3a2d855631bf444bdf5d20882e75087409799b53d76`。
- ZIP 内目录：`obridge/`，含 main.js、manifest.json、styles.css、LICENSE、NOTICE.md、README.md。

## 待用户桌面验收

尚未安装到个人 Obsidian 仓库；未更改已安装 NoteToMP，未提交、推送、打标签或发布。

建议先在测试仓库中：

1. 将 ZIP 中 `obridge` 目录放入 `.obsidian/plugins/`，在社区插件中启用 OBridge。
2. 用命令面板「OBridge：打开本地预览」查看一篇含中文、表格、代码、Callout 和本地图片的 Markdown。
3. 切换笔记并修改内容，检查预览更新；在设置中切换代码行号、默认主题或 CSS/LESS 笔记。
4. 导出 HTML，在浏览器中检查排版和本地图片；复制富文本到目标编辑器，单独检查图片与样式。
5. 与 NoteToMP 并存时确认设置和命令互不混淆；OBridge 不读取其账号配置。

## 仍属后续阶段

- 公式本地 SVG、小部件及专家 YAML 映射、本地图片背景设置、完整脚注。
- Mermaid/Excalidraw 实机渲染与本地转图导出；当前图表导出会明确提示后续接入。
- 小红书分页卡片与四平台精细输出、各平台实际粘贴验收。
- 本次 CSS 内联不把 @media、@supports 等条件规则视为无条件规则；LESS 暂不允许 @import/@plugin。
- 外部图片仍保留外部 URL；HTML 离线可携带本地图片，不保证外链图片离线可用。
- 移动端与自动发布不在本阶段。

后续应基于这些边界扩展已保留的实现，不能把第一阶段基线描述成原插件全部排版能力已恢复。
