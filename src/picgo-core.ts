import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as os from 'os';
import { createHash } from 'crypto';
import { checkCancelled, publicImageURL, ImageUploader } from './image-upload';

export interface PicGoSettings { executable: string; node: string; config: string; }
const expand = (value: string) => value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value;
async function findExecutable(input: string, name: string): Promise<string> {
  const names = process.platform === 'win32' && name === 'picgo' ? [name, name + '.cmd'] : [name];
  const candidates = input.trim() ? [expand(input.trim())] : [
    ...((process.env.PATH || '').split(path.delimiter).filter(Boolean).flatMap(dir => names.map(filename => path.join(dir, filename)))),
    ...(process.platform === 'win32' ? [path.join(process.env.APPDATA || '', 'npm', name + '.cmd')] : ['/opt/homebrew/bin/' + name, '/usr/local/bin/' + name, '/usr/bin/' + name]),
  ];
  for (const candidate of candidates) {
    try { if ((await fs.stat(candidate)).isFile()) return candidate; } catch { /* Try next conventional location. */ }
  }
  throw new Error(`未找到 ${name}；请在 OBridge 设置中填写完整路径。`);
}
export async function resolvePicGo(settings: PicGoSettings): Promise<{ module: string; node: string; config: string; scope: string }> {
  const executable = await findExecutable(settings.executable, 'picgo');
  let directory = path.dirname(await fs.realpath(executable));
  let module = '';
  for (let depth = 0; depth < 5; depth++) {
    const candidates = [directory, path.join(directory, 'node_modules', 'picgo')];
    for (const candidate of candidates) {
      try {
        const pkg = JSON.parse(await fs.readFile(path.join(candidate, 'package.json'), 'utf8'));
        if (pkg.name === 'picgo') { module = candidate; break; }
      } catch { /* Not the package directory. */ }
    }
    if (module) break;
    directory = path.dirname(directory);
  }
  if (!module) throw new Error('无法定位 PicGo Core 模块；请填写 Core 的 picgo 可执行文件路径。');
  const node = await findExecutable(settings.node, process.platform === 'win32' ? 'node.exe' : 'node');
  const config = expand(settings.config.trim() || '~/.picgo/config.json');
  const content = await fs.readFile(config).catch(() => { throw new Error('PicGo 配置文件不存在，请先配置图床。'); });
  // Only a digest leaves the adapter. Configuration and credentials are never copied into OBridge.
  const scope = createHash('sha256').update(module + '\0' + config + '\0').update(content).digest('hex');
  return { module, node, config, scope };
}

// A separate Node process avoids Electron renderer/bundler incompatibilities and gives structured results.
// Do not echo Core logs: uploader errors can contain credentials. Inputs are argv, never shell text.
const bridge = `
console.log=console.info=console.warn=console.error=()=>{};
(async()=>{
 const {PicGo}=require(process.argv[1]);
 const core=new PicGo(process.argv[2]);
 core.setConfig({silent:true});
 for(const name of ['info','warn','error','success','debug']) core.log[name]=()=>{};
 const result=await core.upload([process.argv[3]]);
 const url=Array.isArray(result)&&result.length===1&&result[0].imgUrl;
 if(!url) throw new Error('UPLOAD_FAILED');
 process.stdout.write(JSON.stringify({url}),()=>process.exit(0));
})().catch(()=>{process.stdout.write(JSON.stringify({error:'UPLOAD_FAILED'}),()=>process.exit(1));});`;

export async function createPicGoUploader(settings: PicGoSettings): Promise<ImageUploader> {
  const resolved = await resolvePicGo(settings);
  return { scope: resolved.scope, async upload(bytes, extension, signal) {
    checkCancelled(signal);
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'obridge-upload-'));
    try {
      // Hosts may preserve the basename as the object key; a shared image.png overwrites earlier uploads.
      const digest = createHash('sha256').update(bytes).digest('hex');
      const filename = path.join(directory, 'obridge-' + digest + '.' + extension.replace(/[^a-z0-9]/gi, ''));
      await fs.writeFile(filename, bytes, { mode: 0o600 });
      checkCancelled(signal);
      const result = await new Promise<string>((resolve, reject) => {
        const child = spawn(resolved.node, ['-e', bridge, resolved.module, resolved.config, filename], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let output = ''; let settled = false;
        const finish = (error?: Error) => {
          if (settled) return; settled = true;
          clearTimeout(timer); signal.removeEventListener('abort', cancel);
          if (error) { child.kill(); reject(error); }
          else resolve(output);
        };
        const cancel = () => finish(new Error('上传已取消。'));
        const timer = setTimeout(() => finish(new Error('PicGo 上传超时；远端可能已收到图片，请检查图床后重试。')), 90000);
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) cancel();
        child.stdout.on('data', chunk => { output += chunk.toString(); if (output.length > 16384) finish(new Error('PicGo 返回内容异常。')); });
        child.stderr.resume();
        child.on('error', () => finish(new Error('无法启动 PicGo Core，请检查 Node 路径。')));
        child.on('close', code => finish(code === 0 ? undefined : new Error('PicGo 上传失败，请检查图床配置和网络。')));
      });
      try { return publicImageURL(JSON.parse(result).url); }
      catch { throw new Error('PicGo 未返回有效的公网 HTTPS 图片直链。'); }
    } finally { await fs.rm(directory, { recursive: true, force: true }); }
  } };
}
