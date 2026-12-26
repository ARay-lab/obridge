/*
 * Copyright (c) 2024-2025 Sun Booshi
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

import { Plugin, Notice, TFile } from 'obsidian';
import { registerCopyCli } from './copy-cli';
import { NotePreviewModal } from './note-preview-modal';
import { NMPSettings } from './settings';
import { OBridgeSettingTab } from './obridge-setting-tab';
import AssetsManager from './assets';
import { usePluginStore } from './store/PluginStore';
import { useRenderStore } from './store/RenderStore';
import './styles.css';
import { WidgetsModal } from './widgets-modal';
import { cleanMathCache } from './core/markdown/math';
import { loadDevicePicGoSettings, picGoVaultScope } from './device-picgo-settings';
import { CustomTheme, validateCustomThemes } from './themes/custom-themes';

export default class OBridgePlugin extends Plugin {
  assetsManager: AssetsManager;
  private widgetsModal: WidgetsModal | null = null;
  private previewModal: NotePreviewModal | null = null;
  private settingsWrites: Promise<void> = Promise.resolve();

  async onload() {
    AssetsManager.setup(this.app, this.manifest);
    this.assetsManager = AssetsManager.getInstance();
    usePluginStore.getState().setApp(this.app);
    usePluginStore.getState().setPlugin(this);
    usePluginStore.getState().setResourceLoaded(false);
    await this.loadSettings();
    await this.assetsManager.loadAssets();
    usePluginStore.getState().setResourceLoaded(true);
    registerCopyCli(this);
    this.addRibbonIcon('clipboard-paste', 'OBridge 本地预览', () => { void this.activateView(); });
    this.addCommand({ id: 'open-preview', name: '打开预览弹窗', callback: () => { void this.activateView(); } });
    this.addCommand({ id: 'insert-local-widget', name: '插入本地样式小部件', callback: () => this.openWidgets() });
    this.addSettingTab(new OBridgeSettingTab(this.app, this));
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || file.extension.toLowerCase() !== 'md') return;
      menu.addItem(item => item.setTitle('使用 OBridge 预览').setIcon('clipboard-paste').onClick(() => {
        void this.activateView(file);
      }));
    }));
  }

  async loadSettings() {
    const data = await this.loadData();
    NMPSettings.loadSettings(data);
    try {
      NMPSettings.getInstance().picgo = loadDevicePicGoSettings(picGoVaultScope(this.app), data?.picgo);
    } catch {
      NMPSettings.getInstance().picgo = { executable: '', node: '', config: '' };
      new Notice('无法读取或保存本机图床路径，请在图床设置中重新填写并保存。');
    }
  }
  async saveSettings(refreshPreview = true) {
    await this.queueSettingsWrite(async () => {
      const next = { ...await this.loadData(), ...NMPSettings.allSettings() };
      delete next.picgo;
      await this.saveData(next);
      if (refreshPreview) useRenderStore.getState().setRenderVersion();
    });
  }
  private queueSettingsWrite(write: () => Promise<void>): Promise<void> {
    const pending = this.settingsWrites.then(write);
    this.settingsWrites = pending.catch(() => {});
    return pending;
  }
  async saveCustomThemes(themes: CustomTheme[], expected: CustomTheme[], backup = false): Promise<string> {
    let backupPath = '';
    await this.queueSettingsWrite(async () => {
      const settings = NMPSettings.getInstance();
      if (settings.customThemes !== expected) throw new Error('主题已变更，请重新读取后再保存。');
      const validated = validateCustomThemes(themes);
      const adapter = this.app.vault.adapter;
      const dir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
      const path = dir + '/data.json';
      const existed = await adapter.exists(path);
      const original = existed ? await adapter.read(path) : '{}';
      const data = JSON.parse(original) ?? {};
      if (typeof data !== 'object' || Array.isArray(data)) throw new Error('插件设置格式不正确。');
      const current = settings.customThemesError ? settings.customThemesRaw : expected;
      const raw = Object.prototype.hasOwnProperty.call(data, 'customThemes') ? data.customThemes : [];
      const stored = settings.customThemesError ? raw : validateCustomThemes(raw);
      if (JSON.stringify(stored) !== JSON.stringify(current)) throw new Error('磁盘上的主题已变更，请重载插件后重试。');
      const next = { ...data, customThemes: validated };
      if (backup) {
        backupPath = `${dir}/data.before-theme-migration-${Date.now()}.json`;
        await adapter.write(backupPath, original);
        if (await adapter.read(backupPath) !== original) throw new Error('迁移备份回读校验失败。');
      }
      try {
        await this.saveData(next);
        if (JSON.stringify(await this.loadData()) !== JSON.stringify(next)) throw new Error('主题设置回读校验失败。');
      } catch (error) {
        try {
          if (existed) {
            await adapter.write(path, original);
            if (await adapter.read(path) !== original) throw new Error('回滚回读校验失败。');
          } else if (await adapter.exists(path)) {
            await adapter.remove(path);
          }
        } catch (rollbackError) {
          throw new Error(`${(error as Error).message} 回滚失败：${(rollbackError as Error).message} ${backupPath}`);
        }
        throw error;
      }
      settings.customThemes = validated;
      settings.customThemesError = '';
      settings.customThemesRaw = undefined;
      await this.assetsManager.loadThemes();
      useRenderStore.getState().setRenderVersion();
    });
    return backupPath;
  }
  async activateView(note?: TFile) {
    if (note) useRenderStore.getState().setNote(note);
    else useRenderStore.getState().followNote(this.app.workspace.getActiveFile());
    if (!this.previewModal && this.assetsManager) {
      const errors = await this.assetsManager.loadThemes();
      if (!usePluginStore.getState().isReourceLoaded) return;
      if (errors.length) new Notice(errors.join('\n'), 10000);
    }
    if (this.previewModal) {
      this.previewModal.modalEl.focus();
      return;
    }
    const modal = new NotePreviewModal(this.app, () => {
      if (this.previewModal === modal) this.previewModal = null;
    });
    this.previewModal = modal;
    try { modal.open(); }
    catch (error) {
      modal.close();
      new Notice('无法打开 OBridge 预览：' + (error as Error).message);
    }
  }
  openWidgets() {
    this.widgetsModal?.close();
    this.widgetsModal = new WidgetsModal(this.app, this);
    this.widgetsModal.open();
  }
  onunload() {
    this.widgetsModal?.close();
    cleanMathCache();
    this.previewModal?.close();
    usePluginStore.getState().setPreviewVisible(false);
    usePluginStore.getState().setResourceLoaded(false);
  }
}
