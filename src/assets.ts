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

import { App, PluginManifest, Notice, FileSystemAdapter, TAbstractFile, TFile, TFolder } from "obsidian";
import DefaultHighlight from "./default-highlight";
import { NMPSettings } from "./settings";
import { removeFrontMatter } from "./utils";
import { ExpertSettings, defaultExpertSettings, expertSettingsFromString } from "./expert-settings";
import { compileCSS } from "@/core/csstools";
import { builtinThemes, isThemeFilename, normalizeThemeFolder, scopeThemeCSS } from './themes/article-themes';

const customTheme = {name: '旧版自定义样式', className: 'custom-theme', desc: '旧版样式笔记', author: '', css: ''};
const themeFilename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

interface ThemeCopy {
    source: string;
    target: string;
    content: string;
}

export interface Theme {
    name: string
    className: string
    desc: string
    author: string
    css: string
}

export interface Highlight {
    name: string
    url: string
    css: string
}

interface LessError {
    column: number;
    extract: string[];
    filename: string;
    index: number;
    line: number;
    message: string;
    type: string;
}

export default class AssetsManager {
    app: App;
    defaultTheme: Theme = builtinThemes[0];
    manifest: PluginManifest;
    themes: Theme[] = [...builtinThemes];
    private legacyThemes: Theme[] = [];
    private themeLoadRevision = 0;
    private defaultThemeFolder: string;
    private themeFolderConfig: string;
    themeFolder: string;
    private legacyCustomThemesPath: string;
    highlights: Highlight[] = [{name: '默认', url: '', css: DefaultHighlight}, {name: '自定义', url: '', css: ''}];
    assetsPath: string;
    themesPath: string;
    hilightPath: string;
    customCSS: string = '';
    customCSSError: string = '';
    customNotePath: string = '';
    customNoteModified: number = 0;
    themeCfg: string;
    hilightCfg: string;
    iconsPath: string;
    wasmPath: string;
    expertSettings: ExpertSettings = defaultExpertSettings;
    isLoaded: boolean = false;

    private static instance: AssetsManager;

    // 静态方法，用于获取实例
    public static getInstance(): AssetsManager {
        if (!AssetsManager.instance) {
            AssetsManager.instance = new AssetsManager();
        }
        return AssetsManager.instance;
    }

    public static setup(app: App, manifest: PluginManifest) {
        AssetsManager.getInstance()._setup(app, manifest);
    }

    private _setup(app: App, manifest: PluginManifest) {
        this.app = app;
        this.manifest = manifest;
        this.assetsPath = this.app.vault.configDir + '/plugins/' + this.manifest.id + '/assets/';
        this.legacyCustomThemesPath = this.app.vault.configDir + '/plugins/' + this.manifest.id + '/themes';
        this.defaultThemeFolder = this.app.vault.configDir + '/obridge-themes';
        this.themeFolderConfig = this.app.vault.configDir + '/obridge-theme-folder.json';
        this.themeFolder = this.defaultThemeFolder;
        this.themesPath = this.assetsPath + 'themes/';
        this.hilightPath = this.assetsPath + 'highlights/';
        this.themeCfg = this.assetsPath + 'themes.json';
        this.hilightCfg = this.assetsPath + 'highlights.json';
        this.iconsPath = this.assetsPath + 'icons/';
        this.wasmPath = this.assetsPath + 'lib.wasm';
    }

    private constructor() {

    }

    async loadAssets() {
        const migrationMessages = await this.migrateImportedThemes();
        const [themeErrors] = await Promise.all([this.loadThemes(), this.loadLegacyThemes(), this.loadHighlights()]);
        const messages = [...migrationMessages, ...themeErrors];
        if (messages.length) new Notice(messages.join('\n'), 10000);
        await this.loadCustomCSS();
        try { await this.loadExpertSettings(); }
        catch (error) { new Notice((error as Error).message); }
        this.isLoaded = true;
    }

    private validateThemeFolder(input: string): string {
        const folder = normalizeThemeFolder(input);
        const pluginFolder = `${this.app.vault.configDir}/plugins/${this.manifest.id}`.toLowerCase();
        const path = folder.toLowerCase();
        if (path === pluginFolder || path.startsWith(pluginFolder + '/')) {
            throw new Error('请在 OBridge 插件目录之外选择主题文件夹。');
        }
        return folder;
    }

