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

import { wxKeyInfo } from './weixin-api';
import type { PicGoSettings } from './picgo-core';
import type { UnsplashPhoto } from './unsplash';
import { CustomWidget, validateCustomWidgets } from './custom-widgets';
import { DEFAULT_THEME_ID } from './themes/article-themes';
import { CustomTheme, validateCustomThemes } from './themes/custom-themes';

export interface WatermarkSettings {
    text: string;
    font: string;
    size: number;
    color: string;
    position: string;
    opacity: number;
}

export interface ImageFrameSettings {
    backgroundMode: string;
    gradient: string;
    solidColor: string;
    direction: string;
    padding: number;
    backgroundRadius: number;
    borderStyle: string;
    borderRadius: number;
    showShadow: boolean;
    watermark: WatermarkSettings;
}

export interface ExtraSettings {
    imageFrame: ImageFrameSettings | null;
}

export class NMPSettings {
    picgo: PicGoSettings = { executable: '', node: '', config: '' };
    uploadCopy: boolean = false;
    defaultStyle: string;
    defaultHighlight: string;
    showStyleUI: boolean;
    linkStyle: string;
    embedStyle: string;
    lineNumber: boolean;
    authKey: string;
    useCustomCss: boolean;
    customCSSNote: string;
    expertSettingsNote: string;
    wxInfo: {name:string, appid:string, secret:string}[];
    math: string;
    expireat: Date | null = null;
    isVip: boolean = false;
    baseCSS: string;
    watermark: string;
    useFigcaption: boolean;
    excalidrawToPNG: boolean;
    isLoaded: boolean = false;
    enableEmptyLine: boolean = false;
    dismissedAnnouncements: string[] = [];
    extraSettings: ExtraSettings | null = null;
    favoriteCovers: UnsplashPhoto[] = [];
    favoriteWidgets: string[] = [];
    customWidgets: CustomWidget[] = [];
    customWidgetsError = '';
    customWidgetsRaw: unknown = undefined;
    customThemes: CustomTheme[] = [];
    customThemesError = '';
    customThemesRaw: unknown = undefined;

    private static instance: NMPSettings;

    // 静态方法，用于获取实例
    public static getInstance(): NMPSettings {
        if (!NMPSettings.instance) {
            NMPSettings.instance = new NMPSettings();
        }
        return NMPSettings.instance;
    }

    private constructor() {
        this.defaultStyle = DEFAULT_THEME_ID;
        this.defaultHighlight = '默认';
        this.showStyleUI = true;
        this.linkStyle = 'inline';
        this.embedStyle = 'content';
        this.lineNumber = true;
        this.useCustomCss = false;
        this.authKey = '';
        this.wxInfo = [];
        this.math = 'latex';
        this.baseCSS = '';
        this.watermark = '';
        this.useFigcaption = false;
        this.customCSSNote = '';
        this.excalidrawToPNG = false;
        this.expertSettingsNote = '';
        this.enableEmptyLine = false;
        this.dismissedAnnouncements = [];
        this.favoriteCovers = [];
    }

    resetStyelAndHighlight() {
        this.defaultStyle = DEFAULT_THEME_ID;
        this.defaultHighlight = '默认';
    }

