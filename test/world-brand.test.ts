// 世界页首屏品牌：/w/:world/ 返回的 index.html 按世界的 voice 替换标题、图标印章与加载文案
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { SETTINGS } = await import('../server/settings/schema.ts');
for (const k of Object.keys(SETTINGS)) delete process.env[k];
const { Town } = await import('../server/sim.ts');
const { WorldHost } = await import('../server/worlds/host.ts');
const { createApp, SECURITY_HEADERS } = await import('../server/http/app.ts');
const { brandHtml, brandOf, worldVoice } = await import('../server/http/brand.ts');
const settings = await import('../server/settings/index.ts');

type Page = { ok: true } | { ok: false; status: number; html: string };
function multiApp() {
  return createApp({
    publicDir: 'public',
    worlds: {
      lobby: true, defaultId: () => 'yunxi',
      resolve: () => { throw new Error('页面不应加载世界'); },
      page: (_c, id): Page => (['jingchuan', 'yunxi', 'evil-world', 'bare-world'].includes(id) ? { ok: true } : { ok: false, status: 404, html: '<p>没有找到这个世界</p>' }),
      health: () => ({}),
    },
  });
}

const pick = (html: string, re: RegExp): string | undefined => re.exec(html)?.[1];
const parts = (html: string) => ({
  title: pick(html, /<title>(.*?)<\/title>/),
  favicon: pick(html, /font-family='serif'>(.*?)<\/text>/),
  loadLogo: pick(html, /<div class="load-logo">(.*?)<\/div>/),
  h1: pick(html, /<div id="loading">[\s\S]*?<h1>(.*?)<\/h1>/),
  tagline: pick(html, /<div id="loading">[\s\S]*?<p>(.*?)<\/p>/),
  brandIcon: pick(html, /<span class="brand-icon">(.*?)<\/span>/),
  brandName: pick(html, /<span class="brand-name">(.*?)<\/span>/),
});
const checkSecurity = (r: Response) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    // 资源版本打开时，HTML 的 CSP 会多放行注入的 import map（按内容哈希），其余指令不变
    if (k === 'Content-Security-Policy') { assert.ok((r.headers.get(k) || '').startsWith("default-src 'self'; script-src 'self'"), k); assert.ok((r.headers.get(k) || '').includes("frame-ancestors 'self'"), k); continue; }
    assert.equal(r.headers.get(k), v, k);
  }
  assert.match(r.headers.get('content-type') || '', /^text\/html/);
};

test('镜川：/w/jingchuan/ 与 /w/jingchuan/index.html 首屏显示镜川的品牌与加载文案', async () => {
  const app = multiApp();
  for (const p of ['/w/jingchuan/', '/w/jingchuan/index.html']) {
    const r = await app.request(p);
    assert.equal(r.status, 200, p);
    checkSecurity(r);
    const html = await r.text();
    assert.deepEqual(parts(html), { title: '镜川 · AI Town', favicon: '镜', loadLogo: '镜', h1: '镜川', tagline: '风车正在转动，炉火刚刚点亮……', brandIcon: '镜', brandName: '镜川' }, p);
    assert.ok(!html.includes('云溪镇'), `${p} 不应再有云溪镇`);
    assert.ok(!html.includes('正在唤醒居民们的记忆……'), `${p} 不应再有云溪镇的加载文案`);
    assert.match(html, /<canvas id="world">/);
    assert.equal(Number(r.headers.get('content-length')), Buffer.byteLength(html));
  }
});

test('镜川：HEAD 与条件请求按替换后的内容处理', async () => {
  const app = multiApp();
  const get = await app.request('/w/jingchuan/');
  const etag = get.headers.get('etag')!;
  const yunxiEtag = (await app.request('/w/yunxi/')).headers.get('etag')!;
  assert.notEqual(etag, yunxiEtag);
  const head = await app.request('/w/jingchuan/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('etag'), etag);
  assert.equal(head.headers.get('content-length'), get.headers.get('content-length'));
  assert.equal((await head.text()).length, 0);
  assert.equal((await app.request('/w/jingchuan/', { headers: { 'if-none-match': etag } })).status, 304);
  assert.equal((await app.request('/w/jingchuan/index.html', { method: 'HEAD', headers: { 'if-none-match': etag } })).status, 304);
  // 旧的（替换前）ETag 不能命中 304
  const stale = await app.request('/w/jingchuan/', { headers: { 'if-none-match': yunxiEtag } });
  assert.equal(stale.status, 200);
  assert.match(await stale.text(), /<title>镜川 · AI Town<\/title>/);
});

test('云溪镇：/w/yunxi/ 与单世界模式的 / 保持原来的首屏，内容与 ETag 不变', async (t) => {
  const app = multiApp();
  const direct = await app.request('/w/yunxi/index.html');
  const directHtml = fs.readFileSync('public/index.html', 'utf8');
  for (const p of ['/w/yunxi/', '/w/yunxi/index.html']) {
    const r = await app.request(p);
    assert.equal(r.status, 200);
    checkSecurity(r);
    const body = await r.text();
    assert.equal(r.headers.get('etag'), direct.headers.get('etag'), p);
    // 页面内容只多了资源版本的改写（?v=、import map），品牌位置与原文件一致
    for (const re of [/<title>.*?<\/title>/, /<link rel="icon"[^>]*>/, /<div class="load-logo">.*?<\/div>/, /<h1>.*?<\/h1>/, /<span class="brand-icon">.*?<\/span>/, /<span class="brand-name">.*?<\/span>/]) {
      assert.equal(re.exec(body)?.[0], re.exec(directHtml)?.[0], `${p} ${re}`);
    }
    assert.deepEqual(parts(body), parts(directHtml), p);
  }
  assert.deepEqual(parts(directHtml), { title: '云溪镇 · AI Town', favicon: '云', loadLogo: '云', h1: '云溪镇', tagline: '正在唤醒居民们的记忆……', brandIcon: '云', brandName: '云溪镇' });
  assert.match(await (await app.request('/')).text(), /世界大厅/, '多世界模式的 / 是大厅');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'town-brand-'));
  const host = new WorldHost({ id: 'yunxi', makeTown: () => new Town({ dataDir: dir }) });
  t.after(() => host.close({ save: false }));
  const single = createApp({ hostFor: () => host, publicDir: 'public' });
  const root = await single.request('/');
  assert.equal(root.status, 200);
  checkSecurity(root);
  assert.deepEqual(parts(await root.text()), parts(directHtml));
});

