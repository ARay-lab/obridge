import { App, TFile, sanitizeHTMLToDom } from 'obsidian';
import { CustomWidget, defaultWidgetCSS, validateCustomWidgets, exportCustomWidgets, importCustomWidgets } from './custom-widgets';
import { NMPSettings } from './settings';
import { MarkedParser } from './core/markdown/parser';
import { renderCustomWidget } from './local-widgets';
import './custom-widget-manager.css';

let managerSequence = 0;

/** Local settings UI. Drafts never enter the live registry before an explicit save. */
export class CustomWidgetManager {
  private settings = NMPSettings.getInstance();
  private fields = new Map<keyof CustomWidget, HTMLInputElement | HTMLTextAreaElement>();
  private current: string | null = null;
  private baseline = '';
  private busy = false;
  private disposed = false;
  private revision = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private status: HTMLElement;
  private list: HTMLElement;
  private preview: HTMLElement;
  private confirmation: HTMLElement;
  private editor: HTMLFieldSetElement;
  private libraryToolbar: HTMLElement;
  private workspaceHeader: HTMLElement;
  private workspace: HTMLElement;
  private workspaceTitle: HTMLElement;
  private libraryCount: HTMLElement;
  private selectView: (index: number) => void = () => {};
  private activeView = 0;
  private transferControls: HTMLElement;
  private transferDisclosure: HTMLDetailsElement;

