import { App, DropdownComponent, PluginSettingTab, Setting, Notice } from 'obsidian';
import type OBridgePlugin from './main';
import { NMPSettings } from './settings';
import { resolvePicGo } from './picgo-core';
import { saveDevicePicGoSettings, picGoVaultScope } from './device-picgo-settings';
import './obridge-setting-tab.css';
import { CustomWidgetManager } from './custom-widget-manager';
import { CustomThemeManager } from './custom-theme-manager';

let settingsSequence = 0;

export class OBridgeSettingTab extends PluginSettingTab {
  private activeCategory = 'format';
  private widgetManager?: CustomWidgetManager;
  private updatingThemes = false;
  constructor(app: App, private obridge: OBridgePlugin) { super(app, obridge); }
  display(): void {
    const { containerEl } = this;
    const settings = NMPSettings.getInstance();
    this.widgetManager?.dispose();
    containerEl.replaceChildren();
    containerEl.classList.add('obridge-settings');
    const document = containerEl.ownerDocument;
    const prefix = `obridge-settings-${++settingsSequence}`;
    const navigation = document.createElement('div');
    navigation.className = 'obridge-settings-tabs';
    navigation.setAttribute('role', 'tablist');
    navigation.setAttribute('aria-label', 'OBridge 设置分类');
    containerEl.append(navigation);
    const categories = [
      ['format', '排版设置'], ['themes', '自定义主题'], ['widgets', '自定义小部件'], ['images', '图床设置'],
    ] as const;
    const panels = new Map<string, HTMLElement>();
    const buttons: HTMLButtonElement[] = [];
    const select = (category: string) => {
      this.activeCategory = category;
      categories.forEach(([id], index) => {
        const active = id === category;
        buttons[index].setAttribute('aria-selected', String(active));
        buttons[index].tabIndex = active ? 0 : -1;
        panels.get(id)!.hidden = !active;
      });
    };
    categories.forEach(([id, label], index) => {
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = label;
      button.id = `${prefix}-tab-${id}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', `${prefix}-panel-${id}`);
      button.addEventListener('click', () => select(id));
      button.addEventListener('keydown', event => {
        let next = index;
        if (event.key === 'ArrowRight') next = (index + 1) % categories.length;
        else if (event.key === 'ArrowLeft') next = (index - 1 + categories.length) % categories.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = categories.length - 1;
        else return;
        event.preventDefault(); select(categories[next][0]); buttons[next].focus();
      });
      buttons.push(button); navigation.append(button);
      const panel = document.createElement('div');
      panel.className = 'obridge-settings-panel'; panel.id = `${prefix}-panel-${id}`;
      panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', button.id);
      panel.tabIndex = 0;
      panels.set(id, panel); containerEl.append(panel);
    });
    const format = panels.get('format')!;
    const images = panels.get('images')!;
    this.widgetManager = new CustomWidgetManager(this.app, panels.get('widgets')!, this.obridge);
    select(this.activeCategory);
    const assets = this.obridge.assetsManager;
    let themeDropdown: DropdownComponent;
    const populateThemes = () => {
      themeDropdown.selectEl.replaceChildren();
      for (const theme of assets.themeOptions(settings.defaultStyle)) themeDropdown.addOption(theme.className, theme.name);
      themeDropdown.setValue((assets.getTheme(settings.defaultStyle) ?? assets.defaultTheme).className);
    };
    new Setting(format).setName('默认主题').addDropdown(dropdown => {
      themeDropdown = dropdown;
      populateThemes();
      dropdown.onChange(async value => {
        settings.defaultStyle = value;
        await this.obridge.saveSettings();
      });
    });
    new CustomThemeManager(panels.get('themes')!, this.obridge, populateThemes);
    new Setting(format).setName('代码高亮').addDropdown(dropdown => {
      for (const highlight of this.obridge.assetsManager.highlights) dropdown.addOption(highlight.name, highlight.name);
      dropdown.setValue(settings.defaultHighlight).onChange(async value => {
        settings.defaultHighlight = value;
        await this.obridge.saveSettings();
      });
    });
    new Setting(format).setName('代码行号').addToggle(toggle => toggle.setValue(settings.lineNumber).onChange(async value => {
      settings.lineNumber = value;
      await this.obridge.saveSettings();
    }));
    new Setting(format).setName('嵌入笔记显示方式').addDropdown(dropdown => dropdown.addOptions({content: '正文', quote: '引用'})
      .setValue(settings.embedStyle).onChange(async value => {
        settings.embedStyle = value;
        await this.obridge.saveSettings();
      }));
    new Setting(format).setName('公式语言').setDesc('$…$ 与 $$…$$ 使用此语言；latex/asciimath 代码块可单独指定。')
      .addDropdown(dropdown => dropdown.addOptions({ latex: 'LaTeX', asciimath: 'AsciiMath' }).setValue(settings.math).onChange(async value => {
        settings.math = value;
        await this.obridge.saveSettings();
      }));
    if (settings.customCSSNote.trim()) {
      new Setting(format).setName('旧版样式笔记').setDesc(settings.customCSSNote)
        .addButton(button => button.setButtonText('停用').onClick(async () => {
          settings.customCSSNote = '';
          if (settings.defaultStyle === 'custom-theme') settings.defaultStyle = assets.defaultTheme.className;
          await assets.loadCustomCSS();
          await this.obridge.saveSettings();
          this.display();
        }));
    }
    new Setting(format).setName('专家设置笔记').setDesc('填写仓库内 YAML 笔记路径；支持 render 与 frontmatter 映射。清空后恢复默认规则。')
      .addText(text => text.setValue(settings.expertSettingsNote).onChange(async value => {
        settings.expertSettingsNote = value.trim();
        await this.obridge.saveSettings();
      }));
    new Setting(images).setName('复制时上传图片').setDesc('开启后，点击复制会将正文内的本地图片、公式和图表上传到 PicGo 当前图床，再复制整篇。预览和本地导出不会上传；现有外链保持原样。')
      .addToggle(toggle => toggle.setValue(settings.uploadCopy).onChange(async value => {
        settings.uploadCopy = value; await this.obridge.saveSettings();
      }));
    for (const [key, name, description] of [
      ['executable', 'PicGo Core 路径', '仅保存在当前设备；填写完整路径，留空自动查找。'],
      ['node', 'Node.js 路径', '仅保存在当前设备；填写完整路径，留空自动查找。'],
      ['config', 'PicGo 配置文件', '仅保存在当前设备；留空使用 ~/.picgo/config.json。图床密钥在 PicGo 中配置。'],
    ] as const) {
      new Setting(images).setName(name).setDesc(description).addText(text => text.setValue(settings.picgo[key]).onChange(async value => {
        const next = { ...settings.picgo, [key]: value.trim() };
        try {
          saveDevicePicGoSettings(picGoVaultScope(this.app), next);
          settings.picgo = next;
        } catch (error) {
          text.setValue(settings.picgo[key]);
          new Notice((error as Error).message);
        }
      }));
    }
    new Setting(images).setName('检查 PicGo 配置').setDesc('只检查本机路径和配置文件可读性，不上传图片，也不验证图床凭据。')
      .addButton(button => button.setButtonText('检查').onClick(async () => {
        button.setDisabled(true);
        try { await resolvePicGo(settings.picgo); new Notice('已找到 PicGo Core、Node 和配置文件；图床上传仍需实际验证。'); }
        catch (error) { new Notice((error as Error).message); }
        finally { button.setDisabled(false); }
      }));
  }
  hide(): void { this.widgetManager?.dispose(); }
}