    private async migrateImportedThemes(): Promise<string[]> {
        const adapter = this.app.vault.adapter;
        const messages: string[] = [];
        try {
            if (await adapter.exists(this.themeFolderConfig)) {
                const saved: unknown = JSON.parse(await adapter.read(this.themeFolderConfig));
                if (typeof saved !== 'string') throw new Error('主题文件夹设置格式不正确。');
                this.themeFolder = this.validateThemeFolder(saved);
            }
            const legacyFolders = ['OBridge Themes', this.legacyCustomThemesPath, this.defaultThemeFolder];
            const managed = new Set<string>();
            for (const folder of legacyFolders) {
                if (folder.toLowerCase() === this.themeFolder.toLowerCase()) continue;
                for (const file of await this.listThemeFiles(folder)) managed.add(file);
            }
            const legacyConfig = this.app.vault.configDir + '/obridge-theme-files.json';
            let linked: string[] = [];
            if (await adapter.exists(legacyConfig)) {
                try {
                    const paths: unknown = JSON.parse(await adapter.read(legacyConfig));
                    if (!Array.isArray(paths) || paths.some(path => typeof path !== 'string')) throw new Error('路径列表格式不正确。');
                    linked = paths.map(normalizeThemeFolder).filter(path => isThemeFilename(themeFilename(path)));
                } catch (error) {
                    messages.push('读取旧版 CSS 主题路径失败：' + (error as Error).message);
                }
            }
            const sources = [...new Set([...managed, ...linked])];
            if (!sources.length) return messages;
            const { copies, errors } = await this.copyThemes(sources, this.themeFolder);
            messages.push(...errors);
            if (copies.length) {
                const migrated = new Set(copies.map(copy => copy.source));
                if (linked.some(path => migrated.has(path))) {
                    await adapter.write(legacyConfig, JSON.stringify(linked.filter(path => !migrated.has(path)), null, 2) + '\n');
                }
                messages.push(...await this.finishThemeMigration(copies, managed));
            }
        } catch (error) {
            messages.push('读取或迁移 CSS 主题失败：' + (error as Error).message);
        }
        return messages;
    }

    async setThemeFolder(input: string): Promise<string[]> {
        const folder = this.validateThemeFolder(input);
        const adapter = this.app.vault.adapter;
        if (folder.toLowerCase() === this.themeFolder.toLowerCase()) {
            await this.ensureThemeFolder(this.themeFolder);
            return [];
        }
        const sources = await this.listThemeFiles(this.themeFolder);
        const { copies, errors } = await this.copyThemes(sources, folder);
        if (errors.length) throw new Error(errors.join('\n'));
        await adapter.write(this.themeFolderConfig, JSON.stringify(folder) + '\n');
        this.themeFolder = folder;
        return this.finishThemeMigration(copies, new Set(sources));
    }

    private async ensureThemeFolder(folder: string) {
        const adapter = this.app.vault.adapter;
        let path = '';
        for (const segment of folder.split('/')) {
            path = path ? path + '/' + segment : segment;
            if (!await adapter.exists(path)) await adapter.mkdir(path);
        }
        return adapter.list(folder);
    }

    private async copyThemes(sources: string[], folder: string): Promise<{ copies: ThemeCopy[]; errors: string[] }> {
        const adapter = this.app.vault.adapter;
        const destination = await this.ensureThemeFolder(folder);
        const occupied = new Map(destination.files.map(path => [themeFilename(path).toLowerCase(), path]));
        const directories = new Set(destination.folders.map(path => themeFilename(path).toLowerCase()));
        const copies: ThemeCopy[] = [];
        const errors: string[] = [];
        for (const source of sources) {
            const filename = themeFilename(source);
            try {
                const content = await adapter.read(source);
                let name = filename;
                let target: string;
                let count = 1;
                while (true) {
                    const key = name.toLowerCase();
                    const existing = occupied.get(key);
                    if (existing && await adapter.read(existing) === content) {
                        target = existing;
                        break;
                    }
                    if (!existing && !directories.has(key)) {
                        target = folder + '/' + name;
                        await adapter.copy(source, target);
                        occupied.set(key, target);
                        break;
                    }
                    const label = count === 1 ? '旧版' : `旧版 ${count}`;
                    name = `${filename.slice(0, -4)} (${label})${filename.slice(-4)}`;
                    count++;
                }
                if (await adapter.read(target) !== content) throw new Error('目标文件内容校验失败。');
                copies.push({ source, target, content });
            } catch (error) {
                errors.push(`迁移 ${source} 失败：${(error as Error).message}`);
            }
        }
        return { copies, errors };
    }

