# OBridge staged delivery

TaskDock project: `obridge`. The user approved this scope on 2026-10-23.

Current implementation and acceptance status: [项目概况与当前状态](PROJECT-STATUS.md) (0.1.30, 2026-11-01). The table below defines stage scope, not completion status.

| Task | Stage | Acceptance |
| --- | --- | --- |
| OBR-1 | Independent build and OBridge identity | Public local core; desktop manifest; no private submodule / CORE_PAT; locked install, tests, fresh-source build, verified installation ZIP |
| OBR-2 | Local formatting, embeds, images and diagrams | Note/image path fixtures, code, Callout, footnotes, Mermaid and local Excalidraw export; cycles and errors handled |
| OBR-3 | Local formulas, widgets and expert settings | LaTeX/AsciiMath SVG; local/custom widget management, scoped CSS, JSON import/export and YAML mappings; unknown IDs visible |
| OBR-4 | Image backgrounds, resources and service separation | Local background panel, watermark and image processing; bundled resources; no default author service calls |
| OBR-5 | Platform adaptation and outputs | WeChat, Zhihu, SSPAI, Xiaohongshu; both Xiaohongshu text and cards; clipboard, HTML and paginated PNG |
| OBR-7 | Stage 2 UI follow-up | Restore local platform tabs, live themes/highlights, original card controls and PNG export, self-contained bundled CSS resources; preserve installed config |
| OBR-6 | Desktop acceptance and delivery | Real Obsidian and platform paste checks; artifact hashes and supported-feature matrix |

Current delivery: content-based image upload filenames and cache refresh under OBR-5 (0.1.32); custom widget management remains available. Real-host/platform acceptance and PicGo image-hosting validation remain deferred per user direction; OBR-4 is still deferred.

Desktop first. Mobile and automated publishing are later work. Preserve the
existing local formatting implementation wherever practical. A build or unit
test pass is not acceptance of the Obsidian UI or a platform editor.

## Historical phase 1 boundaries

The default entry point is a local preview. Existing upstream platform UI,
pagination, image background and publishing source remains for staged migration,
but is not advertised as available from that entry point yet.

These are the initial delivery boundaries. Later UI restoration and the 0.1.5
platform work have restored additional entry points and basic footnotes; refer
to the current status document instead of treating this section as today's
feature inventory.

The initial public core supports Markdown/GFM, code highlighting and line
numbers, basic Callout, Wiki links and image sizing, note/heading/block embeds,
CSS inlining and self-contained Less. Formula SVG, widget catalogs, complete
footnote behavior, diagram export and platform-specific output require the
later tasks. Unavailable upload and workflow contracts fail explicitly.

The internal `.note-to-mp` article CSS namespace is retained for compatibility
with existing themes; plugin ID, workspace view and commands are independent.
