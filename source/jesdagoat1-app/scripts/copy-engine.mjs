import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageRoot = path.dirname(require.resolve('stockfish/package.json'));
const target = path.join(root, 'public', 'engines');
await mkdir(target, { recursive: true });
for (const filename of ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']) {
  await copyFile(path.join(packageRoot, 'bin', filename), path.join(target, filename));
}
await copyFile(path.join(packageRoot, 'Copying.txt'), path.join(root, 'STOCKFISH-GPL-3.0.txt'));
console.log('Copied Stockfish 19 lite-single engine + GPL text.');
