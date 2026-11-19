import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, mkdtemp, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
await mkdir('.test-build', { recursive: true });
await build({entryPoints:['src/image-upload.ts','src/picgo-core.ts','src/device-picgo-settings.ts'],bundle:true,platform:'node',format:'esm',outdir:'.test-build/upload',outExtension:{'.js':'.mjs'},external:['html-to-image']});
const { uploadArticleImages, publicImageURL, decodeImageData } = await import(pathToFileURL(resolve('.test-build/upload/image-upload.mjs')));
const { resolvePicGo, createPicGoUploader } = await import(pathToFileURL(resolve('.test-build/upload/picgo-core.mjs')));
const document = new JSDOM('').window.document;
const png = 'data:image/png;base64,aGVsbG8=';
const signal = () => new AbortController().signal;

test('whole article: deduplicate local images, keep order, dimensions, external URLs and original HTML', async () => {
 const html=`<p>前<img src="${png}" width="34" alt="图一">中<img src="${png}">后<img src="https://external.example/a.jpg"></p>`;
 let calls=0, saves=0;const cache={};const progress=[];
 const uploader={scope:'a',upload:async()=>{calls++;return 'https://images.example/original.png';}};
 const result=await uploadArticleImages(html,document,uploader,cache,{signal:signal(),saveCache:async()=>{saves++;},progress:(d,t)=>progress.push([d,t])});
 assert.equal(calls,1);assert.equal(saves,1);assert.equal((result.match(/images.example/g)||[]).length,2);assert.match(result,/width="34"/);assert.match(result,/external.example/);assert.match(html,/data:image/);assert.deepEqual(progress.at(-1),[2,2]);
 await uploadArticleImages(html,document,uploader,cache,{signal:signal()});assert.equal(calls,1);
 await uploadArticleImages(html,document,{...uploader,scope:'b'},cache,{signal:signal()});assert.equal(calls,2);
});
test('SVG/inline formula is converted to PNG; semantic position and size survive',async()=>{
 const html='<p>A<img data-obridge-formula="inline" width="25" src="data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E">B</p>';
 let raster=0;const bytes=[];
 const result=await uploadArticleImages(html,document,{scope:'svg',upload:async(b,e)=>{bytes.push([Buffer.from(b).toString(),e]);return 'https://images.example/formula.png';}}, {},{signal:signal(),rasterize:async()=>{raster++;return png;}});
 assert.equal(raster,1);assert.deepEqual(bytes,[['hello','png']]);assert.match(result,/A<img[^>]+width="25"[^>]+>B/);assert.doesNotMatch(result,/data:image/);
});
test('partial failure saves successful items for retry and returns no incomplete article',async()=>{
 let calls=0;const cache={};
 const html=`<img src="${png}"><img alt="失败图片" src="data:image/png;base64,d29ybGQ=">`;
 const uploader={scope:'fail',upload:async()=>{if(++calls===2)throw new Error('失败');return 'https://images.example/a.png';}};
 await assert.rejects(uploadArticleImages(html,document,uploader,cache,{signal:signal()}),/第 2 张图片（失败图片）/);
 assert.equal(Object.keys(cache).length,1);
 await uploadArticleImages(html,document,uploader,cache,{signal:signal()});assert.equal(calls,3);
});
test('cancellation stops later uploads and rejects whole copy',async()=>{
 const controller=new AbortController();let calls=0;
 await assert.rejects(uploadArticleImages(`<img src="${png}"><img src="data:image/png;base64,d29ybGQ=">`,document,{scope:'cancel',upload:async()=>{calls++;controller.abort();return 'https://images.example/a.png';}}, {},{signal:controller.signal}),/取消/);
 assert.equal(calls,1);
});
test('reject unexpected image sources and private/non-HTTPS uploader results', async()=>{
 for(const url of ['http://images.example/a','https://localhost/a','https://127.0.0.1/a','https://10.0.0.2/a','https://box.local/a','https://user:secret@images.example/a','file:///a'])assert.throws(()=>publicImageURL(url));
 assert.throws(()=>decodeImageData('file:///secret'));
 await assert.rejects(uploadArticleImages('<img src="file:///a">',document,{scope:'bad',upload:async()=>{throw Error('must not upload');}}, {},{signal:signal()}),/格式/);
});
test('real Node bridge: structured Core API, non-shell paths, config digest and cancellation',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'obridge-picgo-test-'));
 try{
  const pkg=join(dir,'package.json'), bin=join(dir,'picgo'), config=join(dir,'config.json');
  await writeFile(pkg,JSON.stringify({name:'picgo',main:'index.cjs'}));await writeFile(bin,'');await writeFile(config,'{"picBed":{"current":"fake"}}');
  await writeFile(join(dir,'index.cjs'),`exports.PicGo=class { constructor(config){this.log={};this.config=config;} setConfig(){} async upload(files){const fs=require('fs');if(fs.readFileSync(files[0],'utf8')==='slow')await new Promise(r=>setTimeout(r,5000));return [{imgUrl:'https://images.example/'+require('path').basename(files[0])}];} };`);
  const settings={executable:bin,node:process.execPath,config};const first=await resolvePicGo(settings);
  const uploader=await createPicGoUploader(settings);
  assert.equal(await uploader.upload(Buffer.from('hello'),'png',signal()),'https://images.example/obridge-'+createHash('sha256').update('hello').digest('hex')+'.png');
  await writeFile(config,'{"picBed":{"current":"changed"}}');assert.notEqual((await resolvePicGo(settings)).scope,first.scope);
  const controller=new AbortController();setTimeout(()=>controller.abort(),100);
  await assert.rejects(uploader.upload(Buffer.from('slow'),'png',controller.signal),/取消/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('three distinct article images survive filename-based storage, old cache and a fresh uploader',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'obridge-picgo-images-'));
 try {
  const bin=join(dir,'picgo'),config=join(dir,'config.json'),storage=join(dir,'objects');
  await mkdir(storage);await writeFile(bin,'');await writeFile(config,'{}');
  await writeFile(join(dir,'package.json'),JSON.stringify({name:'picgo',main:'index.cjs'}));
  // A host that preserves the basename and overwrites an existing object, like OSS.
  await writeFile(join(dir,'index.cjs'),`exports.PicGo=class {
   constructor(){this.log={};} setConfig(){}
   async upload(files){const fs=require('fs'),path=require('path'),name=path.basename(files[0]);
    fs.copyFileSync(files[0],path.join(__dirname,'objects',name));
    return [{imgUrl:'https://images.example/'+name}];}
  };`);
  const settings={executable:bin,node:process.execPath,config};
  const uploader=await createPicGoUploader(settings),cache={};
  const contents=['first picture','second picture','last picture'];
  const html=contents.map((value,i)=>`<p>${i}<img alt="${i}" src="data:image/png;base64,${Buffer.from(value).toString('base64')}" width="${30+i}"></p>`).join('');
  // Emulate an upgrade with v1 entries already pointing to the overwritten image.png.
  for(const value of contents){
   const key=createHash('sha256').update('obridge-upload-v1\0'+uploader.scope+'\0').update(value).digest('hex');
   cache[key]='https://images.example/image.png';
  }
  const output=await uploadArticleImages(html,document,uploader,cache,{signal:signal()});
  const root=document.createElement('div');root.innerHTML=output;
  const images=[...root.querySelectorAll('img')];
  assert.equal(new Set(images.map(img=>img.src)).size,3);
  for(let i=0;i<images.length;i++){
   assert.equal(await readFile(join(storage,new URL(images[i].src).pathname.slice(1)),'utf8'),contents[i]);
   assert.equal(images[i].width,30+i);
  }
  // Repeated copies use cache; a new uploader/article cannot overwrite earlier objects.
  assert.equal(await uploadArticleImages(html,document,{scope:uploader.scope,upload(){throw Error('must use cache');}},cache,{signal:signal()}),output);
  const fresh=await createPicGoUploader(settings);
  const extra=await fresh.upload(Buffer.from('another article'),'png',signal());
  assert.ok(!images.some(img=>img.src===extra));
  for(let i=0;i<images.length;i++)assert.equal(await readFile(join(storage,new URL(images[i].src).pathname.slice(1)),'utf8'),contents[i]);
  assert.equal(await fresh.upload(Buffer.from(contents[0]),'png',signal()),images[0].src);
 }finally{await rm(dir,{recursive:true,force:true});}
});

