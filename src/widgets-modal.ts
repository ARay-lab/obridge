import { App, Modal, MarkdownView, Editor, Notice, sanitizeHTMLToDom, TFile } from 'obsidian';
import { allWidgets, widgetMarkdown, renderWidget, findCustomWidget } from './local-widgets';
import { MarkedParser } from './core/markdown/parser';
import { NMPSettings } from './settings';
import './widgets-modal.css';

const categories = [
  ['all', '全部'], ['title', '标题'], ['card', '卡片'], ['recommend', '推荐'], ['other', '其他'], ['custom', '自定义'], ['favorites', '收藏'],
] as const;
const widgetCategory = (id: string) => findCustomWidget(id) ? 'custom' : id === 'obridge-heading' || id === 'obridge-divider' ? 'title' : id === 'obridge-card' ? 'recommend' : id === 'obridge-code' ? 'other' : 'card';
let sequence = 0;

/** Capture the insertion target before opening; the catalog itself is entirely local. */
export class WidgetsModal extends Modal {
  private editor: Editor | undefined;
  private note: TFile | null;
  private active = false;
  private savingFavorite = false;
  constructor(app: App, private plugin?: { saveSettings(): Promise<void> }) {
    super(app);
    const view = app.workspace.getActiveViewOfType(MarkdownView);
    this.editor = view?.getMode() === 'source' ? view.editor : undefined;
    this.note = app.workspace.getActiveFile();
  }
  onOpen(): void {
    this.active = true;
    this.setTitle('小部件');
    this.modalEl.classList.add('obridge-widgets-modal');
    this.contentEl.replaceChildren();
    const document = this.contentEl.ownerDocument;
    const settings = NMPSettings.getInstance();
    let selected = 'all';
    const favorites = () => new Set(settings.favoriteWidgets);
    const scroll = document.createElement('div'); scroll.className = 'obridge-widget-scroll';
    const tabs = document.createElement('div'); tabs.className = 'obridge-widget-tabs';
    tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '小部件分类');
    const status = document.createElement('p'); status.className = 'obridge-widget-status'; status.setAttribute('role', 'status');
    status.textContent = this.editor ? '选择喜欢的样式，插入后在笔记中编辑。' : '请先切换到 Markdown 编辑模式，再打开小部件；也可以先复制组件。';
    if (settings.customWidgetsError) status.textContent += ' 自定义定义读取失败，请到设置修复：' + settings.customWidgetsError;
    const gallery = document.createElement('div'); gallery.className = 'obridge-widget-gallery';
    gallery.id = 'obridge-widget-gallery-' + ++sequence; gallery.setAttribute('role', 'tabpanel');
    const empty = document.createElement('p'); empty.className = 'obridge-widget-empty'; empty.textContent = '还没有收藏。点击组件上的“收藏”即可添加。'; empty.hidden = true;
    const cards: { element: HTMLElement; id: string; favorite: HTMLButtonElement }[] = [];
    const tabButtons: HTMLButtonElement[] = [];
    const filter = (value: string) => {
      if (selected !== value) scroll.scrollTop = 0;
      selected = value;
      for (let i = 0; i < tabButtons.length; i++) {
        const current = categories[i][0] === value;
        tabButtons[i].setAttribute('aria-selected', String(current)); tabButtons[i].tabIndex = current ? 0 : -1;
        if (current) gallery.setAttribute('aria-labelledby', tabButtons[i].id);
      }
      for (const card of cards) card.element.hidden = value === 'favorites' ? !favorites().has(card.id) : value !== 'all' && widgetCategory(card.id) !== value;
      empty.hidden = cards.some(card => !card.element.hidden);
    };
    categories.forEach(([id, label], index) => {
      const tab = document.createElement('button'); tab.type = 'button'; tab.textContent = label;
      tab.id = gallery.id + '-tab-' + id; tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', gallery.id);
      tab.addEventListener('click', () => filter(id));
      tab.addEventListener('keydown', event => {
        let next = index;
        if (event.key === 'ArrowRight') next = (index + 1) % categories.length;
        else if (event.key === 'ArrowLeft') next = (index - 1 + categories.length) % categories.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = categories.length - 1;
        else return;
        event.preventDefault(); filter(categories[next][0]); tabButtons[next].focus();
      });
      tabs.append(tab); tabButtons.push(tab);
    });
    scroll.append(status, gallery, empty);
    this.contentEl.append(tabs, scroll);
    for (const widget of allWidgets()) {
      const card = document.createElement('article'); card.className = 'obridge-widget-card'; card.dataset.widgetId = widget.id;
      const header = document.createElement('div'); header.className = 'obridge-widget-card-header';
      const title = document.createElement('h3'); title.textContent = widget.name;
      const actions = document.createElement('div'); actions.className = 'obridge-widget-actions';
      const use = document.createElement('button'); use.type = 'button'; use.textContent = '使用'; use.className = 'mod-cta';
      use.setAttribute('aria-label', '使用' + widget.name); use.dataset.action = 'insert'; use.disabled = true;
      const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = '复制'; copy.setAttribute('aria-label', '复制' + widget.name); copy.dataset.action = 'copy';
      const favorite = document.createElement('button'); favorite.type = 'button'; favorite.setAttribute('aria-label', '收藏' + widget.name); favorite.dataset.action = 'favorite';
      const updateFavorite = () => {
        const saved = favorites().has(widget.id); favorite.textContent = saved ? '已收藏' : '收藏'; favorite.setAttribute('aria-pressed', String(saved));
      };
      updateFavorite();
      const preview = document.createElement('div'); preview.className = 'obridge-widget-preview'; preview.setAttribute('aria-label', widget.name + '预览');
      preview.textContent = '正在生成预览…';
      // Preview links are examples, not navigation targets.
      preview.addEventListener('click', event => event.preventDefault());
      actions.append(use, copy, favorite); header.append(title, actions); card.append(header, preview); gallery.append(card);
      cards.push({ element: card, id: widget.id, favorite });
      let inserted = false;
      use.addEventListener('click', () => {
        if (!this.active || !this.editor || use.disabled || inserted) return;
        try {
          this.editor.replaceSelection(widgetMarkdown(widget.id)); inserted = true;
          new Notice('已插入' + widget.name); this.close();
        } catch { status.textContent = '插入失败，请回到笔记的编辑模式后重试。'; }
      });
      copy.addEventListener('click', async () => {
        copy.disabled = true;
        try { await document.defaultView!.navigator.clipboard.writeText(widgetMarkdown(widget.id)); if (this.active) status.textContent = '已复制' + widget.name + '，可粘贴到笔记中。'; }
        catch { if (this.active) status.textContent = '复制失败，请检查剪贴板权限后重试。'; }
        finally { if (this.active) copy.disabled = false; }
      });
      favorite.addEventListener('click', async () => {
        if (this.savingFavorite || !this.active) return;
        this.savingFavorite = true; favorite.disabled = true;
        const previous = [...settings.favoriteWidgets];
        const next = favorites(); if (next.has(widget.id)) next.delete(widget.id); else next.add(widget.id);
        settings.favoriteWidgets = Array.from(next);
        try { await this.plugin?.saveSettings(); }
        catch { settings.favoriteWidgets = previous; if (this.active) status.textContent = '收藏保存失败，请重试。'; }
        finally {
          this.savingFavorite = false;
          if (this.active) {
            favorite.disabled = false; updateFavorite(); filter(selected);
            if (card.hidden) tabButtons.find(tab => tab.getAttribute('aria-selected') === 'true')?.focus();
          }
        }
      });
      const callback = { note: this.note, isWechat: () => true, cacheImage() {}, cacheElement() {} };
      void new MarkedParser(this.app, callback).parse(widget.body, this.note ?? new TFile()).then(parsed => {
        if (!this.active) return;
        preview.replaceChildren(sanitizeHTMLToDom(renderWidget(widget.id, widget.title, parsed)));
        for (const link of Array.from(preview.querySelectorAll('a'))) link.tabIndex = -1;
        use.disabled = !this.editor;
      }).catch(() => { if (this.active) { preview.textContent = '此组件预览失败，请关闭后重试。'; copy.disabled = true; } });
    }
    filter(selected); tabButtons[0].focus();
  }
  onClose(): void { this.active = false; this.contentEl.replaceChildren(); }
}
