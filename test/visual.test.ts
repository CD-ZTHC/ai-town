// 视觉体验（云溪镇视觉方案）：设计令牌只有一份、字体自托管、没有外部字体请求
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PUB = path.join(import.meta.dirname, '..', 'public');
const read = (rel: string) => fs.readFileSync(path.join(PUB, rel), 'utf8');
const PAGES = ['index.html', 'lobby.html', 'reset.html', 'admin/index.html', 'admin/login.html'];

test('设计令牌：每个页面都先引 tokens.css；颜色令牌只在 tokens.css 里定义一次', () => {
  for (const p of PAGES) {
    const html = read(p);
    const t = html.indexOf('tokens.css'), s = Math.max(html.indexOf('site.css'), html.indexOf('style.css'));
    assert.ok(t > 0 && t < s, `${p} 应在页面样式之前引入 tokens.css`);
  }
  for (const css of ['style.css', 'site.css', 'modes.css', 'adventure.css']) {
    assert.doesNotMatch(read(css), /^\s*--(glass|text|accent|paper|serif|font):/m, `${css} 不应重复定义颜色/字体令牌`);
  }
  assert.match(read('tokens.css'), /--paper:/);
  assert.match(fs.readFileSync(path.join(PUB, '..', 'server/http/pages.ts'), 'utf8'), /tokens\.css/);
});

test('字体：自托管思源宋体子集 + OFL 许可；页面与样式里不再请求 Google Fonts', async () => {
  const woff = fs.readFileSync(path.join(PUB, 'fonts/yunxi-serif-regular.woff2'));
  assert.equal(woff.subarray(0, 4).toString('latin1'), 'wOF2');
  assert.ok(woff.length < 1.5 * 1024 * 1024, `字体子集应小于 1.5 MB（现在 ${(woff.length / 1024).toFixed(0)} KB）`);
  assert.match(read('fonts/OFL.txt'), /SIL Open Font License/);
  const all = [...PAGES, 'style.css', 'site.css', 'modes.css', 'adventure.css', 'tokens.css'].map(read).join('\n');
  assert.doesNotMatch(all, /fonts\.(googleapis|gstatic)\.com/);
  assert.doesNotMatch(all, /ZCOOL|Ma Shan Zheng/);
  const { SECURITY_HEADERS, MIME } = await import('../server/http/app.ts');
  assert.doesNotMatch(SECURITY_HEADERS['Content-Security-Policy'], /googleapis|gstatic/);
  assert.match(SECURITY_HEADERS['Content-Security-Policy'], /font-src 'self';/);
  assert.equal(MIME['.woff2'], 'font/woff2');
});

test('纸面对白：一句一行、名字在前、玩家记作「你」，文本都经过转义', async () => {
  const { lineHTML, noteHTML } = await import('../public/js/ui/transcript.js');
  assert.equal(lineHTML({ from: 'agent', text: '午安，旅人。' }, '何月'), '<div class="msg agent"><b>何月</b><span>午安，旅人。</span></div>');
  assert.equal(lineHTML({ from: 'user', text: '<b>hi</b>' }, '何月'), '<div class="msg user"><b>你</b><span>&lt;b&gt;hi&lt;/b&gt;</span></div>');
  assert.match(lineHTML({ from: 'agent', text: '午安，旅人。' }, '<i>', '午安'), /<b>&lt;i&gt;<\/b><span>午安<\/span>/, '逐字出现时只显示截短的文本');
  assert.equal(noteHTML('……'), '<div class="msg sys">……</div>');
  assert.equal(noteHTML('想了想', 'agent typing'), '<div class="msg agent typing">想了想</div>');
});

