// make-builtin.js —— 构建时把聚合音源拆成 19 个独立脚本，内嵌进插件静态资源
// 用法: node make-builtin.js <aggregate.js路径> <输出builtin.js路径>
const fs = require('fs');

const src = process.argv[2];
const out = process.argv[3];
if (!src || !out) { console.error('用法: node make-builtin.js <aggregate.js> <builtin.js>'); process.exit(1); }

const text = fs.readFileSync(src, 'utf8');

// 拆分逻辑（与注入脚本一致）：支持新版 JSON 数组格式 + 旧版静态内联格式
function splitAggregate(text) {
  const out = [];
  const em = text.match(/const EMBEDDED\s*=\s*(\[)/);
  if (em) {
    const st = text.indexOf('[', em.index);
    let depth = 0, inStr = false, esc = false, en = -1;
    for (let k = st; k < text.length; k++) {
      const ch = text.charAt(k);
      if (inStr) { if (esc) { esc = false; continue; } if (ch === '\\') { esc = true; continue; } if (ch === '"') inStr = false; continue; }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '[') depth++; else if (ch === ']') { depth--; if (depth === 0) { en = k; break; } }
    }
    if (en > st) {
      try {
        const arr = JSON.parse(text.slice(st, en + 1));
        const seen = {};
        arr.forEach((x) => {
          if (!x || !x.code) return;
          let nm = (x.code.match(/@name\s+([^\n\r*]+)/) || [])[1] || x.name || 'source';
          nm = nm.trim();
          let finalName = nm;
          if (seen[nm]) finalName = nm + '-' + String(x.id || '').slice(0, 6);
          seen[nm] = (seen[nm] || 0) + 1;
          const body = x.code.replace(/@name\s+[^\n\r*]+/, '@name ' + finalName);
          out.push({ filename: (x.id || ('s' + out.length)) + '.js', content: body });
        });
        if (out.length) return out;
      } catch (e) { /* fallback */ }
    }
  }
  // 旧格式
  const re = /\{\s*\n\s*id:\s*"([a-z0-9]+)",\s*\n\s*name:\s*"([^"]+)",/g;
  let m, starts = [];
  while ((m = re.exec(text)) !== null) starts.push({ id: m[1], name: m[2], pos: re.lastIndex });
  const marker = 'init: function (globalThis, lx, console) {';
  starts.forEach((s) => {
    const i = text.indexOf(marker, s.pos);
    if (i < 0) return;
    const bodyStart = i + marker.length;
    let depth = 1, j = bodyStart, inStr = null, esc = false, inLine = false, inBlock = false;
    while (j < text.length && depth > 0) {
      const c = text.charAt(j), n = text.charAt(j + 1);
      if (inLine) { if (c === '\n') inLine = false; j++; continue; }
      if (inBlock) { if (c === '*' && n === '/') { inBlock = false; j += 2; continue; } j++; continue; }
      if (inStr) { if (esc) { esc = false; j++; continue; } if (c === '\\') { esc = true; j++; continue; } if (c === inStr) inStr = null; j++; continue; }
      if (c === '/' && n === '/') { inLine = true; j += 2; continue; }
      if (c === '/' && n === '*') { inBlock = true; j += 2; continue; }
      if (c === '"' || c === "'" || c === '`') { inStr = c; j++; continue; }
      if (c === '{') depth++; else if (c === '}') depth--;
      j++;
    }
    if (depth === 0) {
      let body = text.slice(bodyStart, j - 1).trim();
      const nm = (body.match(/@name\s+([^\n\r*]+)/) || [])[1];
      if (nm) {
        const clean = nm.trim();
        if (out.some((o) => o.srcName === clean)) body = body.replace(/@name\s+[^\n\r*]+/, '@name ' + clean + '-' + s.id.slice(0, 6));
        out.push({ filename: s.id + '.js', content: body, srcName: clean });
      }
    }
  });
  return out;
}

const parts = splitAggregate(text);
if (!parts.length) { console.error('未拆出任何子源'); process.exit(1); }

// 生成内嵌脚本：JSON.stringify 保证字符串字面量安全（含引号/换行/特殊字符）
const js = 'window.__LXM_BUILTIN_PARTS__=' + JSON.stringify(parts.map((p) => ({ filename: p.filename, content: p.content }))) + ';\n';
fs.writeFileSync(out, js, 'utf8');
console.log('内嵌音源生成: ' + parts.length + ' 个脚本, ' + Buffer.byteLength(js) + ' 字节 -> ' + out);
