import { App, EventRef, Modal, TFile } from 'obsidian';
import type { Root } from 'react-dom/client';
import AssetsManager from './assets';
import { LocalFile } from './core/markdown/local-file';
import { usePluginStore } from './store/PluginStore';
import { useRenderStore } from './store/RenderStore';
import { createPreview } from './ui/local-preview';

/** The ribbon opens a preview inside the current Obsidian window. */
export class NotePreviewModal extends Modal {
  private preview: Root | null = null;
  private fileListener: EventRef | null = null;
  private modifyListener: EventRef | null = null;

  constructor(app: App, private closed: () => void) {
    super(app);
    this.setTitle('OBridge 预览');
    this.modalEl.classList.add('obridge-preview-modal');
    this.modalEl.tabIndex = -1;
    this.contentEl.classList.add('obridge-preview-modal-content');
  }

  onOpen(): void {
    usePluginStore.getState().setPreviewVisible(true);
    this.fileListener = this.app.workspace.on('file-open', file => {
      useRenderStore.getState().followNote(file);
    });
    this.modifyListener = this.app.vault.on('modify', file => {
      if (file.path === AssetsManager.getInstance().customNotePath) {
        useRenderStore.getState().setRenderVersion();
      } else {
        useRenderStore.getState().triggerRender(file as TFile);
      }
    });
    this.preview = createPreview(this.contentEl);
  }

  onClose(): void {
    if (this.fileListener) this.app.workspace.offref(this.fileListener);
    if (this.modifyListener) this.app.vault.offref(this.modifyListener);
    this.fileListener = this.modifyListener = null;
    this.preview?.unmount();
    this.preview = null;
    this.contentEl.replaceChildren();
    LocalFile.fileCache.clear();
    usePluginStore.getState().setPreviewVisible(false);
    this.closed();
  }
}