test('头顶表情：初见不冒、变化后亮 4 秒再淡出；选中 / 悬停时常亮', async () => {
  const { badgeAlpha, BADGE_MS, BADGE_FADE_MS } = await import('../public/js/render/util.js');
  const memo = {};
  assert.equal(badgeAlpha(memo, 'lin', '☕', 0), 0, '第一次见到不算变化');
  assert.equal(badgeAlpha(memo, 'lin', '☕', 0, true), 1, '选中时常亮');
  assert.equal(badgeAlpha(memo, 'lin', '😊', 1000), 1, '表情变了就冒出来');
  assert.equal(badgeAlpha(memo, 'lin', '😊', 1000 + BADGE_MS - 1), 1);
  const mid = badgeAlpha(memo, 'lin', '😊', 1000 + BADGE_MS + BADGE_FADE_MS / 2);
  assert.ok(mid > 0.4 && mid < 0.6, `淡出中 ${mid}`);
  assert.equal(badgeAlpha(memo, 'lin', '😊', 1000 + BADGE_MS + BADGE_FADE_MS), 0);
  assert.equal(badgeAlpha(memo, 'chen', '🌾', 99999), 0, '每个人分开记');
});

test('晕影：白天为 0，黄昏与夜里逐渐加深，但不超过 0.45', async () => {
  const { vignetteStrength, skyAt } = await import('../public/js/render.js').then(async (r) => ({ ...r, ...(await import('../public/js/render/util.js')) }));
  assert.equal(vignetteStrength(skyAt(12 * 60, 'sunny')), 0);
  const dusk = vignetteStrength(skyAt(18 * 60, 'sunny')), night = vignetteStrength(skyAt(23 * 60, 'sunny'));
  assert.ok(dusk > 0 && night > 0.3, `dusk=${dusk} night=${night}`);
  for (let m = 0; m < 1440; m += 13) for (const w of ['sunny', 'storm']) assert.ok(vignetteStrength(skyAt(m, w)) <= 0.45);
  assert.equal(vignetteStrength(undefined), 0);
});

test('体型：高 / 矮的行映射与壮的列映射都正好 27 行 / 20 列，脚的位置基本不动', async () => {
  const { BUILD_ROWS, STOUT_COLS, SPR_W, SPR_H } = await import('../public/js/sprites.js');
  for (const [k, rows] of Object.entries(BUILD_ROWS)) {
    assert.equal(rows.length, SPR_H, `${k} 应有 ${SPR_H} 行`);
    assert.ok(rows.every((r) => r >= -1 && r < SPR_H), k);
  }
  assert.equal(STOUT_COLS.length, SPR_W);
  assert.equal(BUILD_ROWS.short.indexOf(25), 25, '矮：鞋底那一行不动');
  assert.equal(BUILD_ROWS.tall.indexOf(25), 26, '高：鞋底只下移 1 行');
  const { normalizeLook } = await import('../server/kernel/look.ts');
  assert.equal(normalizeLook({ build: 'stout' }, 'x').build, 'stout');
  assert.equal('build' in normalizeLook({ build: 'giant' }, 'x'), false, '未知体型丢掉');
});

test('对比度：纸面与墨面上的正文、次要文字都达到 WCAG AA（4.5:1）', () => {
  const css = read('tokens.css');
  const v = (k: string) => new RegExp(`--${k}:\\s*([^;]+);`).exec(css)![1].trim();
  const rgb = (c: string): number[] => {
    const m = /^#([0-9a-f]{6})$/i.exec(c);
    if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
    const r = /rgba?\(([^)]+)\)/.exec(c)!; return r[1].split(',').map(Number);
  };
  // 半透明的墨面按最坏情况算：盖在最亮的纸色 / 浅草地上
  const over = (fg: string, bg: number[]) => { const [r, g, b, a = 1] = rgb(fg); return [r, g, b].map((x, i) => x * a + bg[i] * (1 - a)); };
  const lum = (c: number[]) => { const f = (x: number) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const paper = rgb(v('paper'));
  for (const k of ['paper-ink', 'paper-muted', 'seal']) assert.ok(ratio(rgb(v(k)), paper) >= 4.5, `${k} 在纸上 ${ratio(rgb(v(k)), paper).toFixed(2)}`);
  for (const bright of [rgb('#f4ead6'), rgb('#88b268')]) {
    const glass = over(v('glass'), bright);
    for (const k of ['text', 'muted', 'accent']) assert.ok(ratio(rgb(v(k)), glass) >= 4.5, `${k} 在墨面上 ${ratio(rgb(v(k)), glass).toFixed(2)}`);
  }
});