    private async finishThemeMigration(copies: ThemeCopy[], managed: Set<string>): Promise<string[]> {
        const adapter = this.app.vault.adapter;
        const messages: string[] = [];
        for (const { source, target, content } of copies) {
            if (source.toLowerCase() === target.toLowerCase()) continue;
            try {
                if (managed.has(source)) {
                    if (await adapter.read(source) !== content || await adapter.read(target) !== content) {
                        throw new Error('文件在迁移期间发生变化。');
                    }
                    await adapter.remove(source);
                }
                if (themeFilename(source).toLowerCase() !== themeFilename(target).toLowerCase()) {
                    messages.push(`${themeFilename(source)} 与现有主题同名，已迁移为 ${themeFilename(target)}。`);
                }
            } catch (error) {
                messages.push(`已保留旧文件 ${source}：${(error as Error).message}`);
            }
        }
        return messages;
    }

    async importTheme(filename: string, source: string): Promise<void> {
        if (!isThemeFilename(filename)) throw new Error('请选择一个 .css 文件。');
        scopeThemeCSS(source);
        const adapter = this.app.vault.adapter;
        const folder = this.themeFolder;
        const { files, folders } = await this.ensureThemeFolder(folder);
        const target = folder + '/' + filename;
        if ([...files, ...folders].some(path => path.toLowerCase() === target.toLowerCase()) || await adapter.exists(target)) {
            throw new Error('主题文件夹里已有同名文件。请重命名后重新导入。');
        }
        await adapter.write(target, source);
    }

    async loadThemes(): Promise<string[]> {
        const revision = ++this.themeLoadRevision;
        const errors: string[] = [];
        const imported: Theme[] = [];
        try {
            const paths = await this.listThemeFiles(this.themeFolder);
            const used = new Set<string>();
            for (const path of paths) {
                const id = this.themeFileId(path);
                try {
                    if (used.has(id)) throw new Error('主题文件夹内存在同名 CSS 文件。');
                    imported.push(await this.readThemeFile(path));
                    used.add(id);
                } catch (error) {
                    errors.push(path + '：' + (error as Error).message);
                }
            }
        } catch (error) {
            errors.push('读取 CSS 主题文件夹失败：' + (error as Error).message);
        }
        if (revision === this.themeLoadRevision) this.themes = [...builtinThemes, ...imported];
        return errors;
    }

    private async listThemeFiles(folder: string): Promise<string[]> {
        const adapter = this.app.vault.adapter;
        if (!await adapter.exists(folder)) return [];
        const { files } = await adapter.list(folder);
        return files.filter(path => isThemeFilename(path.slice(folder.length + 1))).sort();
    }

    private themeFileId(path: string): string {
        return 'css:' + path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    }

    private async readThemeFile(path: string): Promise<Theme> {
        const adapter = this.app.vault.adapter;
        if (!await adapter.exists(path)) throw new Error('找不到 CSS 文件。');
        const css = scopeThemeCSS(await adapter.read(path));
        const name = path.slice(path.lastIndexOf('/') + 1, -4);
        return { name, className: this.themeFileId(path), author: '', desc: path, css: this.defaultTheme.css + '\n' + css };
    }

    private async loadLegacyThemes() {
        this.legacyThemes = NMPSettings.getInstance().customCSSNote.trim() ? [customTheme] : [];
        const adapter = this.app.vault.adapter;
        try {
            if (!await adapter.exists(this.themeCfg)) return;
            const metadata: Theme[] = JSON.parse(await adapter.read(this.themeCfg));
            const themes = await Promise.all(metadata.map(async theme => {
                if (!/^[\w-]+$/.test(theme.className)) return null;
                try {
                    const css = await adapter.read(this.themesPath + theme.className + '.css');
                    return css ? { ...theme, css } : null;
                } catch { return null; }
            }));
            for (const theme of themes) if (theme) this.legacyThemes.push(theme);
        } catch { /* A clean OBridge install only needs the built-in and user CSS themes. */ }
    }

