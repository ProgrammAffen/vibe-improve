import {cp, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join, sep} from 'node:path';

export async function preparePdfResources(root, target) {
  for (const name of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    await cp(join(root, 'node_modules/pdfjs-dist', name), join(target, 'pdfjs', name), {recursive: true});
  }
}

/** Include attribution for the open-source editor and its installed dependencies. */
export async function packageEditorLicenses(root, target) {
  await mkdir(target, {recursive: true});
  const modules = join(root, 'node_modules');
  const queue = ['@tiptap/core', '@tiptap/react', '@tiptap/pm', '@tiptap/starter-kit', '@tiptap/markdown', '@tiptap/extension-mathematics', '@tiptap/extension-code-block', 'katex', 'pdfjs-dist', 'mermaid']
    .map(name => join(modules, name));
  const visited = new Set(), entries = [];
  while (queue.length) {
    const directory = queue.shift();
    if (visited.has(directory)) continue;
    visited.add(directory);
    const manifest = join(directory, 'package.json');
    const pkg = JSON.parse(await readFile(manifest, 'utf8'));
    const name = pkg.name;
    const notices = (await readdir(directory)).filter(file => /^(license|copying|notice|ofl)([.\-_]|$)/i.test(file));
    if (!notices.length) throw new Error(`Missing dependency notice: ${name}`);
    // Mermaid and the editor may use different versions of the same package.
    const nested = directory === join(modules, name) ? '' : pkg.version;
    const output = join(target, name.replaceAll('/', '__'), nested);
    await mkdir(output, {recursive: true});
    for (const file of notices) await cp(join(directory, file), join(output, file), {recursive: true});
    entries.push({name, version: pkg.version, license: pkg.license, notices: notices.map(file => join(nested, file))});
    const resolve = createRequire(manifest).resolve;
    const peers = Object.keys(pkg.peerDependencies ?? {}).filter(peer => ['react', 'react-dom', 'katex'].includes(peer));
    for (const dependency of [...Object.keys(pkg.dependencies ?? {}), ...peers]) {
      const parent = resolve.paths(dependency)?.find(path => (path === modules || path.startsWith(modules + sep)) && existsSync(join(path, dependency, 'package.json')));
      if (!parent) throw new Error('Missing editor dependency: ' + dependency);
      queue.push(join(parent, dependency));
    }
  }
  await writeFile(join(target, 'manifest.json'), JSON.stringify(entries.sort((a,b) => a.name.localeCompare(b.name)), null, 2) + '\n');
  return entries;
}
