import { useEffect, useId, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Notice, TFile } from 'obsidian';
import { CopyIcon, DownloadIcon, ReloadIcon, LockClosedIcon, LockOpen1Icon, FileTextIcon } from '@radix-ui/react-icons';
import AssetsManager from '../assets';
import { NMPSettings } from '../settings';
import { parseXhsPost, XhsPost } from '../xhs';
import { XhsPreview } from './xhs-preview';
import { originalMarkdown, richClipboard } from '../article-copy';
import { usePluginStore } from '../store/PluginStore';
import { useRenderStore } from '../store/RenderStore';
import { LocalRender } from '../local-render';
import { escapeHTML, noteProperties } from '../core/markdown/source';
import styles from './local-preview.module.css';
import { isNativePlatform } from '../platform-preview';
import { checkCancelled } from '../image-upload';

function LocalPreview({ host }: { host: HTMLElement }) {
  const document = host.ownerDocument;
  const window = document.defaultView!;
  const navigator = window.navigator;
  const app = usePluginStore(state => state.app);
  const note = useRenderStore(state => state.note);
  const locked = useRenderStore(state => state.locked);
  const version = useRenderStore(state => state.renderVersion);
  const panelId = useId();
  const platforms = [['wechat', '公众号'], ['zhihu', '知乎'], ['sspai', '少数派']];
  const containerRef = useRef<HTMLDivElement>(null);
  const snapshot = useRef<LocalRender | null>(null);
  const uploadController = useRef<AbortController | null>(null);
  const actionRunning = useRef(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const uploadCopy = NMPSettings.getInstance().uploadCopy;
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [platform, setPlatform] = useState('wechat');
  const [loaded, setLoaded] = useState<{ note: TFile; version: number; source: string; post?: XhsPost; failure?: string }>();
  const current = loaded && loaded.note === note && loaded.version === version ? loaded : undefined;
  const post = current?.post;
  const [highlight, setHighlight] = useState(NMPSettings.getInstance().defaultHighlight);
  const [lineNumber, setLineNumber] = useState(NMPSettings.getInstance().lineNumber);
  const [warnings, setWarnings] = useState<string[]>([]);
  const assets = AssetsManager.getInstance();
  const defaultStyle = NMPSettings.getInstance().defaultStyle;
  const theme = (assets.getTheme(defaultStyle) ?? assets.defaultTheme).className;
  const native = isNativePlatform(platform);
  const copyLabel = uploadCopy ? '上传图片并复制整篇' : native ? '复制内容' : '复制富文本';

  useEffect(() => {
    if (!note || note.extension.toLowerCase() !== 'md') return;
    let active = true;
    app.vault.cachedRead(note).then(async source => {
      if (!active) return;
      const properties = noteProperties(source);
      const post = properties.type === 'xhs'
        ? await parseXhsPost(app, note, source, properties['平台标题']) : undefined;
      if (!active) return;
      setLoaded({ note, version, source, post });
    }).catch(cause => {
      if (active) setLoaded({ note, version, source: '', failure: String(cause.message || cause) });
    });
    return () => { active = false; };
  }, [app, note, version]);

  function chooseStyle(kind: 'theme' | 'highlight', value: string) {
    const settings = NMPSettings.getInstance();
    if (kind === 'theme') {
      settings.defaultStyle = value;
      useRenderStore.getState().setRenderVersion();
    }
    else { setHighlight(value); settings.defaultHighlight = value; }
    void usePluginStore.getState().plugin.saveSettings(false).catch(error => new Notice('保存排版设置失败：' + error.message));
  }


  useEffect(() => {
    uploadController.current?.abort();
    snapshot.current?.dispose();
    snapshot.current = null;
    setReady(false);
    setError('');
    setWarnings([]);
    const container = containerRef.current;
    setLoading(false);
    if (!container || !note || !current || current.failure || post) return;
    container.replaceChildren();
    const render = new LocalRender(app, note, { platform, theme: defaultStyle, highlight });
    const staging = document.createElement('div');
    staging.hidden = true;
    container.append(staging);
    let active = true;
    setLoading(true);
    render.render(staging, current.source).then(() => {
      if (!active) return;
      staging.hidden = false;
      snapshot.current = render;
      setWarnings(render.warnings);
      setReady(true);
    }).catch(cause => { if (active) setError(String(cause.message || cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; uploadController.current?.abort(); render.dispose(); staging.remove(); };
  }, [app, note, current, post, platform, defaultStyle, highlight, lineNumber]);

  async function output(kind: 'clipboard' | 'html' | 'markdown') {
    const uploadCopy = NMPSettings.getInstance().uploadCopy;
    const render = snapshot.current;
    const container = containerRef.current;
    if (!render || !container || !current || actionRunning.current) return;
    actionRunning.current = true;
    const controller = new AbortController();
    uploadController.current = controller;
    setBusy(true);
    try {
      if (kind === 'markdown') {
        await navigator.clipboard.writeText(originalMarkdown(current.source));
        new Notice('已复制原始 Markdown。站内导入会重新解析，表格、任务列表等可能与本页转换后的预览不同；对应本页内容请使用“复制内容”。');
        return;
      }
      if (kind === 'clipboard') {
        const { html, text } = await richClipboard(app, render, container, controller.signal, uploadCopy, setUploadProgress);
        await navigator.clipboard.write([new window.ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        })]);
        new Notice(uploadCopy ? '已上传图片并复制整篇，请在目标编辑器检查图片和公式。' : '已复制；本地图片的粘贴效果需在目标编辑器检查。');
      } else {
        const html = await render.output(container, 'document');
        checkCancelled(controller.signal);
        const localStyle = native ? `<style>${render.css}</style>` : '';
        const localBody = native ? `<article class="obridge-platform-${platform}">${html}</article>` : html;
        const documentHTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHTML(render.note.basename)}</title>${localStyle}</head><body>${localBody}</body></html>`;
        const url = window.URL.createObjectURL(new Blob([documentHTML], { type: 'text/html;charset=utf-8' }));
        const link = document.createElement('a');
        link.download = render.note.basename.replace(/[\\/:*?"<>|]/g, '-') + '.html';
        link.href = url;
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      }
    } catch (cause) { new Notice('输出失败：' + (cause as Error).message); }
    finally { actionRunning.current = false; uploadController.current = null; setBusy(false); setUploadProgress(''); }
  }

  return <div className={styles.Root}>
    <header className={styles.Header}>
      <strong className={post ? styles.PostTitle : styles.NoteTitle} title={note?.path}>{note?.basename ?? '未选择笔记'}</strong>
      {!native && !post && current ? <div className={styles.Toolbar}>
        <label>排版主题<select aria-label="排版主题" value={theme} onChange={event => chooseStyle('theme', event.target.value)}>
          {assets.themeOptions(theme).map(item => <option key={item.className} value={item.className}>{item.name}</option>)}
        </select></label>
        <label>代码高亮<select aria-label="代码高亮" value={highlight} onChange={event => chooseStyle('highlight', event.target.value)}>
          {assets.highlights.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
        </select></label>
        <label className={styles.CheckboxLabel}><input type="checkbox" aria-label="代码行号" checked={lineNumber} onChange={event => {
          setLineNumber(event.target.checked);
          NMPSettings.getInstance().lineNumber = event.target.checked;
          void usePluginStore.getState().plugin.saveSettings(false).catch(error => new Notice('保存排版设置失败：' + error.message));
        }} />代码行号</label>
      </div> : null}
      {!post && platform === 'sspai' && current ? <button className={styles.TextButton} aria-label="复制原始 Markdown" title="复制笔记源文；站内会重新解析" disabled={!ready || loading || busy} onClick={() => { void output('markdown'); }}>原始 Markdown</button> : null}
      <div className={styles.HeaderActions}>
        <button className={styles.IconButton} disabled={!note} aria-pressed={locked}
          aria-label={locked ? '解锁笔记' : '锁定当前笔记'} title={locked ? '解锁后跟随当前笔记' : '锁定当前笔记'}
          onClick={() => useRenderStore.getState().toggleLocked()}>
          {locked ? <LockClosedIcon aria-hidden="true" /> : <LockOpen1Icon aria-hidden="true" />}
        </button>
        <button className={styles.IconButton} aria-label="刷新预览" title={warnings.length ? `刷新预览\n${warnings.join('\n')}` : '刷新预览'} disabled={loading || busy}
          onClick={async () => {
            if (!post && !native) {
              const errors = await assets.loadThemes();
              if (errors.length) new Notice(errors.join('\n'), 10000);
            }
            useRenderStore.getState().setRenderVersion();
          }}><ReloadIcon aria-hidden="true" /></button>
      </div>
    </header>
    <div className={styles.Workspace}>
    {!post && current ? <div className={styles.PlatformBar}>
      <div className={styles.Tabs} role="tablist" aria-label="输出平台" aria-orientation="vertical">
        {platforms.map(([id, label], index) =>
          <button key={id} id={`${panelId}-tab-${id}`} role="tab" aria-selected={platform === id}
            aria-controls={panelId} tabIndex={platform === id ? 0 : -1}
            onClick={() => setPlatform(id)} onKeyDown={event => {
              let next = index;
              if ((event.key === 'ArrowDown' || event.key === 'ArrowRight')) next = (index + 1) % platforms.length;
              else if ((event.key === 'ArrowUp' || event.key === 'ArrowLeft')) next = (index + platforms.length - 1) % platforms.length;
              else if (event.key === 'Home') next = 0;
              else if (event.key === 'End') next = platforms.length - 1;
              else return;
              event.preventDefault();
              setPlatform(platforms[next][0]);
              document.getElementById(`${panelId}-tab-${platforms[next][0]}`)?.focus();
            }}>{label}</button>)}
      </div>
    </div> : null}
    {post && note ? <XhsPreview key={note.path} note={note} post={post} host={host} /> :
    <div className={styles.Content}>
    <div className={styles.Viewport} id={panelId} role="tabpanel"
      aria-labelledby={`${panelId}-tab-${platform}`} tabIndex={0}>
      {(!note || note.extension.toLowerCase() !== 'md') ? <div className={styles.EmptyState}><FileTextIcon aria-hidden="true" /><strong>打开笔记，开始预览</strong><p>选择一篇 Markdown 笔记，即可排版、复制与导出。</p></div> : null}
      {loading || (!current && note?.extension.toLowerCase() === 'md') ? <p className={styles.Feedback} role="status">正在渲染…</p> : null}
      {current?.failure || error ? <div className={styles.Error} role="alert">渲染失败：{current?.failure || error}</div> : null}
      {warnings.length ? <div className={styles.Warning} role="status" aria-label="预览提示">
        <strong>预览提示</strong>
        <ul>{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
      </div> : null}
      <div className={styles.Article} data-platform={platform} ref={containerRef} />
    </div>
    {current && !current.failure ? <div className={styles.FloatingActions} aria-label="复制与导出" aria-busy={busy}>
      {uploadProgress ? <span className={styles.UploadProgress} role="status">{uploadProgress}<button onClick={() => uploadController.current?.abort()}>取消</button></span> : null}
      <button className={styles.ExportButton} aria-label="导出 HTML" title="导出 HTML" disabled={!ready || loading || busy} onClick={() => { void output('html'); }}><DownloadIcon aria-hidden="true" /></button>
      <button className={styles.CopyButton} aria-label={copyLabel}
        title={busy ? '正在处理…' : copyLabel} disabled={!ready || loading || busy}
        onClick={() => { void output('clipboard'); }}><CopyIcon aria-hidden="true" /></button>
    </div> : null}
    </div>}
    </div>
  </div>;

}

export function createPreview(container: HTMLElement) {
  const root = createRoot(container);
  root.render(<LocalPreview host={container} />);
  return root;
}
