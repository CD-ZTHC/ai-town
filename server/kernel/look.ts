// 居民外观：把世界包或模型给出的外观整理成合法值（颜色、发型、眼型、衣着、配饰），缺的按 id 稳定地补默认值
import type { ModelJSON } from '../llm.ts';

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown, d: string): string => (HEX.test(String(v || '')) ? String(v).toLowerCase() : d);
const HAIR = ['long', 'short', 'messy', 'buzz', 'bun', 'spiky', 'braid', 'bob', 'ponytail', 'twin'];
const EYES = ['round', 'almond', 'bright', 'sleepy', 'smile'];
const OUTFITS = ['tunic', 'robe', 'dress', 'vest', 'jacket'];
const ACC = ['apron', 'strawhat', 'beard', 'glasses', 'coat', 'cap', 'earring', 'hairpin', 'qipao'];
const BUILDS = ['tall', 'short', 'stout'];
const SKIN = ['#f7d5bd', '#f3cfb3', '#e8b896', '#d9a88a', '#c68f6a', '#8d5a3c'];
const CLOTH = ['#d62c2c', '#4a90d9', '#5bb56b', '#e8a33d', '#8e6bb8', '#4db6ac', '#f06292', '#a1887f', '#607d8b'];
const hashStr = (s: unknown): number => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const pick = <T>(arr: readonly T[], seed: string): T => arr[hashStr(seed) % arr.length];

export function normalizeLook(raw: ModelJSON, id: string) {
  const look = raw && typeof raw === 'object' ? raw : {};
  return {
    skin: hex(look.skin, pick(SKIN, `${id}s`)), hair: hex(look.hair, '#3a2a1a'), hairStyle: HAIR.includes(look.hairStyle) ? look.hairStyle : pick(HAIR, id),
    shirt: hex(look.shirt, pick(CLOTH, `${id}c`)), pants: hex(look.pants, '#5a5a7a'), acc: (Array.isArray(look.acc) ? look.acc : []).filter((a: string) => ACC.includes(a)).slice(0, 2) as string[],
    ...(BUILDS.includes(look.build) ? { build: look.build as 'tall' | 'short' | 'stout' } : {}),
    // 眼型、衣着款式：写了才保留；没写的由前端按居民 id 作种子挑（art/character.js resolveLook）
    ...(EYES.includes(look.eyes) ? { eyes: look.eyes as string } : {}),
    ...(OUTFITS.includes(look.outfit) ? { outfit: look.outfit as string } : {}),
  };
}
