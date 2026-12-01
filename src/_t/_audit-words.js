// 一次性审计：旧词表（product.js CAT_RULES）里的裸单字
// 项目铁律：「用途 / 关键词规则禁止裸单字」（第 39 条），裸单字会抢走大量商品。
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'product.js'), 'utf-8');
const re = /key:\s*'([a-z]+)',\s*label:/g;
let m;
const cats = [];
while ((m = re.exec(src))) cats.push({ cat: m[1], at: m.index });
console.log('品类数', cats.length);
let found = 0;
for (let i = 0; i < cats.length; i++) {
  const start = cats[i].at;
  const end = i + 1 < cats.length ? cats[i + 1].at : src.length;
  const chunk = src.slice(start, end);
  const wm = chunk.match(/words:\s*\[([\s\S]*?)\]/);
  if (!wm) continue;
  const items = wm[1].split(',').map(s => s.trim().replace(/^'/, '').replace(/'$/, '')).filter(Boolean);
  const single = items.filter(w => [...w].length === 1);
  if (single.length) { console.log(`  ${cats[i].cat} 裸单字: ${single.join(' ')}`); found += single.length; }
}
console.log(found ? `合计 ${found} 个裸单字` : '无裸单字');
