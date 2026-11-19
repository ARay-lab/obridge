# 小红书卡片设置滚动修复

日期：2026-10-25。版本：0.1.16。任务：OBR-7。

## 问题与修改

用户截图反馈：正文往下滚动时，卡片排版设置跟着文章移动，面板下部无法稳定操作。旧面板在卡片组件内部绝对定位，组件又位于 LocalPreview 的可滚动 Viewport 中，定位随该滚动区域移动。

LocalPreview 在稳定的 Content 中增加 Viewport 的同级 SettingsLayer；MdToImageConverter 将设置及遮罩 portal 到该层。设置自身维持 overflow-y:auto 并阻止滚动链向外传播；独立样式容器保留已有控件、明暗主题及响应式外观。原独立卡片组件不传该host时仍可在自身mainContent内使用。

保留齿轮展开、关闭按钮、点击面板外关闭、焦点回到齿轮；增加Escape关闭（已被子控件处理的Escape不重复处理）。关闭状态inert。卡片HTML、渲染缩放、分页、测量容器与PNG导出规则不改。

## 验证

- 75项回归通过；增强现有UI回归，检查面板不在正文滚动区、portal归属、展开/关闭/inert、Escape与焦点恢复。
- 类型检查、生产打包、ZIP完整性与逐文件校验。
- Browser插件/skill未在本会话提供，使用已有Playwright和本机Chrome。仅127.0.0.1测试宿主，使用实际预览React组件/源码CSS和原创长文；Obsidian API和Node上传模块使用测试替身，没有访问用户笔记、图床或外部网站。
- 桌面1200×900：正文实际滚动500px，面板前后矩形均为 x810、y147、宽340、高705，位置变化0px。
- 设置内部实际滚动300px；Escape关闭后焦点返回齿轮；重新打开正常。
- 窄窗口560×760：面板x170、y187、宽340、高525，完整处于视口内。
- 测试页无pageerror。截图和几何结果在本地dist/verification/card-settings-scroll/，不上传TaskDock。

这些是浏览器测试宿主证据，不等同于真实Obsidian验收。未重新导出PNG或测试图床；卡片输出逻辑未改，仍需用户重载后确认宿主内效果。

## 安装

0.1.16已完整备份后安装，113个发布文件与ZIP逐字节一致；data.json及所有非发布文件未变。记录dist/installation-0.1.16.json，备份dist/backups/obridge-before-0.1.16-20261025-003113。ZIP SHA256 fbab8b9b5128f6fb0b459e3e8ced2ed93f10a50b72aa03ddeb68e92a644645ee。用户需停用/启用OBridge加载新版，本轮没有操作宿主重载。
