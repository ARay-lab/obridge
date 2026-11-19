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

export default class OBridgePlugin extends Plugin {
  assetsManager: AssetsManager;
  private widgetsModal: WidgetsModal | null = null;
  private previewModal: NotePreviewModal | null = null;

  async onload() {
    AssetsManager.setup(this.app, this.manifest);
    this.assetsManager = AssetsManager.getInstance();
    usePluginStore.getState().setApp(this.app);
    usePluginStore.getState().setPlugin(this);
    usePluginStore.getState().setResourceLoaded(false);
    await this.loadSettings();
    await this.assetsManager.loadAssets();
    usePluginStore.getState().setResourceLoaded(true);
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
  async saveSettings() {
    await this.saveData(NMPSettings.allSettings());
    useRenderStore.getState().setRenderVersion();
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