    async loadCustomCSS() {
        this.customCSSError = '';
        const note = NMPSettings.getInstance().customCSSNote.trim();
        if (!note) {
            this.customCSS = '';
            this.customNotePath = '';
            this.customNoteModified = 0;
            return;
        }
        try {
            this.customCSS = await this.loadCSSFromNote(note);
        } catch (error) {
            this.customCSS = '';
            this.customNotePath = '';
            this.customNoteModified = 0;
            this.customCSSError = AssetsManager.formatError(error);
            new Notice(this.customCSSError, 10000);
        }
    }

    static formatError(error: any) {
        const { line, column, extract } = error;
        if (line && column && extract) {
            const e = error as LessError;
            return `自定义CSS解析错误：第${e.line}行，\n错误信息：\n${e.message}`;
        }
        return '读取CSS失败！' + error.message;
    }

    async loadCSSFromNote(note: string) {
        const input = note.trim().replace(/^\[\[([\s\S]*)\]\]$/, '$1').replace(/\\/g, '/').replace(/^\.\//, '');
        if (!input || input.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(input) || input.split('/').includes('..')) {
            throw new Error('自定义样式须使用当前仓库内的相对路径。');
        }
        const adapter = this.app.vault.adapter;
        // Exact vault paths must work before Obsidian's metadata index is ready.
        let path = '';
        for (const candidate of [input, ...(input.endsWith('.md') ? [] : [input + '.md'])]) {
            if (await adapter.exists(candidate)) { path = candidate; break; }
        }
        let indexed: TFile | null = null;
        if (!path) {
            const found = this.searchFile(input);
            if (!(found instanceof TFile)) throw new Error('找不到自定义样式笔记：' + note);
            indexed = found;
            path = indexed.path;
        }
        const stat = adapter.stat ? await adapter.stat(path) : null;
        if (stat && stat.type !== 'file') throw new Error('自定义样式路径不是文件：' + path);
        const modified = stat?.mtime ?? indexed?.stat.mtime;
        if (modified !== undefined && this.customNotePath === path && this.customNoteModified === modified) {
            return this.customCSS;
        }
        // Read storage rather than cachedRead: an empty startup cache is not an empty file.
        let cssContent = adapter.read ? await adapter.read(path) : indexed ? await this.app.vault.read(indexed) : '';
        if (!cssContent.trim()) throw new Error('自定义样式笔记内容为空：' + path);
        cssContent = removeFrontMatter(cssContent);
        
        let isExplicitLess = /```[\s]*less[\s]*/gi.test(cssContent);

        cssContent = cssContent.replace(/```[\s]*css[\s]*/gi, '')
                               .replace(/```[\s]*less[\s]*/gi, '')
                               .replace(/```/g, '');
        if (!cssContent.trim()) throw new Error('自定义样式笔记没有 CSS / LESS 内容：' + path);

        if (isExplicitLess || this.isLessCode(cssContent)) {
            this.customCSS = await compileCSS(cssContent);
        } else {
            this.customCSS = cssContent;
        }
        
        // Cache only successfully compiled styles; failed edits must be retryable.
        this.customNotePath = path;
        this.customNoteModified = modified ?? 0;
        return this.customCSS;
    }

