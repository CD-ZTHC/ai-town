// 世界页首屏品牌：public/index.html 里的标题、图标与加载文案写死的是云溪镇。
// 返回某个世界的页面时，按这个世界 world.json 里的 voice（name、ui.tagline）替换，
// 这样首屏加载动画在脚本执行前就显示这个世界自己的名字（例如镜川）。
// 只读世界包文件，不加载、不唤醒世界。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OFFICIAL_DIR, WORLD_ID_RE } from '../worlds/pack.ts';
import { get as setting } from '../settings/index.ts';
import { etagMatches } from './assets.ts';

/** 世界的叙述口吻里与首屏品牌有关的字段 */
export interface BrandVoice { name?: unknown; ui?: { tagline?: unknown } | null }

/** public/index.html 里写死的默认品牌（云溪镇） */
export const DEFAULT_BRAND = Object.freeze({ name: '云溪镇', seal: '云', tagline: '正在唤醒居民们的记忆……' });

const escHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const escXml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
/**
 * data: URI 放在双引号属性里：先做 XML 转义（SVG 文本），再把 URI 里有含义或会破坏属性的字符百分号编码。
 * '%' 必须最先处理。字母、数字与常见的非 ASCII 字符（中文）原样保留，和 index.html 里的写法一致。
 */
const escDataUri = (s: string): string => escXml(s).replace(/[%#?"'<>\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);

const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** 首屏品牌：世界名、印章（世界名的第一个字，按码点取，避免截断代理对）、加载文案；缺字段时回退到默认值 */
export function brandOf(voice: BrandVoice | null | undefined): { name: string; seal: string; tagline: string } {
  const name = clean(voice?.name) ?? DEFAULT_BRAND.name;
  const tagline = clean(voice?.ui?.tagline) ?? DEFAULT_BRAND.tagline;
  const seal = Array.from(name)[0] ?? DEFAULT_BRAND.seal;
  return { name, seal, tagline };
}

/** 把 index.html（可以是资源版本改写后的）里的品牌位置换成这个世界的。默认品牌时原样返回 */
export function brandHtml(html: string, voice: BrandVoice | null | undefined): string {
  const b = brandOf(voice);
  const name = escHtml(b.name);
  const seal = escHtml(b.seal);
  let out = html;
  if (b.name !== DEFAULT_BRAND.name) {
    out = out.replace(`<title>${DEFAULT_BRAND.name} · AI Town</title>`, () => `<title>${name} · AI Town</title>`);
    out = out.replace(`<h1>${DEFAULT_BRAND.name}</h1>`, () => `<h1>${name}</h1>`);
    out = out.replace(`<span class="brand-name">${DEFAULT_BRAND.name}</span>`, () => `<span class="brand-name">${name}</span>`);
  }
  if (b.seal !== DEFAULT_BRAND.seal) {
    out = out.replace(`font-family='serif'>${DEFAULT_BRAND.seal}</text>`, () => `font-family='serif'>${escDataUri(b.seal)}</text>`);
    out = out.replace(`<div class="load-logo">${DEFAULT_BRAND.seal}</div>`, () => `<div class="load-logo">${seal}</div>`);
    out = out.replace(`<span class="brand-icon">${DEFAULT_BRAND.seal}</span>`, () => `<span class="brand-icon">${seal}</span>`);
  }
  if (b.tagline !== DEFAULT_BRAND.tagline) {
    out = out.replace(`<p>${DEFAULT_BRAND.tagline}</p>`, () => `<p>${escHtml(b.tagline)}</p>`);
  }
  return out;
}

interface Cached { mtimeMs: number; size: number; voice: BrandVoice | null }
const cache = new Map<string, Cached>();

function readVoice(file: string): BrandVoice | null | undefined {
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { return undefined; }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.voice;
  let voice: BrandVoice | null = null;
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as { voice?: BrandVoice } | null;
    voice = json && typeof json === 'object' && json.voice && typeof json.voice === 'object' ? json.voice : null;
  } catch { voice = null; }
  if (cache.size > 256) cache.clear();
  cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, voice });
  return voice;
}

/**
 * 某个世界的 voice：官方世界包 worlds/<id>/world.json，用户世界 data/worlds/<id>/pack/world.json。
 * 找不到或读不出来时返回 null（页面保持默认品牌）。id 必须符合世界短名规则，避免路径穿越。
 */
export function worldVoice(id: string | null | undefined, { officialDir = OFFICIAL_DIR, dataDir = path.resolve(setting('DATA_DIR')) }: { officialDir?: string; dataDir?: string } = {}): BrandVoice | null {
  if (!id || !WORLD_ID_RE.test(id)) return null;
  const official = readVoice(path.join(officialDir, id, 'world.json'));
  if (official !== undefined) return official;
  const user = readVoice(path.join(dataDir, 'worlds', id, 'pack', 'world.json'));
  return user ?? null;
}

/**
 * 给世界页的静态响应换上这个世界的品牌。
 * 只处理 index.html 的 200 / 304；其他响应（404、405、说明页等）原样返回，状态码与响应头不变。
 * 内容没变（云溪镇或没有 voice）时原样返回，ETag 不变；变了就按新内容重算强 ETag 与 Content-Length，并重新判断条件请求。
 */
export async function brandWorldPage(req: Request, res: Response, voice: BrandVoice | null, original: () => Promise<string> | string): Promise<Response> {
  if (!voice || (res.status !== 200 && res.status !== 304)) return res;
  if (!/text\/html/.test(res.headers.get('content-type') || '')) return res;
  const before = res.status === 200 && req.method !== 'HEAD' ? await res.text() : await original();
  const after = brandHtml(before, voice);
  if (after === before) return res.status === 200 && req.method !== 'HEAD' ? new Response(before, res) : res;
  const body = Buffer.from(after, 'utf8');
  const headers = new Headers(res.headers);
  const etag = `"${crypto.createHash('sha256').update(body).digest('hex').slice(0, 16)}"`;
  headers.set('ETag', etag);
  if (etagMatches(req.headers.get('if-none-match'), etag)) {
    headers.delete('Content-Length');
    return new Response(null, { status: 304, headers });
  }
  headers.set('Content-Length', String(body.length));
  return new Response(req.method === 'HEAD' ? null : body, { status: 200, headers });
}
