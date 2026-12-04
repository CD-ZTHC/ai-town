// 精灵入口：居民与旅人用矢量捏人（art/character.js），异界生物与怪物用部件拼出来的怪物生成器（art/monster.js）。
import { buildCharacter, makePortrait as portrait, makeBust as bust, SPR_W, SPR_H } from './art/character.js';
import { buildMonster } from './art/monster.js';
export { SPR_W, SPR_H };
/** 一帧精灵的逻辑尺寸（人物 20×34，怪物 24×24） */
export const sprSize = (img) => [img.lw || SPR_W, img.lh || SPR_H];

/** 人物：{ frame(pose, dir, i), down/up/right/left }；带 bodyPlan 的是怪物：{ down:[4 帧], …, palette } */
export function buildSprites(look, seed = '') {
  return look.bodyPlan ? buildMonster(look) : buildCharacter(look, seed);
}

/** 对话框里的半身像与头像：用矢量画法直接画大图 */
export const makeBust = (look, seed, bg, size) => bust(look, seed, bg, size);
export const makePortrait = (look, seed, bg, size) => portrait(look, seed, bg, size);
