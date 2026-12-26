// A small test host, not a substitute for acceptance in the real Obsidian app.
export const requests = [];
export function requestUrl(options) { requests.push(options); throw new Error('Unexpected network request in local tests'); }
export const Platform = { isDesktop: true, isMacOS: true, isMobile: false, isMobileApp: false };
export const apiVersion = 'test-host';
export const normalizePath = value => value.replace(/\\/g, '/');
export const getBlobArrayBuffer = blob => blob.arrayBuffer();
import { load as loadYaml } from 'js-yaml';
export const parseYaml = value => loadYaml(value);
export class MarkdownView {}
export class App {}
export class WorkspaceWindow {}
export class Modal {
  constructor(app) {
    this.app = app;
    this.containerEl = document.createElement('div');
    this.modalEl = document.createElement('div');
    this.modalEl.className = 'modal';
    this.titleEl = document.createElement('h2');
    this.contentEl = document.createElement('div');
    this.modalEl.append(this.titleEl, this.contentEl);
    this.containerEl.append(this.modalEl);
  }
  setTitle(title) { this.titleEl.textContent = title; return this; }
  open() { document.body.append(this.containerEl); this.onOpen(); }
  close() { this.onClose(); this.containerEl.remove(); }
}
export class Vault {}
export class TFile {
  constructor(path) {
    this.path = path;
    this.name = path.split('/').pop();
    this.extension = this.name.includes('.') ? this.name.split('.').pop() : '';
    this.basename = this.name.slice(0, -(this.extension.length + 1));
    this.stat = { mtime: 1 };
  }
}
export class TFolder {}
export class FileSystemAdapter {}
export class Notice { constructor(message) { this.message = message; } }
export class Component { load() {} unload() {} }
export class Plugin {
  constructor(app, manifest) { this.app = app; this.manifest = manifest; this.commands = []; this.views = new Map(); this.data = null; }
  async loadData() { return this.data; }
  async saveData(data) { this.data = data; }
  registerView(type, create) { this.views.set(type, create); }
  addRibbonIcon() { return document.createElement('div'); }
  addCommand(command) { this.commands.push(command); }
  addSettingTab() {}
  registerEvent() {}
}
export class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; } }
export class Setting {}
export class ItemView {}
export class MarkdownRenderer {
  static handler = async () => {};
  static async render(...args) { return this.handler(...args); }
}
export function sanitizeHTMLToDom(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const node of template.content.querySelectorAll('script,iframe,object')) node.remove();
  for (const node of template.content.querySelectorAll('*')) {
    for (const attr of Array.from(node.attributes)) {
      if (/^on/i.test(attr.name) || /^(?:javascript|vbscript):/i.test(attr.value)) node.removeAttribute(attr.name);
    }
  }
  return template.content;
}

export const mermaidHost = { handler: async () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120"><text>图表</text></svg>' }) };
export async function loadMermaid() { return { render: (...args) => mermaidHost.handler(...args) }; }

// Electron clipboard is independent from the focused preview window's navigator.
export const clipboard = {
  writes: [],
  write(data) { this.writes.push(data); },
};