const { loadDevicePicGoSettings, saveDevicePicGoSettings } = await import(pathToFileURL(resolve('.test-build/upload/device-picgo-settings.mjs')));
const memoryStorage = () => {
 const entries = new Map();
 return { getItem: key => entries.has(key) ? entries.get(key) : null, setItem: (key, value) => entries.set(key, value), entries };
};
test('PicGo paths are isolated between devices and vaults despite synced legacy settings', () => {
 const mac = memoryStorage(), windows = memoryStorage();
 const a = { executable: '/mac/picgo', node: '/mac/node', config: '/mac/config.json' };
 const b = { executable: 'C:\\tools\\picgo.cmd', node: 'C:\\tools\\node.exe', config: 'C:\\tools\\config.json' };
 saveDevicePicGoSettings('vault', a, mac); saveDevicePicGoSettings('vault', b, windows);
 assert.deepEqual(loadDevicePicGoSettings('vault', b, mac), a);
 assert.deepEqual(loadDevicePicGoSettings('vault', a, windows), b);
 assert.deepEqual(loadDevicePicGoSettings('another-vault', undefined, mac), {executable:'',node:'',config:''});
});
test('PicGo upgrade imports only files present on this machine, preserving local choices on later sync', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'obridge-local-paths-'));
 try {
  const config = join(directory, 'config.json'); await writeFile(config, '{}');
  const storage = memoryStorage();
  const value = loadDevicePicGoSettings('vault', {executable:directory,node:process.execPath,config}, storage);
  assert.deepEqual(value, {executable:'',node:process.execPath,config});
  assert.deepEqual(loadDevicePicGoSettings('vault', {executable:'elsewhere',node:'elsewhere',config:'elsewhere'}, storage), value);
  saveDevicePicGoSettings('vault', {executable:'',node:'',config:''}, storage);
  assert.deepEqual(loadDevicePicGoSettings('vault', {node:process.execPath,config}, storage), {executable:'',node:'',config:''});
 } finally {await rm(directory,{recursive:true,force:true});}
});
test('missing legacy paths stay empty after later sync and corrupt local storage is not overwritten', () => {
 const storage = memoryStorage();
 const value = loadDevicePicGoSettings('vault', {node:'/not-a-real-device/node'}, storage);
 assert.deepEqual(value, {executable:'',node:'',config:''});
 assert.deepEqual(loadDevicePicGoSettings('vault', {node:process.execPath}, storage), value);
 storage.setItem('obridge-picgo-paths-v1:broken','{');
 assert.throws(() => loadDevicePicGoSettings('broken', undefined, storage));
 assert.equal(storage.getItem('obridge-picgo-paths-v1:broken'),'{');
 assert.throws(() => saveDevicePicGoSettings('vault',value,{setItem(){throw Error('blocked')}}), /无法保存本机图床路径/);
});

