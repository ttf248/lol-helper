const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('shared modules do not import application windows', () => {
  const root = path.resolve(__dirname, '../src');
  const shared = path.join(root,'shared');
  const violations = [];
  for (const name of fs.readdirSync(shared, {recursive:true})) {
    if (!/\.(vue|ts)$/.test(name)) continue;
    const file = path.join(shared,name);
    const source = fs.readFileSync(file,'utf8');
    for (const [,id] of source.matchAll(/(?:from\s*|import\s*\(?\s*)["']([^"']+)["']/g)) {
      const target = id.startsWith('@/') ? path.resolve(root,id.slice(2)) : path.resolve(path.dirname(file),id);
      if (/^(main|background|recentMatch|queryMatch)[\\/]/.test(path.relative(root,target))) violations.push([name,id]);
    }
  }
  assert.deepEqual(violations,[]);
});
