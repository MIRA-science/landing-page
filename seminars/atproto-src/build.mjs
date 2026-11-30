// Builds ../atproto.js from entry.js with esbuild: one ES module, no outside requests, readable (not minified), with a
// header naming every bundled package and its version. The packages and their exact versions are pinned in
// package.json and package-lock.json beside this file. The build also writes LICENSES.txt, the licence text of each
// bundled package, and puts the MIT notices in full in the bundle's header.
//
// To rebuild, from this folder:
//   npm ci
//   node build.mjs
// then delete node_modules, so that it is not copied to the site. The same lockfile gives the same atproto.js.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'atproto.js');
const lines = (text) => text.replace(/\r\n/g, '\n').trim().split('\n');

const result = await build({
  entryPoints: [join(here, 'entry.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: false,
  legalComments: 'none',
  charset: 'utf8',
  metafile: true,
  write: false,
});

// The packages that ended up in the bundle, from esbuild's own list of inputs. A file belongs to the package of the
// last node_modules folder in its path, so a package nested inside another (such as a second nanoid under
// @atcute/oauth-crypto) is credited as itself, with its own version and licence.
function packageDirs(inputs) {
  const dirs = new Set();
  for (const raw of inputs) {
    const input = raw.replace(/\\/g, '/');
    const all = [...input.matchAll(/node_modules\/(?:@[^/]+\/)?[^/]+\//g)];
    if (all.length) {
      const last = all[all.length - 1];
      dirs.add(input.slice(0, last.index + last[0].length - 1));
    }
  }
  return [...dirs].sort();
}
const seen = new Map();
for (const rel of packageDirs(Object.keys(result.metafile.inputs))) {
  const dir = join(here, rel);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
  if (!file) throw new Error(`${rel} has no licence file`);
  const key = `${pkg.name}@${pkg.version}`;
  if (!seen.has(key)) seen.set(key, { name: pkg.name, version: pkg.version, license: pkg.license, text: lines(readFileSync(join(dir, file), 'utf8')) });
}
const packages = [...seen.values()].sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`));

writeFileSync(join(here, 'LICENSES.txt'), [
  'The licences of the npm packages bundled into ../atproto.js, written by build.mjs.',
  '',
  ...packages.flatMap((p) => [`==== ${p.name}@${p.version} (${p.license}) ====`, '', ...p.text, '']),
].join('\n'));

const header = [
  "// The seminars page's ATProto sign-in (OAuth, as a public browser client) and the calls it makes. Do not edit by hand:",
  '// it is built from atproto-src/entry.js by atproto-src/build.mjs. It bundles these npm packages, whose licence texts',
  '// are in atproto-src/LICENSES.txt:',
  ...packages.map((p) => `//   ${p.name}@${p.version} (${p.license})`),
  ...packages.filter((p) => p.license === 'MIT').flatMap((p) => ['//', `// ${p.name}@${p.version}:`, ...p.text.map((l) => `// ${l}`.trimEnd())]),
  '',
].join('\n');
writeFileSync(out, header + result.outputFiles[0].text);
console.log(`wrote ${out} (${statSync(out).size} bytes) with ${packages.length} packages`);
