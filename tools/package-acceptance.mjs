import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { BlobReader, BlobWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';

const { version } = JSON.parse(await readFile('manifest.json', 'utf8'));
const obr3 = process.argv[2] === 'obr3';
const base = obr3 ? 'tests/fixtures/obr3' : 'tests/fixtures/boundaries';
const suffix = obr3 ? 'obr3-acceptance' : 'acceptance';
const names = [];
async function collect(directory = '') {
  for (const entry of await readdir(`${base}/${directory}`, { withFileTypes: true })) {
    const relative = directory + entry.name;
    if (entry.isDirectory()) await collect(relative + '/');
    else if (entry.isFile() && /\.(md|svg|excalidraw)$/.test(entry.name)) names.push(relative);
    else throw new Error('Unexpected acceptance file: ' + relative);
  }
}
await collect();
const sources = new Map(names.map(name => [name, `${base}/${name}`]));
sources.set('验收清单.md', obr3 ? 'docs/OBR3-ACCEPTANCE.md' : 'docs/BOUNDARY-ACCEPTANCE.md');
names.push('验收清单.md');
if (obr3) {
  sources.set('OBR3-RUNTIME-VERIFICATION.md', 'docs/OBR3-RUNTIME-VERIFICATION.md');
  names.push('OBR3-RUNTIME-VERIFICATION.md');
}
const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false });
const prefix = `OBridge-${version}-${suffix}/`;
for (const name of names.sort()) {
  await writer.add(prefix + name, new BlobReader(new Blob([await readFile(sources.get(name))])), {
    lastModDate: new Date('1980-01-01T00:00:00Z'), level: 0,
  });
}
const bytes = Buffer.from(await (await writer.close()).arrayBuffer());
await mkdir('dist', { recursive: true });
const filename = `obridge-${version}-${suffix}.zip`;
await writeFile('dist/' + filename, bytes);
const digest = createHash('sha256').update(bytes).digest('hex');
await writeFile('dist/' + (obr3 ? 'OBR3-' : '') + 'ACCEPTANCE-SHA256SUMS.txt', `${digest}  ${filename}\n`);
const reader = new ZipReader(new BlobReader(new Blob([await readFile('dist/' + filename)])), { useWebWorkers: false });
const entries = await reader.getEntries();
if (entries.length !== names.length) throw new Error('Acceptance file count mismatch');
for (const entry of entries) {
  if (!entry.filename.startsWith(prefix) || !names.includes(entry.filename.slice(prefix.length))) throw new Error('Unexpected ZIP entry');
  const data = Buffer.from(await (await entry.getData(new BlobWriter(), { checkSignature: true })).arrayBuffer());
  if (!data.equals(await readFile(sources.get(entry.filename.slice(prefix.length))))) throw new Error('Acceptance bytes mismatch');
}
await reader.close();
console.log(`Verified dist/${filename}: ${entries.length} files, SHA256 ${digest}`);