test('关闭资源版本时同样按世界替换，云溪镇不变', async () => {
  settings._setForTest({ ASSET_VERSIONING: false });
  try {
    assert.equal(settings.get('ASSET_VERSIONING'), false);
    const app = multiApp();
    const j = await app.request('/w/jingchuan/');
    assert.equal(parts(await j.text()).h1, '镜川');
    const y = await app.request('/w/yunxi/');
    assert.equal(await y.text(), fs.readFileSync('public/index.html', 'utf8'));
  } finally {
    settings._setForTest({});
  }
});

test('不存在的世界仍返回原来的说明页与状态码', async () => {
  const app = multiApp();
  const r = await app.request('/w/nope-world/');
  assert.equal(r.status, 404);
  assert.match(await r.text(), /没有找到这个世界/);
});

test('特殊字符：voice 里的 < > & " \' # % 在 HTML、属性与 SVG data URI 里都被严格转义', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  const evil = `<script>&"'#%`;
  const out = brandHtml(html, { name: evil, ui: { tagline: `<img src=x onerror=alert(1)>"'` } });
  assert.ok(!out.includes('<script>&'), '不能注入标签');
  assert.ok(!out.includes('<img src=x'));
  const p = parts(out);
  assert.equal(p.title, '&lt;script&gt;&amp;&quot;&#39;#% · AI Town');
  assert.equal(p.h1, '&lt;script&gt;&amp;&quot;&#39;#%');
  assert.equal(p.brandName, '&lt;script&gt;&amp;&quot;&#39;#%');
  assert.equal(p.tagline, '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;');
  assert.equal(p.loadLogo, '&lt;');
  assert.equal(p.brandIcon, '&lt;');
  assert.equal(p.favicon, '&lt;');
  // 印章本身是需要编码的字符时
  const href = (s: string) => pick(brandHtml(html, { name: s }), /<link rel="icon" href="([^"]*)"/)!;
  assert.equal(pick(brandHtml(html, { name: '#x' }), /font-family='serif'>(.*?)<\/text>/), '%23');
  assert.equal(pick(brandHtml(html, { name: '%x' }), /font-family='serif'>(.*?)<\/text>/), '%25');
  assert.equal(pick(brandHtml(html, { name: '"x' }), /font-family='serif'>(.*?)<\/text>/), '&quot;');
  assert.equal(pick(brandHtml(html, { name: "'x" }), /font-family='serif'>(.*?)<\/text>/), '&apos;');
  assert.equal(pick(brandHtml(html, { name: '&x' }), /font-family='serif'>(.*?)<\/text>/), '&amp;');
  for (const s of ['#x', '"x', '<x', 'a b']) {
    const h = href(s);
    assert.equal((h.match(/"/g) || []).length, 0, '不能提前结束属性');
    const seal = /font-family='serif'>(.*?)<\/text>/.exec(h)![1];
    assert.ok(!/[<>"'#%]/.test(seal.replace(/%[0-9A-F]{2}/g, '')), `印章位置不能有裸的特殊字符：${seal}`);
  }
  // 属性整体仍能被解析成一个值
  assert.match(href('"x'), /^data:image\/svg\+xml,/);
});

test('回退：缺少 name 或 tagline 时用默认值；印章按码点取首字', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  assert.equal(brandHtml(html, null), html);
  assert.equal(brandHtml(html, {}), html);
  assert.equal(brandHtml(html, { name: '  ', ui: { tagline: '' } }), html);
  assert.deepEqual(brandOf({ name: '镜川' }), { name: '镜川', seal: '镜', tagline: '正在唤醒居民们的记忆……' });
  assert.deepEqual(brandOf({ ui: { tagline: '出发……' } }), { name: '云溪镇', seal: '云', tagline: '出发……' });
  assert.equal(brandOf({ name: '𐍈abc' }).seal, '𐍈');
  const onlyTagline = brandHtml(html, { ui: { tagline: '出发……' } });
  assert.equal(parts(onlyTagline).h1, '云溪镇');
  assert.equal(parts(onlyTagline).tagline, '出发……');
});

test('读取 voice：官方包与用户世界包；非法 id 不读文件', () => {
  assert.equal(worldVoice('jingchuan')?.name, '镜川');
  assert.equal(worldVoice('yunxi')?.name, '云溪镇');
  assert.equal(worldVoice('../../etc'), null);
  assert.equal(worldVoice('no-such-world'), null);
  assert.equal(worldVoice(null), null);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'town-brand-data-'));
  fs.mkdirSync(path.join(data, 'worlds', 'user-world', 'pack'), { recursive: true });
  fs.writeFileSync(path.join(data, 'worlds', 'user-world', 'pack', 'world.json'), JSON.stringify({ voice: { name: '旅人村', ui: { tagline: '稍等……' } } }));
  assert.deepEqual(worldVoice('user-world', { dataDir: data }), { name: '旅人村', ui: { tagline: '稍等……' } });
});