test('Windows automatic discovery finds picgo.cmd in a custom PATH directory, while Mac skips it', async () => {
 const directory=await realpath(await mkdtemp(join(tmpdir(),'obridge-picgo-path-')));
 const platform=Object.getOwnPropertyDescriptor(process,'platform');
 const oldPath=process.env.PATH, oldAppData=process.env.APPDATA;
 try {
  const cmdDir=join(directory,'custom npm with spaces'),plainDir=join(directory,'plain core'),appData=join(directory,'appdata');
  for(const dir of [cmdDir,plainDir]){
   await mkdir(dir,{recursive:true});await writeFile(join(dir,'package.json'),JSON.stringify({name:'picgo'}));
  }
  await writeFile(join(cmdDir,'picgo.cmd'),'');await writeFile(join(plainDir,'picgo'),'');
  const config=join(directory,'config.json');await writeFile(config,'{}');
  process.env.PATH=cmdDir+(await import('node:path')).delimiter+plainDir;process.env.APPDATA=appData;
  const settings={executable:'',node:process.execPath,config};
  Object.defineProperty(process,'platform',{value:'win32',configurable:true});
  assert.equal((await resolvePicGo(settings)).module,cmdDir,'Windows must find .cmd in the first PATH directory outside APPDATA');
  assert.equal((await resolvePicGo({...settings,executable:join(plainDir,'picgo')})).module,plainDir,'explicit path retains priority');
  Object.defineProperty(process,'platform',{value:'darwin',configurable:true});
  assert.equal((await resolvePicGo(settings)).module,plainDir,'Mac must ignore .cmd and retain plain picgo lookup');
 } finally {
  Object.defineProperty(process,'platform',platform);
  if(oldPath===undefined)delete process.env.PATH;else process.env.PATH=oldPath;
  if(oldAppData===undefined)delete process.env.APPDATA;else process.env.APPDATA=oldAppData;
  await rm(directory,{recursive:true,force:true});
 }
});
