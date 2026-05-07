'use strict';
const fs = require('fs');
const path = require('path');
const [,, file, fnName] = process.argv;
const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function findFnEnd(src, fnStart) {
  let depth = 0, parenDepth = 0, i = fnStart, fnEnd = -1, inBody = false;
  while (i < src.length) {
    const c = src[i];
    if (!inBody) {
      if (c === '(') parenDepth++;
      else if (c === ')') parenDepth--;
      else if (c === '{' && parenDepth === 0) { inBody = true; depth = 1; }
    } else {
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) { fnEnd = i + 1; break; } }
    }
    i++;
  }
  return fnEnd;
}

const marker = 'function ' + fnName + '(';
const start = src.indexOf(marker);
if (start === -1) { console.error('NOT FOUND: ' + fnName); process.exit(1); }
const end = findFnEnd(src, start);
const body = src.slice(start, end);
console.log('=== ' + fnName + ' [' + body.length + ' chars] ===');
console.log(body);