    public static loadSettings(data: any) {
        if (!data) {
            return
        }
        const {
            defaultStyle,
            linkStyle,
            embedStyle,
            showStyleUI,
            lineNumber,
            defaultHighlight,
            authKey,
            wxInfo,
            math,
            useCustomCss,
            baseCSS,
            watermark,
            useFigcaption,
            customCSSNote,
            excalidrawToPNG,
            expertSettingsNote,
            ignoreEmptyLine,
            isVip,
            expireat,
            dismissedAnnouncements,
            extraSettings,
            favoriteCovers,
        } = data;

        const settings = NMPSettings.getInstance();
        settings.customThemes = [];
        settings.customThemesError = '';
        settings.customThemesRaw = undefined;
        if (Object.prototype.hasOwnProperty.call(data, 'customThemes')) {
            try { settings.customThemes = validateCustomThemes(data.customThemes); }
            catch (error) {
                settings.customThemesError = (error as Error).message;
                settings.customThemesRaw = data.customThemes;
            }
        }
        if (Object.prototype.hasOwnProperty.call(data, 'customWidgets')) {
            try {
                settings.customWidgets = validateCustomWidgets(data.customWidgets);
                settings.customWidgetsError = ''; settings.customWidgetsRaw = undefined;
            } catch (error) {
                settings.customWidgets = [];
                settings.customWidgetsError = (error as Error).message;
                settings.customWidgetsRaw = data.customWidgets;
            }
        }
        if (typeof data.uploadCopy === 'boolean') settings.uploadCopy = data.uploadCopy;
        if (defaultStyle) {
            settings.defaultStyle = defaultStyle;
        }
        if (defaultHighlight) {
            settings.defaultHighlight = defaultHighlight;
        }
        if (showStyleUI !== undefined) {
            settings.showStyleUI = showStyleUI;
        }
        if (linkStyle) {
            settings.linkStyle = linkStyle;
        }
        if (embedStyle) {
            settings.embedStyle = embedStyle;
        }
        if (lineNumber !== undefined) {
            settings.lineNumber = lineNumber;
        }
        if (authKey) {
            settings.authKey = authKey;
        }
        if (wxInfo) {
            settings.wxInfo = wxInfo;
        }
        if (math) {
            settings.math = math;
        }
        if (useCustomCss !== undefined) {
            settings.useCustomCss = useCustomCss;
        }
        if (baseCSS) {
            settings.baseCSS = baseCSS;
        }
        if (watermark) {
            settings.watermark = watermark;
        }
        if (useFigcaption !== undefined) {
            settings.useFigcaption = useFigcaption;
        }
        if (typeof customCSSNote === 'string') {
            settings.customCSSNote = customCSSNote;
        }
        if (excalidrawToPNG !== undefined) {
            settings.excalidrawToPNG = excalidrawToPNG;
        }
        if (typeof expertSettingsNote === 'string') {
            settings.expertSettingsNote = expertSettingsNote;
        }
        if (ignoreEmptyLine !== undefined) {
            settings.enableEmptyLine = ignoreEmptyLine;
        }
        if (isVip !== undefined) {
            settings.isVip = isVip;
        }
        if (expireat) {
            settings.expireat = new Date(expireat);
        }
        if (dismissedAnnouncements) {
             settings.dismissedAnnouncements = dismissedAnnouncements;
        }
        if (extraSettings) {
            settings.extraSettings = extraSettings;
        }
        if (Array.isArray(favoriteCovers)) {
            settings.favoriteCovers = favoriteCovers;
        }
        if (Array.isArray(data.favoriteWidgets)) settings.favoriteWidgets = [...new Set<string>(data.favoriteWidgets.filter((id: unknown): id is string => typeof id === 'string' && id.startsWith('obridge-')))];
        settings.isLoaded = true;
    }

    public static allSettings() {
        const settings = NMPSettings.getInstance();
        return {
            'uploadCopy': settings.uploadCopy,
            'defaultStyle': settings.defaultStyle,
            'defaultHighlight': settings.defaultHighlight,
            'showStyleUI': settings.showStyleUI,
            'linkStyle': settings.linkStyle,
            'embedStyle': settings.embedStyle,
            'lineNumber': settings.lineNumber,
            'authKey': settings.authKey,
            'wxInfo': settings.wxInfo,
            'math': settings.math,
            'useCustomCss': settings.useCustomCss,
            'baseCSS': settings.baseCSS,
            'watermark': settings.watermark,
            'useFigcaption': settings.useFigcaption,
            'customCSSNote': settings.customCSSNote,
            'excalidrawToPNG': settings.excalidrawToPNG,
            'expertSettingsNote': settings.expertSettingsNote,
            'ignoreEmptyLine': settings.enableEmptyLine,
            'isVip': settings.isVip,
            'expireat': settings.expireat,
            'dismissedAnnouncements': settings.dismissedAnnouncements,
            'extraSettings': settings.extraSettings,
            'favoriteCovers': settings.favoriteCovers,
            'favoriteWidgets': settings.favoriteWidgets,
            'customWidgets': settings.customWidgetsError ? settings.customWidgetsRaw : settings.customWidgets.map(widget => ({ ...widget })),
            'customThemes': settings.customThemesError ? settings.customThemesRaw : settings.customThemes,
        }
    }

    async updateKeyInfo() {
        if (this.authKey.length == 0) {
            if (this.isVip || this.expireat) {
                this.isVip = false;
                this.expireat = null;
                return true;
            }
            return false;
        }
        const res = await wxKeyInfo(this.authKey);
        let updated = false;
        if (res.status == 200) {
            if (res.json.vip !== this.isVip) {
                this.isVip = res.json.vip;
                updated = true;
            }
            const expireat = new Date(res.json.expireat);
            if (expireat != this.expireat) {
                this.expireat = expireat;
                updated = true;
            }
        }
        return updated;
    }

    isAuthKeyVaild() {
        if (this.authKey.length == 0) return false;
        if (this.isVip) return true;
        if (this.expireat == null) return false;
        return this.expireat > new Date();
    }
}
