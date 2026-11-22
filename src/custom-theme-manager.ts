import { Setting } from 'obsidian';
import type OBridgePlugin from './main';
import { NMPSettings } from './settings';
import { CustomTheme, exportCustomThemes, importCustomThemes, themeFromCSS } from './themes/custom-themes';

interface Candidate {
  path: string;
  definition: CustomTheme;
}

export class CustomThemeManager {
  private busy = false;
  private controls: HTMLElement;
  private feedback: HTMLElement;
  private details: HTMLElement;
  private editor: HTMLElement;
  private settings = NMPSettings.getInstance();

  constructor(private root: HTMLElement, private plugin: OBridgePlugin, private onSaved: () => void) {
    this.controls = root.createDiv();
    this.editor = root.createDiv();
    this.details = root.createDiv();
    this.feedback = root.createDiv({ cls: 'obridge-theme-report', attr: { role: 'status' } });
    this.renderControls();
  }

  private renderControls(selectedId?: string) {
    this.controls.replaceChildren();
    const themes = this.settings.customThemes;
    const selected = themes.find(theme => theme.id === selectedId) ?? themes[0];
    new Setting(this.controls).setName('已保存的主题').setDesc('主题与小部件保存在 OBridge 的插件数据中。')
      .addDropdown(dropdown => {
        dropdown.selectEl.setAttribute('aria-label', '已保存的主题');
        if (!selected) dropdown.addOption('', '暂无自定义主题').setDisabled(true);
        for (const theme of themes) dropdown.addOption(theme.id, theme.name);
        if (selected) dropdown.setValue(selected.id);
        dropdown.onChange(id => this.edit(themes.find(theme => theme.id === id)));
      });

    const picker = this.controls.createEl('input', { attr: { type: 'file', accept: '.css,.json', hidden: '' } });
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (!file) return;
      void this.run(async () => {
        const source = await file.text();
        const definitions = /\.css$/i.test(file.name) ? [themeFromCSS(file.name, source)] : importCustomThemes(source);
        this.stage(definitions.map(definition => ({ path: definition.id, definition })), [], false);
      });
    });
    new Setting(this.controls).setName('主题导入与导出')
      .addButton(button => button.setButtonText('导入 CSS / JSON').onClick(() => { if (!this.busy) picker.click(); }))
      .addButton(button => button.setButtonText('导出全部').setDisabled(!themes.length).onClick(() => this.download('obridge-themes.json', themes)));
    new Setting(this.controls).setName('迁移旧主题目录')
      .setDesc('读取旧版主题文件夹配置。迁移会备份插件设置，并保留源 CSS 文件。')
      .addButton(button => button.setButtonText('扫描旧主题').onClick(() => {
        void this.run(async () => {
          const { themes, errors } = await this.plugin.assetsManager.readLegacyThemeDefinitions(true);
          this.stage(themes, errors, true);
        });
      }));
    this.edit(selected);
    if (this.settings.customThemesError) this.feedback.textContent = '已保存的主题读取失败：' + this.settings.customThemesError;
  }

  private edit(theme?: CustomTheme) {
    this.editor.replaceChildren();
    if (!theme) return;
    const expected = this.settings.customThemes;
    let name: HTMLInputElement;
    let css: HTMLTextAreaElement;
    new Setting(this.editor).setName('主题名称').setDesc(theme.id).addText(text => {
      name = text.setValue(theme.name).inputEl;
      name.setAttribute('aria-label', '主题名称');
    });
    const disclosure = this.editor.createEl('details', { cls: 'obridge-theme-css' });
    disclosure.createEl('summary', { text: '主题 CSS' });
    css = disclosure.createEl('textarea', { attr: { 'aria-label': '主题 CSS', rows: '12', spellcheck: 'false' } });
    css.value = theme.css;
    new Setting(this.editor)
      .addButton(button => button.setButtonText('保存主题').setCta().onClick(() => {
        void this.run(async () => {
          const source = css.value === theme.css.replace(/\r\n?/g, '\n') ? theme.css : css.value;
          const next = expected.map(entry => entry === theme ? { ...entry, name: name.value.trim(), css: source } : entry);
          await this.plugin.saveCustomThemes(next, expected);
          this.details.replaceChildren();
          this.onSaved();
          this.renderControls(theme.id);
          this.feedback.textContent = '已保存：' + theme.id;
        });
      }))
      .addButton(button => button.setButtonText('导出当前主题').onClick(() => this.download(theme.id.slice(4, -4) + '.json', [theme])));
  }

  private stage(candidates: Candidate[], errors: string[], migration: boolean) {
    this.details.replaceChildren();
    const expected = this.settings.customThemes;
    if (migration && this.settings.customThemesError) throw new Error('已保存的主题无法读取，请先修复插件数据。');
    if (this.settings.customThemesError) {
      this.details.createEl('p', { text: '应用导入将替换无法读取的主题数据。' });
    }
    const groups = new Map<string, Candidate[]>();
    for (const candidate of candidates) {
      const id = candidate.definition.id;
      const group = groups.get(id) ?? [];
      group.push(candidate);
      groups.set(id, group);
    }
    const selected = new Map<string, CustomTheme>();
    const skipped: string[] = [];
    const choices: (() => void)[] = [];
    for (const [id, group] of groups) {
      const saved = expected.find(theme => theme.id === id);
      const variants: Candidate[] = saved ? [{ path: '插件已保存版本', definition: saved }] : [];
      for (const candidate of group) {
        if (variants.some(variant => variant.definition.css === candidate.definition.css)) skipped.push(candidate.path);
        else variants.push(candidate);
      }
      if (variants.length === 1) {
        if (!saved) selected.set(id, variants[0].definition);
        continue;
      }
      let choice = '';
      new Setting(this.details).setName('冲突 · ' + id).setDesc('同一 ID 有不同 CSS，请选择要保留的版本。')
        .addDropdown(dropdown => {
          dropdown.selectEl.setAttribute('aria-label', id + ' 保留版本');
          dropdown.addOption('', '请选择');
          variants.forEach((variant, index) => dropdown.addOption(String(index), variant.path));
          dropdown.onChange(value => { choice = value; });
        });
      for (const variant of variants) {
        const detail = this.details.createEl('details');
        detail.createEl('summary', { text: variant.path });
        detail.createEl('pre', { text: variant.definition.css, cls: 'obridge-theme-report' });
      }
      choices.push(() => {
        if (choice === '') throw new Error('请选择要保留的版本：' + id);
        const chosen = variants[Number(choice)].definition;
        if (chosen !== saved) selected.set(id, chosen);
        else selected.delete(id);
      });
    }
    const report = (success: string[], ignored: string[], backup: string) => {
      this.feedback.textContent = [
        '成功（' + success.length + '）' + (success.length ? ' · ' + success.join('、') : ''),
        '跳过（' + ignored.length + '）' + (ignored.length ? ' · ' + ignored.join('、') : ''),
        '失败（' + errors.length + '）' + (errors.length ? ' · ' + errors.join('\n') : ''),
        ...(backup ? ['备份：' + backup] : []),
      ].join('\n');
    };
    if (!choices.length && !selected.size && !this.settings.customThemesError) {
      report([], skipped, '');
      return;
    }
    if (!candidates.length) {
      report([], skipped, '');
      return;
    }
    new Setting(this.details).addButton(button => button.setButtonText(migration ? '应用迁移' : '应用导入').setCta().onClick(() => {
      void this.run(async () => {
        for (const choose of choices) choose();
        const applied = [...selected.values()];
        const next = [...expected.filter(theme => !selected.has(theme.id)), ...applied];
        let backup: string;
        try {
          backup = applied.length || this.settings.customThemesError
            ? await this.plugin.saveCustomThemes(next, expected, migration) : '';
        } catch (error) {
          throw new Error('保存失败：' + applied.map(theme => theme.id).join('、') + ' · ' + (error as Error).message);
        }
        const retained = candidates.filter(candidate => !applied.includes(candidate.definition) && !skipped.includes(candidate.path));
        this.details.replaceChildren();
        this.onSaved();
        this.renderControls(applied[0]?.id);
        report(applied.map(theme => theme.id), [...skipped, ...retained.map(candidate => candidate.path)], backup);
      });
    })).addButton(button => button.setButtonText('取消').onClick(() => {
      if (!this.busy) this.details.replaceChildren();
    }));
    this.feedback.textContent = '已读取 ' + candidates.length + ' 项。' + (errors.length ? '\n' + errors.join('\n') : '');
  }

  private async run(action: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.root.setAttribute('aria-busy', 'true');
    this.feedback.textContent = '';
    try { await action(); }
    catch (error) { this.feedback.textContent = (error as Error).message; }
    finally {
      this.busy = false;
      this.root.removeAttribute('aria-busy');
    }
  }

  private download(filename: string, themes: CustomTheme[]) {
    const url = URL.createObjectURL(new Blob([exportCustomThemes(themes)], { type: 'application/json' }));
    const link = this.root.ownerDocument.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
