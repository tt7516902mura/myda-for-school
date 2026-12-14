// `npm run build`
//  1. Tailwind CSS をビルドして assets/tailwind.css を作る
//  2. assets/ 以下のファイル一覧と内容から、sw.js のキャッシュ名とプリキャッシュ一覧を書き換える
// 生成物はリポジトリに含めるので、デプロイ先でビルドは不要です。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const bin = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tailwindcss.cmd' : 'tailwindcss');
if (!existsSync(bin)) { console.error('先に `npm install` を実行してください'); process.exit(1); }

execFileSync(bin, ['-c', 'tailwind.config.js', '-i', 'src/tailwind.input.css', '-o', 'assets/tailwind.css', '--minify'],
  { cwd: root, stdio: 'inherit' });

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p); else files.push(p);
  }
})(join(root, 'assets'));
files.push(join(root, 'manifest.json'));

const hash = createHash('sha256');
const urls = files.map((p) => { hash.update(readFileSync(p)); return '/' + relative(root, p).split(sep).join('/'); });
const version = 'myda-' + hash.digest('hex').slice(0, 10);

const swPath = join(root, 'sw.js');
const sw = readFileSync(swPath, 'utf8').replace(
  /\/\/ BEGIN GENERATED[\s\S]*?\/\/ END GENERATED/,
  `// BEGIN GENERATED\nconst CACHE = '${version}';\nconst PRECACHE = ${JSON.stringify(urls, null, 2)};\n// END GENERATED`
);
writeFileSync(swPath, sw);
console.log(`sw.js を更新しました（${version} / ${urls.length}ファイル）`);