    private isLessCode(content: string): boolean {
        // 去掉注释
        const cleanContent = content.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
        
        // 1. 检查变量 (@variable:)
        if (/@[\w-]+\s*:/g.test(cleanContent)) return true;
        
        // 2. 检查父选择器 (&)
        if (/&\s*[:.]/g.test(cleanContent)) return true;
        
        // 3. 检查嵌套 (简单的启发式：在一个块级作用域内寻找另一个左大括号)
        // 这个有点复杂，我们可以检查是否有类似 .a { .b { 的结构
        // 或者更简单的，是否存在类似 { ... { 的模式 (非单行)
        let braceCount = 0;
        for (let i = 0; i < cleanContent.length; i++) {
            if (cleanContent[i] === '{') {
                braceCount++;
                if (braceCount > 1) {
                    // 检查是否是嵌套，而不是多个同级选择器
                    // 如果我们在一个块还没关闭时又看到了一个 {，那很有可能是嵌套
                    // 注意：这只是个简单的启发式
                    return true;
                }
            } else if (cleanContent[i] === '}') {
                braceCount--;
            }
        }

        // 4. 检查 Mixin 定义或调用 (.mixin-name() 或 #mixin-name())
        if (/[.#][\w-]+\s*\(([^)]*)\)/g.test(cleanContent)) return true;

        return false;
    }

    expertSettingsError = '';
    async loadExpertSettings(): Promise<ExpertSettings> {
        this.expertSettings = { ...defaultExpertSettings, frontmatter: { ...defaultExpertSettings.frontmatter } };
        this.expertSettingsError = '';
        const note = NMPSettings.getInstance().expertSettingsNote.trim();
        if (!note) return this.expertSettings;
        try {
            const file = this.searchFile(note);
            if (!(file instanceof TFile)) throw new Error('找不到专家设置笔记：' + note);
            const content = await this.app.vault.read(file);
            if (!content?.trim()) throw new Error('专家设置笔记为空：' + note);
            const settings = expertSettingsFromString(content);
            this.expertSettings = settings;
            return settings;
        } catch (error) {
            this.expertSettingsError = (error as Error).message;
            throw new Error(this.expertSettingsError);
        }
    }

    async loadHighlights() {
        try {
            const defaultHighlight = {name: '默认', url: '', css: DefaultHighlight};
            const customHighlight = {name: '自定义', url: '', css: ''}; 
            this.highlights = [defaultHighlight, customHighlight];
            if (!await this.app.vault.adapter.exists(this.hilightCfg)) {
                // The bundled default highlight is always available.
                return;
            }

            const data = await this.app.vault.adapter.read(this.hilightCfg);
            if (data) {
                const items = JSON.parse(data);
                for (const item of items) {
                    const cssFile = this.hilightPath + item.name + '.css';
                    const cssContent = await this.app.vault.adapter.read(cssFile);
                    this.highlights.push({name: item.name, url: item.url, css: cssContent});
                }
            }
        }
        catch (error) {
            console.error(error);
            new Notice('highlights.json解析失败！');
        }
    }

    async loadIcon(name: string) {
        const icon = this.iconsPath + name + '.svg';
        if (!await this.app.vault.adapter.exists(icon)) {
            return '';
        }
        const iconContent = await this.app.vault.adapter.read(icon);
        if (iconContent) {
            return iconContent;
        }
        return '';
    }

    async loadWasm() {
        if (!await this.app.vault.adapter.exists(this.wasmPath)) {
            return null;
        }
        const wasmContent = await this.app.vault.adapter.readBinary(this.wasmPath);
        if (wasmContent) {
            return wasmContent;
        }
        return null;
    }

    getTheme(themeName: string) {
        if (themeName === '') return this.themes[0];
        const id = themeName.toLowerCase();
        if (id === 'obsidian-light' || id === 'default' || id === '默认') return this.defaultTheme;
        return this.themes.find(theme => theme.className.toLowerCase() === id)
            ?? this.themes.find(theme => theme.name.toLowerCase() === id)
            ?? this.legacyThemes.find(theme => theme.className.toLowerCase() === id || theme.name.toLowerCase() === id);
    }

    themeOptions(selectedId: string): Theme[] {
        const selected = this.getTheme(selectedId);
        return selected && !this.themes.includes(selected) ? [...this.themes, selected] : this.themes;
    }

    getHighlight(highlightName: string) {
        if (highlightName === '') {
            return this.highlights[0];
        }

        for (const highlight of this.highlights) {
            if (highlight.name.toLowerCase() === highlightName.toLowerCase()) {
                return highlight;
            }
        }
    }

    async getStyle() {
        const file = this.app.vault.configDir + '/plugins/' + this.manifest.id + '/styles.css';
        if (!await this.app.vault.adapter.exists(file)) {
            return '';
        }
        const data = await this.app.vault.adapter.read(file);
        if (data) {
            return data;
        }
        return '';
    }

    async downloadThemes() {
        // Legacy settings compatibility: assets ship with OBridge, never fetch upstream.
        new Notice('主题和高亮随 OBridge 安装包提供；资源缺失时请重新解压完整安装包。');
    }

    async removeThemes() {
        try {
            const adapter = this.app.vault.adapter;
            if (await adapter.exists(this.themeCfg)) {
                await adapter.remove(this.themeCfg);
            }
            if (await adapter.exists(this.hilightCfg)) {
                await adapter.remove(this.hilightCfg);
            }
            if (await adapter.exists(this.themesPath)) {
                await adapter.rmdir(this.themesPath, true);
            }
            if (await adapter.exists(this.hilightPath)) {
                await adapter.rmdir(this.hilightPath, true);
            }
            await this.loadAssets();
            new Notice('清空完成！');
        } catch (error) {
            console.error(error);
            new Notice('清空主题失败！');
        }
    }

    async openAssets() {
	    const path = require('path');
        const adapter = this.app.vault.adapter as FileSystemAdapter;
		const vaultRoot = adapter.getBasePath();
		const assets = this.assetsPath;
        if (!await adapter.exists(assets)) {
            await adapter.mkdir(assets);
        }
		const dst = path.join(vaultRoot, assets);
		const { shell } = require('electron');
		shell.openPath(dst);
	}

    searchFile(nameOrPath: string, base: TFile|null = null): TAbstractFile | null {
        // 先按相对路径或者当前目录下找
        let file: TAbstractFile | null = this.app.metadataCache.getFirstLinkpathDest(nameOrPath, base ? base.path : '');
        if (file) {
            return file;
        }

        const vault= this.app.vault;
        const attachmentFolderPath = (vault as typeof vault & {
            config?: { attachmentFolderPath?: string };
        }).config?.attachmentFolderPath || '';
        let localPath = nameOrPath;

        // 在根目录查找
        file = vault.getAbstractFileByPath(nameOrPath);
        if (file) {
            return file; 
        }

        // 从附件文件夹查找
        if (attachmentFolderPath != '') {
            localPath = attachmentFolderPath + '/' + nameOrPath;
            file = vault.getAbstractFileByPath(localPath)
            if (file) {
                return file;
            }
        }

        // 最后查找所有文件，这里只需要判断文件名
        const files = vault.getAllLoadedFiles();
        for (let f of files) {
            if (!(f instanceof TFile)) continue;
            file = f;
            if (f.basename === nameOrPath || f.name === nameOrPath) {
                return f;
            }
        }

        return null;
    }

    getResourcePath(path: string, base: TFile|null = null): {resUrl:string, filePath:string}|null {
        const file = this.searchFile(path, base) as TFile;
        if (file == null) {
            return null;
        }
        const resUrl = this.app.vault.getResourcePath(file);
        return {resUrl, filePath: file.path};
    }

    resolvePath(relativePath: string, af: TFile|null = null): string {
        // 如果relativePath是绝对路径（以/开头），直接返回
        if (relativePath.startsWith('/')) {
            return relativePath;
        }

        if (!relativePath.includes('/')) {
            return relativePath;
        }
        
        // 如果relativePath不包含任何路径分隔符或相对路径符号，则认为它是同一目录下的文件名
        const isSimpleFilename = !relativePath.includes('/') && !relativePath.includes('./') && !relativePath.includes('../');
        if (isSimpleFilename) {
            const basePath = this.getActiveFileDir(af);
            // 如果没有基础路径，直接返回relativePath
            if (!basePath) {
                return relativePath;
            }
            // 将文件名附加到基础路径
            return basePath + "/" + relativePath;
        }
        
        const basePath = this.getActiveFileDir(af);
        // 如果没有基础路径，无法解析相对路径
        if (!basePath) {
            return relativePath;
        }
        
        // 将基础路径和相对路径组合
        const fullPath = basePath + "/" + relativePath;
        const stack: string[] = [];
        const parts = fullPath.split("/");

        for (const part of parts) {
            if (part === "." || part === "") continue;
            if (part === "..") {
                if (stack.length > 0) {
                    stack.pop();
                }
            } else {
                stack.push(part);
            }
        }
        return stack.join("/");
    }

    getActiveFileDir(af: TFile|null = null) {
        if (!af) {
            console.warn('getActiveFileDir: active file is null');
        }
        af = af || this.app.workspace.getActiveFile();
        if (af == null) {
            return '';
        }
        const parts = af.path.split('/');
        parts.pop();
        if (parts.length == 0) {
            return '';
        }
        return parts.join('/');
    }

    async readFileBinary(path: string) {
        const vault= this.app.vault;
        const file = this.searchFile(path) as TFile;
        if (file == null) {
            return null;
        }
        return await vault.readBinary(file);
    }
}
