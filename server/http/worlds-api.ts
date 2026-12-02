// 世界大厅与世界管理接口（多世界设计 §11「世界」）：/api/worlds/*
import { Hono } from 'hono';
import { HttpError } from './util.ts';
import { authorize } from '../accounts/authz.ts';
import { keywordCheck, sanitize } from '../guard.ts';
import { quota } from '../accounts/quota.ts';
import { get as setting } from '../settings/index.ts';
import { STORYTELLERS } from '../kernel/spec.ts';
import type { AppEnv, Ctx } from '../types/http.ts';
import type { Accounts } from '../accounts/index.ts';
import type { WorldRegistry } from '../worlds/registry.ts';
import type { WorldManager } from '../worlds/manager.ts';
import type { AuditEntry } from '../types/account.ts';
import type { World, WorldSettings } from '../types/world.ts';

/** 世界接口的依赖（server/index.ts 传入） */
export interface WorldsDeps {
  registry: WorldRegistry;
  manager: WorldManager;
  accounts?: Accounts | null;
  audit?: ((e: AuditEntry) => void) | null;
}

export function worldsApi(deps: WorldsDeps): Hono<AppEnv> {
  const api = new Hono<AppEnv>();
  deps = { audit: deps.accounts ? (e: AuditEntry) => deps.accounts!.audit(e) : null, ...deps };
  const { registry, manager, accounts } = deps;
  const card = (w: World) => {
    const h = manager.get(w.id);
    return {
      id: w.id, title: w.title, summary: w.summary, sourceTitle: w.sourceTitle, rating: w.rating, official: w.official, status: w.status,
      viewers: h ? h.clients.size : 0, running: Boolean(h && !h.town.idle), day: h?.town.day ?? null,
      publishedAt: w.publishedAt,
      // 故事完结（docs/design/epic-outline.md §4）：运行中的以世界为准，没加载的看登记
      ended: h ? (h.town.endState.ended ? { title: h.town.endState.ended.title, kind: h.town.endState.ended.kind } : null) : (w.settings?.ended as { title: string; kind: string } | null) || null,
      part: h ? h.town.endState.part : (w.settings?.ended as { part?: number } | null)?.part || 1,
    };
  };

  // 大厅：公开、且管理员启用了的世界（WORLDS_ENABLED），支持按关键词筛选
  api.get('/', (c) => {
    const q = String(c.req.query('q') || '').trim().slice(0, 30);
    const rating = String(c.req.query('rating') || '');
    const list = registry.list({ status: 'public' })
      .filter((w) => manager.enabled(w.id))
      .filter((w) => !q || w.title.includes(q) || w.summary.includes(q) || w.sourceTitle.includes(q))
      .filter((w) => !rating || w.rating === rating)
      .map(card);
    const offset = Math.max(0, Number(c.req.query('offset') || 0));
    return c.json({ total: list.length, list: list.slice(offset, offset + 48), capacity: { running: manager.loaded.size } });
  });


  // ---------- 管理（管理员；世界的 owner 也可以）：暂停 / 恢复、世界设置 ----------
  const owned = (c: Ctx): World => {
    const w = registry.get(c.req.param('id'));
    const ok = authorize(c.get('who') || {}, 'world.manage', w);
    if (!w || ok !== true) throw new HttpError(w ? 403 : 404, w ? ok as string : '世界不存在');
    return w;
  };
  const act = (c: Ctx, w: World, action: string, detail: object = {}) => deps.audit?.({ actor: c.get('user')?.id || 'admin', action, target: w.id, detail });

  api.post('/:id/pause', (c) => {
    const w = owned(c);
    if (w.status !== 'public') throw new HttpError(409, '只有公开的世界可以暂停');
    registry.setStatus(w.id, 'paused', '创建者暂停了这个世界');
    act(c, w, 'world.pause');
    return c.json({ ok: true });
  });
  api.post('/:id/resume', (c) => {
    const w = owned(c);
    if (w.status !== 'paused') throw new HttpError(409, '世界没有暂停');
    registry.setStatus(w.id, 'public', '');
    act(c, w, 'world.resume');
    return c.json({ ok: true });
  });
  // 世界设置：标题、简介、人员流动开关、叙事者、分级、死亡预算、Mod
  api.patch('/:id/settings', (c) => {
    const w = owned(c);
    const b = c.get('body');
    const patch: { title?: string; summary?: string; settings?: WorldSettings } = {};
    if (b.title !== undefined) patch.title = sanitize(b.title, 40);
    if (b.summary !== undefined) patch.summary = sanitize(b.summary, 300);
    for (const t of [patch.title, patch.summary]) if (t && !keywordCheck(t, 'epic').ok) throw new HttpError(422, '这段文字不太合适');
    const settings: WorldSettings = {};
    // 世界级设置（§14.8）：叙事者、Mod；分级改动要在授予范围内（管理员可以改任何世界）
    if (b.migration !== undefined) settings.migration = Boolean(b.migration);
    if (b.epic !== undefined) settings.epic = Boolean(b.epic);
    if (b.storyteller !== undefined) { if (!STORYTELLERS.includes(b.storyteller)) throw new HttpError(400, '未知叙事者'); settings.storyteller = b.storyteller; }
    if (b.rating !== undefined && c.get('admin')) {
      if (!['cozy', 'adventure', 'epic', 'dark', 'tragic'].includes(String(b.rating))) throw new HttpError(400, '未知分级');
      settings.rating = String(b.rating);
    }
    // 死亡预算（每 3 天最多几名具名角色死亡）：只有管理员能改
    if (b.deathNamed !== undefined && c.get('admin')) {
      const n = Number(b.deathNamed);
      if (!Number.isInteger(n) || n < 0 || n > 20) throw new HttpError(400, '死亡预算应为 0~20 的整数');
      settings.deathNamed = n;
    }
    if (b.mods !== undefined && c.get('admin')) settings.mods = (Array.isArray(b.mods) ? b.mods : []).map(String).slice(0, 12);
    // 官方世界：管理员改过的标题 / 简介记下来，重启时不被世界包覆盖；resetOverrides 恢复为世界包的值（下次启动时生效）
    if (w.official) {
      const o: NonNullable<WorldSettings['overrides']> = { ...(w.settings?.overrides || {}) };
      if (patch.title !== undefined) o.title = true;
      if (patch.summary !== undefined) o.summary = true;
      for (const k of Array.isArray(b.resetOverrides) ? b.resetOverrides : []) if (k === 'title' || k === 'summary') delete o[k as 'title'];
      if (JSON.stringify(o) !== JSON.stringify(w.settings?.overrides || {})) settings.overrides = o;
    }
    if (Object.keys(settings).length) patch.settings = settings;
    const next = registry.update(w.id, patch);
    act(c, w, 'world.settings', patch);
    // 叙事者、Mod、分级要重新加载世界才生效；人员流动开关直接生效
    const running = manager.get(w.id);
    if (running && settings.migration !== undefined) running.town.worldSettings.migration = settings.migration;
    if (running && settings.epic !== undefined) running.town.worldSettings.epic = settings.epic;
    if (running && settings.deathNamed !== undefined) running.town.worldSettings.deathNamed = settings.deathNamed;
    const reload = Object.keys(settings).some((k) => !['migration', 'deathNamed', 'epic'].includes(k));
    if (reload) manager.close(w.id, '世界设置已修改');
    return c.json({ ok: true, world: next });
  });

  // ---------- 举报（§10.2）：登录用户可以举报世界、角色或单条动态；有效举报达到阈值自动转为不公开 ----------
  api.post('/:id/report', (c) => {
    const w = registry.get(c.req.param('id'));
    if (!w || !['public', 'unlisted', 'paused'].includes(w.status)) throw new HttpError(404, '世界不存在');
    const u = c.get('user');
    if (!u || u.id === 'u_local' && setting('PUBLIC_MODE')) throw new HttpError(401, '登录后才能举报', { login: true });
    const q = quota(c.get('who'), 'report');
    if (!q.ok) throw new HttpError(429, q.message!, { retryAfter: q.retryAfter });
    const b = c.get('body');
    const target = String(b.target || 'world').slice(0, 60);
    if (!/^(world|persona:[a-z0-9_]{2,32}|log:\d{1,9}|newspaper:\d{1,4})$/.test(target)) throw new HttpError(400, '举报对象不合法');
    const reason = sanitize(b.reason, 200);
    if (reason.length < 2) throw new HttpError(400, '说说为什么要举报');
    const db = registry.db;
    // 同一个人对同一个世界 24 小时内只算一次
    if (db.prepare('SELECT id FROM reports WHERE world_id = ? AND reporter = ? AND created_at > ?').get(w.id, u.id, Date.now() - 86400_000)) return c.json({ ok: true, duplicate: true });
    db.prepare('INSERT INTO reports (world_id, target, reason, reporter, created_at) VALUES (?, ?, ?, ?, ?)').run(w.id, target, reason, u.id, Date.now());
    // 有效举报：7 天内、未处理、不同的举报人
    const n = (db.prepare('SELECT COUNT(DISTINCT reporter) AS n FROM reports WHERE world_id = ? AND handled_at IS NULL AND created_at > ?').get(w.id, Date.now() - 7 * 86400_000) as { n: number }).n;
    if (!w.official && w.status === 'public' && n >= setting('REPORT_UNLIST_THRESHOLD')) {
      registry.setStatus(w.id, 'unlisted', `收到 ${n} 份举报，暂时不在大厅公开，等待管理员处理`);
      deps.audit?.({ actor: 'system', action: 'world.unlisted', target: w.id, detail: { reports: n } });
    }
    return c.json({ ok: true });
  });

  // 发布前可以换短名（发布后不可修改，保证分享出去的链接长期有效）
  return api;
}
