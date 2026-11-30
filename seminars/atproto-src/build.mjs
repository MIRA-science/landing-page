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

// The packages that ended up in the bundle, from esbuild's own list of inputs.
const names = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input.replace(/\\/g, '/'));
  if (m) names.add(m[1]);
}
const packages = [...names].sort().map((name) => {
  const dir = join(here, 'node_modules', name);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
  if (!file) throw new Error(`${name} has no licence file`);
  return { name, version: pkg.version, license: pkg.license, text: lines(readFileSync(join(dir, file), 'utf8')) };
});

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
  ...packages.filter((p) => p.license === 'MIT').flatMap((p) => ['//', `// ${p.name}:`, ...p.text.map((l) => `// ${l}`.trimEnd())]),
  '',
].join('\n');
writeFileSync(out, header + result.outputFiles[0].text);
console.log(`wrote ${out} (${statSync(out).size} bytes) with ${packages.length} packages`);