  constructor(private app: App, private root: HTMLElement, private plugin: { saveSettings(): Promise<void> }) {
    root.classList.add('obridge-custom-manager');
    const toolbar = this.element('div', 'obridge-custom-toolbar obridge-custom-main-toolbar'); root.append(toolbar);
    this.libraryToolbar = toolbar;
    const libraryTitle = this.element('div', 'obridge-custom-library-title');
    const heading = this.element('h3'); heading.textContent = '我的小部件';
    this.libraryCount = this.element('span', 'obridge-custom-count');
    libraryTitle.append(heading, this.libraryCount); toolbar.append(libraryTitle);
    const libraryActions = this.element('div', 'obridge-custom-library-actions'); toolbar.append(libraryActions);
    this.button(libraryActions, '新增小部件', () => this.switchDraft(() => this.load(this.fresh(), true))).classList.add('mod-cta');
    this.workspaceHeader = this.element('div', 'obridge-custom-workspace-header'); root.append(this.workspaceHeader);
    this.button(this.workspaceHeader, '返回组件库', () => this.switchDraft(() => this.showLibrary(true)));
    this.workspaceTitle = this.element('h3'); this.workspaceHeader.append(this.workspaceTitle);
    const viewTabs = this.element('div', 'obridge-custom-view-tabs');
    viewTabs.setAttribute('role', 'tablist'); viewTabs.setAttribute('aria-label', '组件编辑视图');
    const transferPanel = this.element('details', 'obridge-custom-transfer-panel') as HTMLDetailsElement;
    this.transferDisclosure = transferPanel;
    const transferSummary = this.element('summary'); transferSummary.textContent = '导入 / 导出';
    const transfer = this.element('div', 'obridge-custom-transfer');
    this.transferControls = transfer;
    transfer.id = `obridge-widget-transfer-${++managerSequence}`;
    transfer.hidden = true; transfer.setAttribute('role', 'region'); transfer.setAttribute('aria-label', '小部件导入与导出');
    transferSummary.setAttribute('aria-controls', transfer.id); transferSummary.setAttribute('aria-expanded', 'false');
    transferPanel.append(transferSummary); libraryActions.append(transferPanel);
    // The disclosure trigger stays in the header; its expanding content must not
    // participate in the header's flex sizing or force sibling actions to wrap.
    toolbar.after(transfer);
    transferPanel.addEventListener('toggle', () => {
      transfer.hidden = !transferPanel.open || this.libraryToolbar.hidden;
      transferSummary.setAttribute('aria-expanded', String(!transfer.hidden));
    });
    this.button(transfer, '导出 JSON', () => {
      const data = this.settings.customWidgetsError
        ? JSON.stringify({ format: 'obridge-widgets', version: 1, widgets: this.settings.customWidgetsRaw }, null, 2)
        : exportCustomWidgets(this.settings.customWidgets);
      this.download(data);
      this.message('已导出已保存的定义；未保存的编辑不包含在导出中。');
    });
    const upload = this.element('input') as HTMLInputElement;
    upload.type = 'file'; upload.accept = '.json,application/json'; upload.hidden = true;
    upload.setAttribute('aria-label', '导入小部件 JSON 文件'); toolbar.append(upload);
    this.button(transfer, '导入 JSON', () => upload.click());
    const conflictLabel = this.element('label'); conflictLabel.textContent = '同 ID 冲突';
    const conflict = this.element('select') as HTMLSelectElement;
    conflict.setAttribute('aria-label', '导入冲突处理');
    for (const [value, label] of [['reject', '停止并提示'], ['skip', '跳过同 ID'], ['replace', '替换同 ID']]) {
      const option = this.element('option') as HTMLOptionElement; option.value = value; option.textContent = label; conflict.append(option);
    }
    conflictLabel.append(conflict); transfer.append(conflictLabel);
    upload.addEventListener('change', async () => {
      const file = upload.files?.[0]; upload.value = '';
      if (!file || this.busy) return;
      try {
        if (file.size > 32000000) throw new Error('导入文件不能超过 32 MB。');
        const source = await file.text();
        if (this.disposed) return;
        const mode = conflict.value as 'reject' | 'skip' | 'replace';
        // Parse and detect conflicts before prompting or mutating the registry.
        importCustomWidgets(source, this.settings.customWidgets, mode);
        const apply = async () => {
          const next = importCustomWidgets(source, this.settings.customWidgets, mode);
          await this.persist(next);
          this.load(next[0] ?? this.fresh()); this.showLibrary(); this.message('已导入并保存小部件定义。');
        };
        this.switchDraft(() => {
          if (mode === 'replace' || this.settings.customWidgetsError) this.confirm('导入将替换同 ID 定义，已有笔记刷新后会采用新样式。是否继续？', apply);
          else void this.run(apply);
        });
      } catch (error) { this.message((error as Error).message, true); }
    });
    this.status = this.element('p', 'obridge-custom-status'); this.status.setAttribute('role', 'status'); root.append(this.status);
    this.confirmation = this.element('div', 'obridge-custom-confirm'); this.confirmation.hidden = true; root.append(this.confirmation);
    this.list = this.element('section', 'obridge-custom-list'); this.list.setAttribute('aria-label', '已保存的自定义小部件'); root.append(this.list);
    const layout = this.element('div', 'obridge-custom-layout'); this.workspace = layout; root.append(layout);
    layout.append(viewTabs);
    const form = this.element('form', 'obridge-custom-editor') as HTMLFormElement; layout.append(form);
    this.editor = this.element('fieldset') as HTMLFieldSetElement; form.append(this.editor);
    const legend = this.element('legend'); legend.textContent = '组件定义'; this.editor.append(legend);
    const inputs = this.element('div', 'obridge-custom-fields'); this.editor.append(inputs);
    const identity = this.element('details', 'obridge-custom-identity');
    const identitySummary = this.element('summary'); identitySummary.textContent = '组件 ID 与复用规则'; identity.append(identitySummary);
    for (const [key, label, multiline] of [
      ['id', '组件 ID', false], ['name', '目录名称', false], ['title', '默认标题', false],
      ['body', '默认正文（Markdown）', true], ['css', '组件 CSS', true],
    ] as const) {
      const wrapper = this.element('label'); wrapper.textContent = label;
      wrapper.dataset.field = key;
      const input = this.element(multiline ? 'textarea' : 'input') as HTMLInputElement | HTMLTextAreaElement;
      input.setAttribute('aria-label', label); input.spellcheck = false;
      // Settings can live in another Obsidian window: global instanceof checks
      // do not recognize input elements created by that window's document.
      if (!multiline) (input as HTMLInputElement).type = 'text';
      if (key === 'body' || key === 'css') (input as HTMLTextAreaElement).rows = key === 'css' ? 6 : 4;
      input.addEventListener('input', () => this.schedulePreview());
      this.fields.set(key, input); wrapper.append(input);
      if (key === 'id') identity.append(wrapper); else inputs.append(wrapper);
    }
    const help = this.element('p', 'obridge-custom-help');
    help.textContent = 'ID 以 obridge- 开头，保存后固定。CSS 使用 .widget、.widget-title、.widget-content；支持普通规则，不支持外部资源、嵌套或定位。修改已保存定义会影响所有同 ID 引用，原笔记不改写。知乎、少数派保留内容并使用平台排版。';
    const details = this.element('details', 'obridge-custom-guide');
    const summary = this.element('summary'); summary.textContent = '样式说明与引用规则';
    details.append(summary, help); inputs.append(details);
    const identityHelp = this.element('p', 'obridge-custom-help');
    identityHelp.textContent = 'ID 保存后固定。复制定义可创建新的 ID；改样式会影响已有同 ID 引用，原笔记不会改写。';
    identity.append(identityHelp); inputs.append(identity);
    const controls = this.element('div', 'obridge-custom-toolbar'); this.editor.append(controls);
    const saveButton = this.button(controls, '保存', async () => {
      const view = this.activeView;
      const draft = validateCustomWidgets([this.draft()])[0];
      if (this.current && draft.id !== this.current) throw new Error('已保存 ID 不能直接修改，请复制为新定义。');
      if (!this.current && this.settings.customWidgets.some(widget => widget.id === draft.id)) throw new Error('ID 已存在，请使用其他 ID。');
      if (this.settings.customWidgetsError) throw new Error('现有配置无法读取，请先导出备份并通过导入替换修复。');
      const next = this.current
        ? this.settings.customWidgets.map(widget => widget.id === this.current ? draft : widget)
        : this.settings.customWidgets.concat(draft);
      await this.persist(next); this.load(draft); this.selectView(view); this.message('已保存。');
    });
    saveButton.classList.add('mod-cta');
    this.button(controls, '复制定义', () => this.switchDraft(() => {
      const source = this.draft(); this.load({ ...source, id: this.uniqueID(source.id + '-copy'), name: source.name + ' 副本' }, true);
    }));
    this.button(controls, '删除', () => {
      const id = this.current;
      if (!id) { this.message('当前是未保存的新定义，无需删除。'); return; }
      this.confirm('删除后，已有笔记及专家映射中的 ' + id + ' 将提示缺失定义，原笔记不会改写。是否删除？', async () => {
        await this.persist(this.settings.customWidgets.filter(widget => widget.id !== id), this.settings.favoriteWidgets.filter(value => value !== id));
        this.load(this.settings.customWidgets[0] ?? this.fresh()); this.showLibrary(true); this.message('已删除定义。');
      });
    }).classList.add('obridge-custom-delete');
    controls.append(saveButton);
    form.addEventListener('submit', event => event.preventDefault());
    const previewPanel = this.element('aside', 'obridge-custom-preview-panel');
    previewPanel.setAttribute('role', 'region'); previewPanel.setAttribute('aria-label', '组件样式实时预览');
    inputs.insertBefore(previewPanel, details);
    const previewLabel = this.element('h4'); previewLabel.textContent = '实时预览'; previewPanel.append(previewLabel);
    this.preview = this.element('div', 'obridge-custom-preview'); this.preview.setAttribute('aria-label', '自定义小部件实时预览'); previewPanel.append(this.preview);
    const prefix = `obridge-widget-editor-${++managerSequence}`;
    const views = [['content', '内容', form], ['style', '样式与预览', form]] as const;
    const viewButtons: HTMLButtonElement[] = [];
    const selectView = (index: number) => {
      this.activeView = index;
      form.hidden = false; previewPanel.hidden = index !== 1;
      inputs.classList.toggle('is-style-preview', index === 1);
      for (const label of Array.from(inputs.querySelectorAll<HTMLElement>(':scope > [data-field]'))) label.hidden = (label.dataset.field === 'css') !== (index === 1);
      identity.hidden = index !== 0; details.hidden = index !== 1;
      inputs.scrollTop = 0;
      views.forEach(([, , panel], i) => {
        viewButtons[i].setAttribute('aria-selected', String(i === index));
        viewButtons[i].tabIndex = i === index ? 0 : -1;
        if (index === i) panel.setAttribute('aria-labelledby', viewButtons[i].id);
      });
      if (index === 1) {
        if (this.timer) clearTimeout(this.timer);
        const revision = ++this.revision;
        this.preview.textContent = '正在更新预览…';
        void this.updatePreview(revision);
      }
    };
    this.selectView = selectView;
    views.forEach(([id, label, panel], index) => {
      const button = this.button(viewTabs, label, () => selectView(index));
      button.id = `${prefix}-${id}-tab`;
      if (!panel.id) panel.id = `${prefix}-${id}-panel`;
      button.setAttribute('role', 'tab'); button.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', button.id); panel.tabIndex = 0;
      button.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : views.length - 1)) % views.length;
        selectView(next); viewButtons[next].focus();
      });
      viewButtons.push(button);
    });
    selectView(0);
    this.preview.addEventListener('click', event => event.preventDefault());
    this.refreshList(); this.load(this.settings.customWidgets[0] ?? this.fresh());
    this.showLibrary();
    if (this.settings.customWidgetsError) this.message('自定义配置读取失败：' + this.settings.customWidgetsError + '。原始数据会随导出保留，请修复 JSON 后导入。', true);
  }

  private element(tag: string, className = ''): HTMLElement {
    const element = this.root.ownerDocument.createElement(tag); element.className = className; return element;
  }
  private button(parent: HTMLElement, label: string, action: () => void | Promise<void>): HTMLButtonElement {
    const button = this.element('button') as HTMLButtonElement; button.type = 'button'; button.textContent = label;
    button.addEventListener('click', () => { if (!this.busy && !this.disposed) void this.run(action); }); parent.append(button); return button;
  }
  private async run(action: () => void | Promise<void>): Promise<void> {
    try { await action(); } catch (error) { if (!this.disposed) this.message((error as Error).message, true); }
  }
  private message(text: string, error = false): void { this.status.textContent = text; this.status.classList.toggle('is-error', error); }
  private draft(): CustomWidget {
    return Object.fromEntries(Array.from(this.fields, ([key, field]) => [key, field.value])) as unknown as CustomWidget;
  }
  private uniqueID(base: string): string {
    const stem = /^obridge-[a-z][a-z0-9-]*$/.test(base) ? base.slice(0, 64) : 'obridge-custom';
    const used = new Set(this.settings.customWidgets.map(widget => widget.id));
    let id = stem; let number = 2; while (used.has(id)) id = stem + '-' + number++; return id;
  }
  private fresh(): CustomWidget { return { id: this.uniqueID('obridge-my-note'), name: '我的提示', title: '小提示', body: '这里填写本次使用的内容。', css: defaultWidgetCSS }; }
  private load(widget: CustomWidget, focus = false): void {
    this.current = this.settings.customWidgets.some(saved => saved.id === widget.id) ? widget.id : null;
    for (const [key, field] of this.fields) field.value = widget[key];
    (this.fields.get('id') as HTMLInputElement).readOnly = !!this.current;
    this.baseline = JSON.stringify(this.draft()); this.confirmation.hidden = true; this.schedulePreview(); this.refreshList();
    this.libraryToolbar.hidden = true; this.list.hidden = true; this.workspaceHeader.hidden = false; this.workspace.hidden = false;
    this.transferControls.hidden = true;
    this.transferDisclosure.querySelector('summary')!.setAttribute('aria-expanded', 'false');
    this.workspaceTitle.textContent = this.current ? '编辑小部件' : '新建小部件';
    this.selectView(0);
    if (focus) { this.message(''); this.fields.get('name')!.focus(); }
  }
  private showLibrary(focus = false): void {
    this.libraryToolbar.hidden = false; this.list.hidden = false;
    this.transferControls.hidden = !this.transferDisclosure.open;
    this.transferDisclosure.querySelector('summary')!.setAttribute('aria-expanded', String(!this.transferControls.hidden));
    this.workspaceHeader.hidden = true; this.workspace.hidden = true;
    this.baseline = JSON.stringify(this.draft());
    if (focus) { this.message(''); (this.list.querySelector('button') ?? this.libraryToolbar.querySelector('button'))?.focus(); }
  }
  private switchDraft(action: () => void): void {
    if (JSON.stringify(this.draft()) !== this.baseline) this.confirm('当前编辑尚未保存，继续将放弃这些编辑。', action);
    else action();
  }
  private confirm(message: string, action: () => void | Promise<void>): void {
    const previousFocus = this.root.ownerDocument.activeElement as HTMLElement | null;
    this.confirmation.replaceChildren(); this.confirmation.hidden = false;
    const text = this.element('p'); text.textContent = message; this.confirmation.append(text);
    const cancel = this.button(this.confirmation, '取消', () => { this.confirmation.hidden = true; if (previousFocus?.isConnected) previousFocus.focus(); });
    this.button(this.confirmation, '确认继续', async () => { this.confirmation.hidden = true; await action(); });
    cancel.focus();
  }
  private refreshList(): void {
    this.list.replaceChildren();
    this.root.classList.toggle('is-empty', !this.settings.customWidgets.length);
    this.libraryCount.textContent = String(this.settings.customWidgets.length);
    if (!this.settings.customWidgets.length) {
      const empty = this.element('div', 'obridge-custom-empty');
      const mark = this.element('div', 'obridge-custom-empty-mark'); mark.textContent = '{ }'; mark.setAttribute('aria-hidden', 'true');
      const title = this.element('h4'); title.textContent = '还没有自定义小部件';
      const hint = this.element('p'); hint.textContent = '把常用的标题、提示卡片保存成自己的组件。'; empty.append(mark, title, hint); this.list.append(empty);
    }
    for (const widget of this.settings.customWidgets) {
      const card = this.element('article', 'obridge-custom-library-card');
      const button = this.button(card, widget.name, () => this.switchDraft(() => this.load(widget, true)));
      button.title = '编辑 ' + widget.name;
      button.setAttribute('aria-label', widget.name);
      const editHint = this.element('span', 'obridge-custom-edit-hint'); editHint.textContent = '编辑'; editHint.setAttribute('aria-hidden', 'true'); button.append(editHint);
      const id = this.element('code'); id.textContent = widget.id;
      const description = this.element('p'); description.textContent = widget.title || '无默认标题';
      card.append(id, description); this.list.append(card);
    }
  }
  private async persist(widgets: CustomWidget[], favorites = this.settings.favoriteWidgets): Promise<void> {
    const previous = { widgets: this.settings.customWidgets, favorites: this.settings.favoriteWidgets, error: this.settings.customWidgetsError, raw: this.settings.customWidgetsRaw };
    this.settings.customWidgets = validateCustomWidgets(widgets); this.settings.favoriteWidgets = favorites;
    this.settings.customWidgetsError = ''; this.settings.customWidgetsRaw = undefined;
    this.busy = true; this.editor.disabled = true; for (const button of Array.from(this.root.querySelectorAll('button'))) button.disabled = true;
    try { await this.plugin.saveSettings(); }
    catch (error) {
      this.settings.customWidgets = previous.widgets; this.settings.favoriteWidgets = previous.favorites;
      this.settings.customWidgetsError = previous.error; this.settings.customWidgetsRaw = previous.raw;
      throw new Error('保存失败，原定义已保留，请重试。');
    } finally {
      this.busy = false; this.editor.disabled = false; for (const button of Array.from(this.root.querySelectorAll('button'))) button.disabled = false;
    }
  }
  private schedulePreview(): void {
    if (this.timer) clearTimeout(this.timer);
    const revision = ++this.revision;
    this.timer = setTimeout(() => { void this.updatePreview(revision); }, 180);
  }
  private async updatePreview(revision: number): Promise<void> {
    try {
      const draft = validateCustomWidgets([this.draft()])[0];
      const note = this.app.workspace.getActiveFile() ?? Object.assign(new TFile(), { path: 'OBridge-widget-preview.md' });
      const callback = { note, isWechat: () => true, cacheImage() {}, cacheElement() {} };
      const body = await new MarkedParser(this.app, callback).parse(draft.body, note);
      if (this.disposed || revision !== this.revision) return;
      this.preview.replaceChildren(sanitizeHTMLToDom(renderCustomWidget(draft, draft.title, body)));
      for (const link of Array.from(this.preview.querySelectorAll('a'))) link.tabIndex = -1;
    } catch (error) {
      if (!this.disposed && revision === this.revision) this.preview.textContent = '预览失败：' + (error as Error).message;
    }
  }
  private download(source: string): void {
    const view = this.root.ownerDocument.defaultView!;
    const url = view.URL.createObjectURL(new Blob([source], { type: 'application/json' }));
    const anchor = this.root.ownerDocument.createElement('a'); anchor.href = url; anchor.download = 'obridge-widgets.json'; anchor.click();
    setTimeout(() => view.URL.revokeObjectURL(url), 1000);
  }
  dispose(): void { this.disposed = true; this.revision++; if (this.timer) clearTimeout(this.timer); }
}
