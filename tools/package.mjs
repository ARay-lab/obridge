import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { BlobReader, BlobWriter, ZipWriter, ZipReader } from '@zip.js/zip.js';

const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
if (manifest.id !== 'obridge' || manifest.name !== 'OBridge' || manifest.version !== pkg.version) {
  throw new Error('OBridge package identity and manifest must agree.');
}
const names = ['main.js', 'manifest.json', 'styles.css', 'LICENSE', 'NOTICE.md', 'README.md', 'MATHJAX-LICENSE.txt'];
const resources = [];
for (const kind of ['themes', 'highlights']) {
  resources.push(`${kind}.json`);
  for (const file of (await readdir(`resources/${kind}`)).sort()) {
    if (!/^[a-zA-Z0-9_-]+\.css$/.test(file)) throw new Error('Unexpected resource filename: ' + file);
    resources.push(`${kind}/${file}`);
  }
}
const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false });
for (const name of names) {
  await writer.add(`obridge/${name}`, new BlobReader(new Blob([await readFile(name)])), {
    lastModDate: new Date('1980-01-01T00:00:00Z'), level: 0,
  });
}
for (const relative of resources) {
  await writer.add(`obridge/assets/${relative}`, new BlobReader(new Blob([await readFile(`resources/${relative}`)])), {
    lastModDate: new Date('1980-01-01T00:00:00Z'), level: 0,
  });
}
const blob = await writer.close();
const bytes = Buffer.from(await blob.arrayBuffer());
const archiveName = `obridge-${manifest.version}.zip`;
await mkdir('dist', { recursive: true });
await writeFile(`dist/${archiveName}`, bytes);
const digest = createHash('sha256').update(bytes).digest('hex');
await writeFile('dist/SHA256SUMS.txt', `${digest}  ${archiveName}\n`);

const reader = new ZipReader(new BlobReader(new Blob([await readFile(`dist/${archiveName}`)])), { useWebWorkers: false });
const entries = await reader.getEntries();
const expected = [...names.map(name => `obridge/${name}`), ...resources.map(name => `obridge/assets/${name}`)].sort();
if (JSON.stringify(entries.map(entry => entry.filename).sort()) !== JSON.stringify(expected)) throw new Error('Unexpected archive contents.');
for (const entry of entries) {
  const relative = entry.filename.slice('obridge/'.length);
  const source = relative.startsWith('assets/') ? 'resources/' + relative.slice(7) : relative;
  const extracted = Buffer.from(await (await entry.getData(new BlobWriter(), { checkSignature: true })).arrayBuffer());
  if (!extracted.equals(await readFile(source))) throw new Error('Archive bytes mismatch: ' + relative);
}
const manifestEntry = entries.find(entry => entry.filename === 'obridge/manifest.json');
const exportedManifest = JSON.parse(await (await manifestEntry.getData(new BlobWriter())).text());
if (exportedManifest.id !== manifest.id || exportedManifest.version !== manifest.version) throw new Error('Archive manifest mismatch.');
await reader.close();
console.log(`Verified dist/${archiveName}: ${entries.length} files, ${bytes.length} bytes, SHA256 ${digest}`);
