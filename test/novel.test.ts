// 故事（世界史诗）的小说化：卷计划、人物卡、规则检查（引号、字数、重复、性别、称谓、开头）、玩家经历进素材、阅读器目录、日报已去掉
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatMessage } from '../server/types/llm.ts';
import type { ChatOptions } from '../server/llm.ts';

const { SETTINGS } = await import('../server/settings/schema.ts');
for (const k of Object.keys(SETTINGS)) delete process.env[k];
const llm = await import('../server/llm.ts');
const { Town } = await import('../server/sim.ts');
const { loadPack } = await import('../server/worlds/pack.ts');
const { unifyQuotes, genderSlips, noteWeight } = await import('../server/story/epic.ts');

llm.setMock(null);
const YX = loadPack(path.resolve('worlds/yunxi'));
const make = () => new Town({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'town-novel-')), worldId: 'yunxi', pack: YX, instantTalk: true, mods: [], seed: 7 });
type Reply = (messages: ChatMessage[], opts: ChatOptions) => unknown;
const mock = (table: Record<string, Reply>) => llm.setMock((messages, opts) => {
  const f = table[opts.label || ''];
  if (!f) throw new Error(`没有为「${opts.label}」准备回复`);
  return JSON.stringify(f(messages, opts));
});
const lastUser = (m: ChatMessage[]) => String(m.at(-1)?.content || '');
/** 每章不同的正文（够长、句子不重复） */
const body = (tag: string, open = '雨') => `${open}停了。${Array.from({ length: 120 }, (_, i) => `${tag}那天的第${i}件小事落在林晓雨的咖啡馆门口。`).join('')}`;

test('引号统一、性别检查只看紧跟人名的代词', () => {
  assert.equal(unifyQuotes('他说「好」，又说"走吧"。'), '他说“好”，又说“走吧”。');
  const cards = [{ name: '林晓雨', gender: '女', aliases: ['晓雨'] }, { name: '苏墨', gender: '男' }];
  assert.deepEqual(genderSlips('林晓雨点点头，她笑了。苏墨没说话，他走了。', cards), []);
  assert.equal(genderSlips('林晓雨点点头，他笑了。晓雨转过身，他又说。', cards).length, 1, '同一个人错两次才算');
  assert.deepEqual(genderSlips('林晓雨看着苏墨，他低下头。林晓雨叫住苏墨，他回头。', cards), [], '中间有别人的名字不算');
  assert.equal(noteWeight({ type: 'combat', text: '⚔️ 苏墨向影犬动手了' }), 0, '战斗过程不记');
  assert.equal(noteWeight({ type: 'combat', text: '💨 影灵被苏墨打散了' }), 1, '有结果的记');
  assert.equal(noteWeight({ type: 'levelup' }), 1);
});

test('云溪镇：世界包带人物卡；日报去掉了；史诗在生活世界里照常记账', () => {
  const town = make();
  assert.equal(town.epicSys.config().title, '云溪镇纪');
  assert.deepEqual(town.epicSys.config().chapter.words, [2200, 3200]);
  assert.equal(town.epicSys.cards().find((c) => c.name === '何月')!.gender, '女');
  assert.equal((town as unknown as Record<string, unknown>).makeNewspaper, undefined);
  assert.equal('newspapers' in town.initPayload(), false);
  // 玩家的经历：每人每天最多 3 条，名字带上「渡客」
  for (let i = 0; i < 5; i++) town.epicSys.playerNote('阿青', `✨ 驱散了影灵（${i}）`);
  const mine = town.epicNotes.filter((n) => n.kind === 'player');
  assert.equal(mine.length, 3);
  assert.ok(mine[0]!.text.startsWith('渡客「阿青」驱散了影灵'));
  town.stop();
});

