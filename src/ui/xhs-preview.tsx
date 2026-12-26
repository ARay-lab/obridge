import { useRef, useState } from 'react';
import { Notice, TFile } from 'obsidian';
import { BlobWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js';
import { ChevronLeftIcon, ChevronRightIcon, Cross2Icon, DownloadIcon } from '@radix-ui/react-icons';
import { usePluginStore } from '../store/PluginStore';
import { xhsGallery, XhsPost, xhsText } from '../xhs';
import styles from './xhs-preview.module.css';

export function XhsPreview({ note, post, host }: { note: TFile; post: XhsPost; host: HTMLElement }) {
  const app = usePluginStore(state => state.app);
  const doc = host.ownerDocument;
  const win = doc.defaultView!;
  const { images, multipleCovers } = xhsGallery(note, post.order);
  const [index, setIndex] = useState(0);
  const [exporting, setExporting] = useState(false);
  const lightbox = useRef<HTMLDialogElement>(null);
  const current = images[index] ?? images[0];
  const page = images.indexOf(current);
  const move = (delta: number) => setIndex((page + delta + images.length) % images.length);

  async function copy(part: string) {
    try {
      await win.navigator.clipboard.writeText(xhsText(post, part));
      new Notice(part === 'title' ? '已复制标题' : part === 'tags' ? '已复制标签' : '已复制文案');
    } catch { new Notice('复制失败，请检查剪贴板权限。'); }
  }

  async function exportImages() {
    setExporting(true);
    try {
      const zip = new ZipWriter(new BlobWriter('application/zip'));
      for (const [i, file] of images.entries()) {
        const bytes = await app.vault.readBinary(file);
        await zip.add(String(i + 1).padStart(2, '0') + '-' + file.name, new Uint8ArrayReader(new Uint8Array(bytes)), { level: 0, useWebWorkers: false });
      }
      const url = win.URL.createObjectURL(await zip.close());
      const link = doc.createElement('a');
      link.download = note.basename.replace(/[\\/:*?"<>|]/g, '-') + '-配图.zip';
      link.href = url;
      doc.body.append(link);
      link.click();
      link.remove();
      win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
    } catch (error) { new Notice('导出配图失败：' + (error as Error).message); }
    finally { setExporting(false); }
  }

  const navigation = images.length > 1 ? <>
    <span className={styles.Count} aria-live="polite">{page + 1} / {images.length}</span>
    <button className={styles.Prev} aria-label="上一张" onClick={() => move(-1)}><ChevronLeftIcon /></button>
    <button className={styles.Next} aria-label="下一张" onClick={() => move(1)}><ChevronRightIcon /></button>
  </> : null;
  function navigate(event: React.KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  }

  return <section className={styles.Preview} aria-label="小红书图文预览">
    <div className={styles.Scroll} tabIndex={0}>
      <article className={styles.Post}>
        {multipleCovers && <p role="alert">检测到多张封面，暂时只显示和导出内页。</p>}
        {current ? <>
          <div className={styles.Gallery} onKeyDown={navigate}>
            <button className={styles.Zoom} aria-label="放大配图" onClick={() => lightbox.current?.showModal()}>
              <img src={app.vault.getResourcePath(current)} alt={current.name} />
            </button>
            {navigation}
          </div>
          {images.length > 1 && <div className={styles.Dots} onKeyDown={navigate}>
            {images.map((file, i) => <button key={file.path} aria-label={'查看第 ' + (i + 1) + ' 张'} aria-current={i === page}
              onClick={() => setIndex(i)} />)}
          </div>}
          <dialog className={styles.Lightbox} aria-label="配图大图" ref={lightbox}
            onKeyDown={e => {
              if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); lightbox.current?.close(); }
              else navigate(e);
            }}>
            <img src={app.vault.getResourcePath(current)} alt={current.name} onClick={() => lightbox.current?.close()} />
            {navigation}
            <button className={styles.Close} aria-label="关闭大图" onClick={() => lightbox.current?.close()}><Cross2Icon /></button>
          </dialog>
        </> : <div className={styles.Empty}>暂无配图</div>}
        <div className={styles.Copy}>
          <h1>{post.title}</h1>
          {post.body ? <div>{post.body}</div> : <p role="status">请在「正文文案」下填写内容。</p>}
          {post.tags && <div className={styles.Tags}>{post.tags}</div>}
        </div>
      </article>
    </div>
    <div className={styles.Actions}>
      <span>标题 {Array.from(post.title).length} 字 · 正文 {Array.from(post.body).length} 字</span>
      <button disabled={!images.length || exporting} onClick={exportImages} title="按预览顺序打包原图为 ZIP">
        <DownloadIcon />{exporting ? '导出中…' : '导出配图'}
      </button>
      <button onClick={() => copy('title')}>复制标题</button>
      <button disabled={!post.tags} onClick={() => copy('tags')}>复制标签</button>
      <button className={styles.Primary} disabled={!post.body} onClick={() => copy('body')}>复制文案</button>
    </div>
  </section>;
}
