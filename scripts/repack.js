// repack.js —— 重算 plugin.json 的 entryHash / zipHash
// 用法: node repack.js <buildDir>
const { createHash } = require('crypto');
const { readFileSync, writeFileSync, readdirSync, statSync } = require('fs');
const { join, relative, posix } = require('path');

const dir = process.argv[2] || process.cwd();
function sha(b) { return createHash('sha256').update(b).digest('hex'); }

// entryHash = sha256(main 文件: main.jsc 或 main.js)
const mainFile = ['main.jsc', 'main.js'].map(f => join(dir, f)).find(f => { try { statSync(f); return true; } catch (e) { return false; } });
if (!mainFile) { console.error('找不到 main.jsc / main.js'); process.exit(1); }
const entryHash = sha(readFileSync(mainFile));

// zipHash = 规范化: 排除 plugin.json，路径排序，逐文件 path+'\n'+sha256+'\n' 再 sha256
const entries = [];
function walk(d) {
  for (const item of readdirSync(d)) {
    const full = join(d, item);
    if (statSync(full).isDirectory()) walk(full);
    else {
      const rel = posix.normalize(relative(dir, full).replace(/\\/g, '/'));
      if (rel === 'plugin.json' || rel === 'orig.zip' || rel.endsWith('.zip')) continue;
      entries.push({ path: rel, hash: sha(readFileSync(full)) });
    }
  }
}
walk(dir);
entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const h = createHash('sha256');
for (const e of entries) h.update(e.path + '\n' + e.hash + '\n');
const zipHash = h.digest('hex');

const pjPath = join(dir, 'plugin.json');
const pj = JSON.parse(readFileSync(pjPath, 'utf8'));
pj.entryHash = entryHash;
pj.zipHash = zipHash;
writeFileSync(pjPath, JSON.stringify(pj, null, 2) + '\n', 'utf8');
console.log('entryHash=' + entryHash);
console.log('zipHash=' + zipHash);
console.log('files=' + entries.map(e => e.path).join(','));