test('卷计划 → 按节点写章 → 最后一个节点收卷，卷梗概固定；规则检查让模型改写', async (t) => {
  t.after(() => llm.setMock(null));
  const town = make();
  town.log('arrival', '🧳 一位渡客从镜湖上岸');
  let plans = 0, n = 0;
  const seen: string[] = [];
  mock({
    史诗分卷: (m) => {
      plans++;
      assert.ok(lastUser(m).includes('林晓雨：女，28岁'), '人物卡进了提示词');
      return { title: '萤火将至', focus: ['林晓雨', '苏墨'], beats: ['音乐会缺一个舞台', '苏墨答应帮忙写节目单', '萤火节当晚音乐会开场'], hook: '湖面上多了一盏不知谁放的灯' };
    },
    撰写史诗: (m) => {
      n++;
      const u = lastUser(m);
      seen.push(u);
      if (n === 1) return { title: '短', body: '太短了。', summary: 's', cast: [], tropes: [] };
      if (n === 2) return { title: '舞台', body: body('甲').replace('雨停了。', '林晓雨点点头，他笑了。晓雨转过身，他又说。'), summary: '晓雨在找舞台', cast: [{ name: '阿青', gender: '女', note: '刚上岸' }], tropes: ['雨夜'], beatDone: true };
      return { title: '舞台', body: body('乙'), summary: '晓雨在找舞台', cast: [{ name: '阿青', gender: '女', note: '刚上岸' }], tropes: ['雨夜', '旧信'], beatDone: true };
    },
  });
  const ch1 = await town.epicSys.write();
  assert.equal(plans, 1);
  assert.equal(n, 3, '太短（硬问题）和性别错（软问题）各改一次');
  assert.ok(seen[1]!.includes('正文太短') && seen[2]!.includes('林晓雨是女的'));
  assert.equal(ch1!.volume, 'v1');
  assert.equal(ch1!.volumeTitle, '第1卷 萤火将至');
  assert.ok(seen[0]!.includes('这一章要写的是节点 1'));
  assert.equal(town.epic.plan!.beats[0]!.done, true);
  assert.equal(town.epicSys.cards().find((c) => c.name === '阿青')!.gender, '女', '新人物的性别定下来');
  // 第二、三章：套路黑名单进提示词；最后一个节点写完收卷
  n = 10;
  mock({
    撰写史诗: (m) => {
      const u = lastUser(m);
      assert.ok(u.includes('不要再用：雨夜、旧信'));
      const last = u.includes('这是本卷最后一个节点');
      return { title: last ? '开场' : '节目单', body: body(last ? '丙' : '丁', last ? '灯' : '风'), summary: last ? '音乐会开场' : '苏墨写节目单', cast: [], tropes: ['灯'], beatDone: true, ...(last ? { volumeSummary: '第1卷「萤火将至」：萤火节前，晓雨四处张罗音乐会，苏墨帮忙，终于在湖边开了场。', hook: '谁在湖心点了第一盏灯？' } : {}) };
    },
  });
  town.log('arrival', '🧳 又一位渡客上岸');
  await town.epicSys.write();
  town.log('arrival', '🧳 第三位渡客上岸');
  const ch3 = await town.epicSys.write();
  assert.equal(ch3!.volume, 'v1');
  assert.equal(town.epic.volumes!.length, 1, '收卷');
  assert.ok(town.epic.synopsis.includes('第1卷「萤火将至」：萤火节前') && !town.epic.synopsis.includes('：第1卷'), '全书梗概由卷梗概拼出，卷名前缀不重复');
  assert.equal(town.epic.volumes![0]!.hook, '谁在湖心点了第一盏灯？');
  // 阅读器目录
  const shelf = town.epicSys.shelf();
  assert.equal(shelf.count, 3);
  assert.equal(shelf.volumes[0]!.title, '第1卷 萤火将至');
  assert.ok(shelf.volumes[0]!.summary.startsWith('萤火节前'));
  assert.deepEqual(shelf.latest, { part: 1, n: 3, title: '开场' });
  town.stop();
});

test('重复的句子和连续三章同样的开头会被要求改写（最后一次照收）', async (t) => {
  t.after(() => llm.setMock(null));
  const town = make();
  const prev = body('戊');
  for (let i = 1; i <= 2; i++) town.epicChapters.push({ part: 1, volume: 'v1', volumeTitle: '第1卷', n: i, title: 't', body: i === 2 ? prev : body(`己${i}`), summary: 's', from: 0, to: 0, beats: [], t: 0, tropes: [] });
  const r = town.epicSys.check({ body: prev });
  assert.equal(r.hard.length, 0);
  assert.ok(r.soft.some((s) => s.includes('和前几章一模一样')));
  assert.ok(r.soft.some((s) => s.includes('连续三章都以「雨停」开头')));
  assert.ok(town.epicSys.check({ body: body('庚').replace(/林晓雨/g, '周姨') }).soft.some((s) => s.includes('不要叫成「周姨」')));
  town.stop();
});

test('素材：模型写得慢、晚落地的日记和对话，下一次检查时补记（不按日期丢掉），记过的不重复', () => {
  const town = make();
  town.epicSys.dailyMaterial(1);
  assert.equal(town.epicNotes.filter((n) => n.kind === 'talk' || n.kind === 'diary').length, 0);
  // 第 1 天开始的对话、第 1 天晚上的日记，到第 2 天才写完
  town.convoLog.push({ id: 'late', a: 'lin', b: 'su', t: 600, where: 'cafe', summary: '晓雨请苏墨帮忙排节目', lines: [{ speaker: 'lin', text: '帮帮我呀' }] } as never);
  town.byId.lin!.diary.push({ day: 2, text: '今天苏墨答应帮忙了。' } as never);
  town.t = 1440 + 23 * 60 + 40;
  town.epicSys.dailyMaterial(2);
  town.epicSys.dailyMaterial(2);
  assert.equal(town.epicNotes.filter((n) => n.kind === 'talk').length, 1);
  assert.equal(town.epicNotes.filter((n) => n.kind === 'diary').length, 1);
  assert.ok(town.epicNotes.find((n) => n.kind === 'talk')!.text.includes('林晓雨：“帮帮我呀”'));
  town.stop();
});

test('长输出走流式：拼出正文，取 usage 与结束原因', async () => {
  const { openaiCompatible } = await import('../server/llm-providers.ts');
  let sent: Record<string, unknown> = {};
  const sse = ['data: {"choices":[{"delta":{"content":"{\\"body\\":\\"雨"}}]}', 'data: {"choices":[{"delta":{"content":"停了\\"}"},"finish_reason":"stop"}]}', 'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":7}}', 'data: [DONE]', ''].join('\n\n');
  const fetch = (async (_u: string, init: { body: string }) => { sent = JSON.parse(init.body); return new Response(sse, { headers: { 'content-type': 'text/event-stream' } }); }) as unknown as typeof globalThis.fetch;
  const p = openaiCompatible({ baseUrl: 'http://x/v1', apiKey: 'k', fetch });
  const r = await p.complete({ model: 'm', messages: [], json: true, stream: true });
  assert.equal(sent.stream, true);
  assert.equal(r.content, '{"body":"雨停了"}');
  assert.deepEqual(r.usage, { prompt: 5, completion: 7 });
  assert.equal(r.finishReason, 'stop');
});
