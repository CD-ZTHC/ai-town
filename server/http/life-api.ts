// 生活系统的接口（docs/design/mmo-life.md）：都是规则，不调用模型
import type { Hono } from 'hono';
import { HttpError } from './util.ts';
import type { AppEnv, Ctx } from '../types/http.ts';
import type { Town } from '../sim.ts';
import { LifeError } from '../life/index.ts';

export function lifeRoutes(api: Hono<AppEnv>, { requireUser }: { requireUser: (c: Ctx) => void }): void {
  const town = (c: Ctx): Town => c.get('host').town;
  const wrap = (fn: (t: Town, uid: string, b: Record<string, unknown>) => unknown) => (c: Ctx) => {
    requireUser(c);
    const t = town(c);
    if (!t.life?.enabled) throw new HttpError(404, '这个世界还没有生活系统');
    try { return c.json(fn(t, c.get('vid')!, c.get('body') || {})); }
    catch (e) { if (e instanceof LifeError) throw new HttpError(e.status, e.message); throw e; }
  };
  api.get('/life', (c: Ctx) => {
    const t = town(c);
    const w = t.life?.world();
    if (!w) return c.json({ enabled: false });
    const vid = c.get('vid');
    const p = vid && t.avatars.mine(vid) ? t.life.profile(vid, t.avatars.mine(vid)!.name) : vid && t.life.state.players[vid] ? t.life.profile(vid) : null;
    return c.json({ enabled: true, ...w, me: p ? t.life.view(p) : null, board: t.life.board(p) });
  });
  api.post('/life/gather', wrap((t, uid, b) => t.life.gather(uid, String(b.node || ''))));
  api.post('/life/craft', wrap((t, uid, b) => t.life.craft(uid, String(b.recipe || ''))));
  api.post('/life/eat', wrap((t, uid, b) => t.life.eat(uid, String(b.item || ''), Number(b.tier) || 0)));
  api.post('/life/talk', wrap((t, uid, b) => t.life.talk(uid, String(b.npc || ''), String(b.kw || 'chat'))));
  api.post('/life/buy', wrap((t, uid, b) => t.life.buy(uid, String(b.npc || ''), String(b.item || ''), Number(b.n) || 1)));
  api.post('/life/sell', wrap((t, uid, b) => t.life.sell(uid, String(b.npc || ''), String(b.item || ''), Number(b.tier) || 0, Number(b.n) || 1)));
  api.post('/life/gift', wrap((t, uid, b) => t.life.gift(uid, String(b.npc || ''), String(b.item || ''), Number(b.tier) || 0)));
  api.post('/life/job', wrap((t, uid, b) => t.life.job(uid, String(b.npc || ''), String(b.op || ''))));
  api.post('/life/tool', wrap((t, uid, b) => t.life.tool(uid, String(b.npc || ''), String(b.skill || ''))));
  api.post('/life/dye', wrap((t, uid, b) => t.life.dye(uid, String(b.npc || ''), String(b.id || ''))));
  api.post('/life/weapon', wrap((t, uid, b) => t.life.weapon(uid, String(b.id || ''))));
  api.post('/life/guide', wrap((t, uid, b) => t.life.guide(uid, String(b.op || ''))));
  // 玩家当面交易（协议 /workspace/mmo-trade-protocol-draft.md）：会话只在内存里
  api.get('/life/trade', (c: Ctx) => {
    requireUser(c);
    const t = town(c);
    if (!t.life?.enabled) throw new HttpError(404, '这个世界还没有生活系统');
    return c.json({ ok: true, trade: t.life.trade.view(c.get('vid')!) });
  });
  api.post('/life/trade/invite', wrap((t, uid, b) => t.life.trade.invite(uid, String(b.to || ''))));
  api.post('/life/trade/accept', wrap((t, uid, b) => t.life.trade.accept(uid, String(b.tradeId || ''))));
  api.post('/life/trade/decline', wrap((t, uid, b) => t.life.trade.decline(uid, String(b.tradeId || ''))));
  api.post('/life/trade/offer', wrap((t, uid, b) => t.life.trade.offer(uid, String(b.tradeId || ''), b.coin, b.items)));
  api.post('/life/trade/ready', wrap((t, uid, b) => t.life.trade.ready(uid, String(b.tradeId || ''), b.ready)));
  api.post('/life/trade/cancel', wrap((t, uid, b) => t.life.trade.cancel(uid, String(b.tradeId || ''))));
  api.post('/life/say', wrap((t, uid, b) => t.life.say(uid, String(b.text || ''))));
}
