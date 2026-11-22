# OBridge

基于 [NoteToMP](https://github.com/sunbooshi/note-to-mp) 的 Obsidian 插件 fork，优先提供本地排版、预览、复制和导出，逐步适配公众号、知乎、少数派和小红书。

当前为 **0.1.34 / 自定义主题迁移版**，不是原项目全部功能的等价替代。首版桌面优先，移动端后续适配。

项目目标、当前能力、安装状态、TaskDock 阶段进度及后续工作见 [项目概况与当前状态](docs/PROJECT-STATUS.md)。

## 预览弹窗

文章无需绑定主题，可直接在预览的排版主题下拉框选择。文档属性“样式”可指定基础主题，“自定义样式笔记”可额外叠加仓库内的 CSS / LESS；留空即不添加本文样式。自定义样式失效时忽略该样式、保留可用主题，在正文上方显示原因，复制与导出仍可使用。修复路径或清空属性后刷新预览即可恢复；提示文字不会加入导出正文。

保留左侧工具栏的 OBridge 图标，点击后在当前 Obsidian 窗口内打开居中的大弹窗。命令面板的“打开预览弹窗”和笔记右键入口使用同一弹窗，不新建系统窗口或侧边栏预览面板。重复调用复用已有弹窗，按 Esc 或点击关闭按钮退出，正文在弹窗内部滚动。

弹窗宽度上限 880px（包含新增的左侧平台导航）；正文居中按公众号 677px 参考值、知乎 654px、少数派 680px 限宽（包含主题自身内边距），窄窗口自动收缩。公众号是桌面阅读宽度参考，不代表不同手机上的实际换行完全一致；知乎和少数派沿用已有桌面实测宽度。预览限宽不写入剪贴板内容，小红书卡片仍使用其自身尺寸设置。

预览默认跟随当前 Markdown 笔记，可点击“锁定当前笔记”；锁定后仍随该笔记修改刷新，解锁恢复跟随。关闭弹窗后再次打开会重新加载预览。

平台导航竖排在左侧，笔记名称、排版控件、锁定和刷新集中为顶部一行；复制与导出为右下角两个圆形悬浮按钮。移除底部状态与说明，正文独立滚动。平台切换支持上下方向键、Home 和 End。界面配色沿用 Obsidian 主题变量，文章主题与发布正文样式独立保留。

## 当前能力

- 独立 `obridge` 插件 ID、视图和设置，可与 NoteToMP 并存。
- 公开 TypeScript 核心，无私有 Git 子模块、CORE_PAT 或额外 WASM 构建输入。
- 基础 Markdown/GFM、代码高亮与行号、Callout、Wiki 链接、图片尺寸及笔记/标题/块嵌入。
- 内置 OBridge 排版主题和代码高亮，支持导入独立 CSS 主题、本地富文本复制和 HTML 导出。
- 默认入口不请求原作者的授权、公告或事件统计；远程图片仍可能由 Obsidian/浏览器加载。

知乎与少数派不读取公众号主题、自定义 CSS/LESS、基础样式或自选代码高亮。预览与复制共用标题层级、Callout、脚注、高亮转加粗和任务标记的结构转换；少数派表格回退为带列名的列表。复制去除作者 CSS，由目标平台排版。正文样式依据当前公开页面测量重建，少数派另用独立获取的真实正文 CSS 对照测试；已用原创测试草稿验证两站富文本粘贴与桌面预览的基础元素，未验证公式、图表、图片上传、移动端或全部组合，详见[验证记录](docs/PLATFORM-PREVIEW-VERIFICATION.md)。

## CSS 排版主题

OBridge 内置「清简」「纸页」「墨蓝」。在 **设置 → OBridge → 自定义主题** 中导入 CSS 或 OBridge 主题 JSON、编辑名称和 CSS，或导出当前主题及全部主题。自定义主题和自定义小部件保存在插件的 `data.json` 中，各自有独立的导入导出。

升级后选择 **扫描旧主题 → 应用迁移**，从 `.obsidian/obridge-theme-folder.json` 指定的目录导入。迁移保留原始 CSS、源文件和 `css:文件名.css` ID，写入前备份插件设置并在保存后回读校验。相同 CSS 跳过，同 ID 且 CSS 不同的主题需选定保留版本。

主题使用普通 CSS 规则，自动限制在文章内。可以用 `.note-to-mp` 设置整篇正文，也可以直接写元素选择器。主题叠加在「清简」基础排版上。请展开嵌套规则，将样式写在同一个文件中。

```css
.note-to-mp { background-color: #fbf7ef; color: #312921; }
h2 { color: #79462f; }
blockquote { border-left-color: #a26b49; }
```

已有的 `样式`、专家设置映射字段和默认主题继续使用旧 ID。旧 `自定义样式笔记` 路径仍可加载；路径失效时，公众号预览会显示原引用并回退到可用主题，正文仍可复制和导出。

预览区已接回主题/高亮/行号控制、公众号/知乎/少数派/小红书输出入口，以及原本地卡片的尺寸、分页、字体、背景与 PNG 导出。少数派另提供原始 Markdown 复制，该入口由站内重新解析，与本页转换后的预览可能不同；小红书可切换正文和卡片。主题和高亮资源直接随 OBridge 安装包提供，删除原插件后仍可独立使用，不读取原插件账号配置。基础脚注已迁移；公式 SVG 与本地小部件已接入；逐图背景设置和四平台细化仍在后续阶段；平台标签不代表真实平台兼容性已验收。剪贴板中的本地图片能否保留，需要在各平台编辑器单独验收。HTML 导出内嵌本地图片，外部图片 URL 保持外部，不隐式下载或上传。

Mermaid 与 Excalidraw 已接通宿主渲染结果到本地 PNG 快照的链路，复制、HTML 和卡片使用同一张快照；嵌入图表按所在笔记解析路径。Excalidraw 需要已启用的宿主插件提供 SVG／图片，不包含独立的 Excalidraw 渲染引擎。加载、转图失败会明确提示并阻止不完整输出。已在 Obsidian 1.14.5 验证 Mermaid、子目录 Excalidraw、三图富文本复制、HTML 原生保存及 1500×3120 卡片 PNG；四平台站内图表粘贴仍待验收，详见[实机验证记录](docs/DIAGRAM-RUNTIME-VERIFICATION.md)。

0.1.12 补充画布单边与总像素预算、嵌入笔记内分隔线分页、分页图片保持完整、固定本地图片快照，以及块 ID 隐藏。多页／分隔线模式会等比缩小过高图片以便单页容纳，单张长图沿用原排版。该轮本地样例已由用户验收通过；平台验收单列；见[验收清单](docs/BOUNDARY-ACCEPTANCE.md)。独立样例包 `dist/obridge-0.1.12-acceptance.zip` 可解压到测试仓库，0.1.12 已安装且配置保留。

0.1.13 新增随包 LaTeX/AsciiMath SVG、静态行内/块 SVG、七种本地小部件与选择预览插入命令，以及专家 YAML 的标题/代码/Callout 和按篇样式映射。未知旧 ID 和无效配置明确报错，不请求远程模板。使用方式与边界见 [OBR-3 验收说明](docs/OBR3-ACCEPTANCE.md)。`npm run package:obr3-acceptance` 生成独立原创样例包；0.1.13 验收修正版已安装；代表性 Obsidian 实测与问题修复见 [实机记录](docs/OBR3-RUNTIME-VERIFICATION.md)，平台站内兼容性单列。

小部件入口现在展示分类预览目录，每个组件可直接使用、复制或收藏；插入后在笔记中编辑内容。组件标记统一为 `[#obridge-heading]` 等 `obridge-` 前缀，不兼容旧 `local-` 标记。详见 [小部件目录说明](docs/WIDGET-GALLERY.md)。

## 自定义小部件

设置中的“自定义小部件”支持新增、编辑、复制、保存、删除、实时预览和 JSON 导入导出；保存后可在笔记小部件目录中使用、复制和收藏。组件使用固定结构与局部 CSS 内联，专家 YAML 可映射已保存 ID。更改样式影响刷新后的同 ID 引用，不自动改写笔记；知乎/少数派仍使用平台排版。详见[使用说明](docs/CUSTOM-WIDGETS.md)。

## PicGo Core 图床

支持复用本机 PicGo Core 配置。Core、Node 和配置路径仅保存在当前设备的 Obsidian 本机存储，按仓库隔离，不随 data.json 同步。先在设置中检查这三个路径，在设置中开启“复制时上传图片”，再在预览中复制整篇。本地图片、SVG 公式及图表将通过 Core 上传，全部成功后才写入剪贴板；支持缓存、进度与取消。预览、HTML 和卡片导出不自动上传。需要用户已配置实际图床；真实平台粘贴仍待验收，详见 [使用与验证边界](docs/PICGO-CORE.md)。

## 构建和检查

需要 Node.js 22 与 npm。

```sh
npm ci
npm test
npm run package
npm run package:obr3-acceptance
```

产物为 `dist/obridge-0.1.30.zip` 和 `dist/SHA256SUMS.txt`。解压后的 `obridge` 目录包含 `main.js`、`manifest.json`、`styles.css` 和说明文件，可手动放入测试仓库的 `.obsidian/plugins/` 后在 Obsidian 中启用。安装时保留 OBridge 自己的 data.json；不依赖或自动读取其他插件的配置。

`npm run dev` 用于开发监听；`npm run typecheck` 用于类型检查；`npm run build` 只构建。

## 阶段规划与证据

见 [阶段规划](docs/ROADMAP.md)、[REA 检查结论](docs/REA-FINDINGS.md) 及 [来源说明](NOTICE.md)。构建和测试通过不等于 Obsidian UI、系统剪贴板或平台粘贴已验收。

原项目的能力说明保留于 [上游 README](docs/UPSTREAM-README.md)，其中会员、服务器、下载和自动发布说明不代表 OBridge 当前支持。

## License

MIT；保留 NoteToMP 原版权与授权声明，详见 [LICENSE](LICENSE) 和 [NOTICE.md](NOTICE.md)。

公众号固定刊头与互动引导可用成对的 `<!-- obridge:wechat-only -->` / `<!-- /obridge:wechat-only -->` 独立行标记。知乎、少数派预览和复制会排除标记区块，少数派原始 Markdown 复制同样过滤；正文正常配图保留。详见 [公众号专用区块](docs/WECHAT-ONLY-CONTENT.md)。
