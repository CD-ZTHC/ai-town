# 新 MMORPG 世界：决定记录、世界说明与上线清单

> 状态：**文档草案**（2026-12-10，拾卷；同日按架构师·幕僚长猫猫头子给出的决定更新）。只写文档，没有改代码、没有连接服务器 town、没有部署。
> 核对基准：
> - 集成分支 `feat/mmo-world`（= `origin/main` `8b8abe7`）和文档分支 `docs/mmo-world`：`worlds/` 下仍只有 5 个世界包（`yunxi`、`night-watch`、`dawn-march`、`little-red`、`pangu`），**没有** `jingchuan`。
> - 新世界包 `worlds/jingchuan/` 只在镇芯的工作树 `/workspace/ai-town-core-dev`（分支 `feat/mmo-core`）里。任务转述时它还没提交；截至本文核对时（2026-12-10 17:40 左右，UTC+8），镇芯已在本地提交 3 个提交：`0ab3432`（战斗第二阶段规则）、`3319745`（叙事开关生效与成长可视化数据）、`7ad8290`（新增镜川世界包并下线叙事），都还没有进集成分支。
> 写法：已经写下或已经实现的内容注明出处；决定按来源分开写（§1.1 用户决定、§1.2 猫猫头子给出的决定）；还没定或还没核对的写 **待定** / **待核对**。

相关文档：[镜川：生活向 MMORPG 第一版](mmo-life.md) · [驱影：生活世界的战斗](combat-life.md) · [即时战斗内核](combat.md) · [冒险、成长与战斗](adventure.md) · [界面模式](ui-modes.md) · [多世界设计](multi-world.md) · [世界史诗与大纲](epic-outline.md) · 设计页「MMORPG 方向设计与第一版」

---

## 1. 决定记录

### 1.1 用户决定（2026-12-10，经架构师·幕僚长猫猫头子转述）

| # | 决定 | 说明 |
| --- | --- | --- |
| 1 | **新建一个 MMORPG 世界，之后再下线云溪镇** | 对应方案 B：新建一个官方世界，**不**原地重置 `yunxi`。顺序是先让新世界上线，再下线云溪镇 |
| 2 | **叙事内容整体下线** | 范围见 §1.2 第 2 条和 §2.4 |
| 3 | **第一阶段按方案顺序一起推进** | 按既有方案的阶段顺序推进第一阶段。方案里各阶段的范围以设计页「技能系统与战斗系统规划 → 分阶段计划」和 [mmo-life.md](mmo-life.md) 为准，本文不重新排期 |

游戏模式参考 Mabinogi，只借机制，不借名字、文本和美术（[mmo-life.md](mmo-life.md) §2、设计页「借鉴了什么」）。

分工（猫猫头子安排）：集成分支 `feat/mmo-world`；镇芯做服务端，绘町做前端，鉴微做测试；拾卷在 `docs/mmo-world` 上写文档。

### 1.2 架构师·幕僚长猫猫头子 2026-12-10 给出的决定

以下是猫猫头子给出的决定，**不是**用户本人直接确认过的记录。第 6 条的授权同样只是猫猫头子的说法。

| # | 决定 | 说明 |
| --- | --- | --- |
| 1 | **新世界短名 `jingchuan`，显示名「镜川」，世界包 `worlds/jingchuan/`** | 内容以云溪镇为蓝本复制后改造：主区域仍叫 `town`，镇上显示为「镜川镇」；暗月界默认开放。它**不是**设计页里的「河灯夜镇」，河灯夜镇仍是另一个尚未开工的题目 |
| 2 | **「叙事内容整体下线」只对新世界 `jingchuan` 生效** | 不改云溪镇，也不删除叙事代码。做法是关掉开关，并去掉新世界里的叙事数据：剧情线、剧情弧、萤火节倒计时，以及居民的 LLM 日程、日记、反思、史诗和对话。**世界史诗和「📜 故事」算叙事**，在镜川关掉。云溪镇在下线前保持原样 |
| 3 | **云溪镇的生活进度不迁移到新世界** | 新世界从空白进度开始，账号保留 |
| 4 | **线上设置的实际值稍后核对** | 线上 `WORLDS_ENABLED`、`PINNED_WORLDS`、`DEFAULT_WORLD`、`REALTIME` 的实际值，等本机验证通过、准备上线时再核对。现在不连接 town |
| 5 | **镜川的叙事数据现状（猫猫头子所述）** | 镜川目前没有剧情弧，`threads` 为空；萤火节还在镜川的 `calendar` 里，猫猫头子已让镇芯去掉 |
| 6 | **推进方式（猫猫头子所述的授权）** | 猫猫头子说用户已表示后续不用再等他确认、由架构师负责。据此：本机验证通过后由架构师推进；仍然只走功能分支；禁止 force push；下线云溪镇前先把备份拷到机器外；不删除云溪镇存档 |

---

## 2. 新 MMORPG 世界说明

### 2.1 已经定下的

| 项 | 内容 | 出处 |
| --- | --- | --- |
| 与云溪镇的关系 | 新建一个官方世界；云溪镇的存档不动，之后再单独下线 | §1.1 决定 1 |
| 短名与世界包 | `jingchuan`，`worlds/jingchuan/` | §1.2 第 1 条 |
| 显示名 | 世界显示名「镜川」；镇上（主区域 `town`）显示为「镜川镇」 | §1.2 第 1 条 |
| 内容来源 | 以云溪镇为蓝本复制后改造；暗月界默认开放 | §1.2 第 1 条 |
| 与河灯夜镇 | 镜川**不是**设计页里的「河灯夜镇」；河灯夜镇仍是另一个尚未开工的题目 | §1.2 第 1 条 |
| 玩家进度 | 云溪镇的生活进度不迁移；镜川从空白进度开始，账号保留 | §1.2 第 3 条 |
| 叙事 | 只在镜川整体下线叙事；云溪镇下线前保持原样，不删除叙事代码 | §1.2 第 2 条 |
| 游戏模式 | 参考 Mabinogi：无职业，技能靠用来练，满 100 升一段 | [mmo-life.md](mmo-life.md) §2 |
| 世界设定 | **镜川**：一条把天空倒映得一清二楚的长河；玩家是**渡客**，从镜湖码头上岸；货币是**铜钱**；技能段位从「未入门 → 九品 → … → 一品」 | [mmo-life.md](mmo-life.md) §3；`worlds/yunxi/life.json` 的 `world` 字段（`name: 镜川`、`player: 渡客`、`coin: 铜钱`、`town: 云溪镇`） |
| 生活循环 | 采集 → 制作 → 卖给店主 / 打工交差 / 送礼 → 铜钱与好感；熟练度满 100 升段 | [mmo-life.md](mmo-life.md) §4 |
| 驱影战斗 | 夜里（19:00–05:30）出现影灵、影犬；防御 / 重击 / 反击互相克制（猜拳）；打散影子掉影晶；昏倒在诊所醒来，不掉东西 | [combat-life.md](combat-life.md) §1–§3 |
| 后台推演 | 有生活数据（`life.json`）的世界默认关掉上帝视角的后台推演；`life.json` 里写 `"directors": true` 可以打开 | [mmo-life.md](mmo-life.md) §6；`server/life/spec.ts`（`directors` 默认 `false`）；`server/sim.ts`（`god = !this.life?.directorsOff`） |

说明：在早先的设计里，「镜川」是设定上的世界名，「云溪镇」是镜川里的起点小镇（[mmo-life.md](mmo-life.md) §3）。按 §1.2 第 1 条，新世界的显示名定为「镜川」，镇上改叫「镜川镇」。

### 2.2 现有代码里可以复用的（截至 `8b8abe7`）

- **官方世界包**：仓库 `worlds/<id>/`，至少有 `world.json`；可以带 `map.json`、`arcs/`、`bible.json`、`outline.json`（`server/worlds/pack.ts` `loadPack`）。
- **生活系统**：`worlds/<id>/life.json` 存在才开生活系统（`server/life/spec.ts`）。在 `8b8abe7` 里只有 `yunxi` 有 `life.json`；镇芯本地的 `feat/mmo-core` 里 `jingchuan` 也有 `life.json`。
- **云溪镇生活数据的规模**（`worlds/yunxi/life.json`）：11 个技能，其中 6 个生活技能（采集、伐木、钓鱼、烹饪、编织、木工）和 5 个战斗技能（战斗基础、防御、重击、反击、萤火弹）；18 个配方；30 种物品；2 种影子怪（影灵、影犬）。[mmo-life.md](mmo-life.md) 和设计页里还写着「6 技能」，已经过时。
- **启用开关**：官方世界包要写进 `WORLDS_ENABLED` 并重启才会登记和运行（`server/index.ts`、`server/worlds/enabled.ts`）。
- **先不公开的新世界**：世界包写 `"listed": false` 时，第一次登记为「不公开」（有链接才能看），管理员再在面板里切成「公开」（`server/worlds/registry.ts` `ensureOfficial`）。现有的 `pangu` 就是这样。可以用来在上线前让管理员先试玩。

### 2.3 镜川世界包现状（截至核对时）

只读核对镇芯工作树 `/workspace/ai-town-core-dev`（`feat/mmo-core`，HEAD `7ad8290`，2026-12-10 17:38 UTC+8）。集成分支 `feat/mmo-world` 和 `docs/mmo-world` 里没有这个世界包。

| 项 | 决定（§1.2） | 截至核对时的现状 | 是否一致 |
| --- | --- | --- | --- |
| 短名 | `jingchuan` | `world.json` 的 `id` 是 `jingchuan` | 一致 |
| 世界显示名 | 「镜川」 | `meta.name` 是「镜川」；但 `voice.name` 是「镜川镇」。官方世界登记时，大厅标题取的是 `voice.name`（`server/index.ts`：`title: p.world.voice.name`），所以大厅里可能显示成「镜川镇」 | **不一致（待镇芯确认）** |
| 镇上显示名 | 主区域 `town`，显示「镜川镇」 | `map.json` 里 `town` 的 `name` 是「镜川镇」；`life.json` 的 `world.town` 也是「镜川镇」 | 一致 |
| 内容来源 | 以云溪镇为蓝本复制后改造 | 有 `world.json`、`map.json`、`bible.json`、`life.json`，`arcs/` 目录为空 | 一致 |
| 暗月界 | 默认开放 | `map.json` 里 `moonrealm` 写了 `"open": true`；区域是否开放的规则是：世界标记优先，否则看区域声明（`server/sim/regions.ts` `isRegionOpen`）。云溪镇的 `moonrealm` 没有写 `open`，默认仍关 | 一致 |
| 剧情弧 | 没有剧情弧（猫猫头子所述） | `arcs/` 为空，`world.json` 里也没有 `arcs` | 一致 |
| 剧情线 | `threads` 为空（猫猫头子所述） | `world.json` 的 `threads` 是 `[]` | 一致 |
| 萤火节倒计时 | 猫猫头子说萤火节还在镜川的 `calendar` 里，已让镇芯去掉 | `calendar.events` 是 `[]`；云溪镇的 `calendar.events` 仍有 `firefly`（萤火节，`countdown: true`）。镇芯的测试 `test/mmo-core-phase1.test.ts` 也断言镜川没有萤火节、云溪镇保持不变 | **截至核对时已去掉** |
| 萤火节 / 「云溪」的文字残留 | 去掉萤火节倒计时 | 文字里仍有提及：「萤火节」在 `world.json` 15 处、`bible.json` 6 处、`life.json` 3 处（包括 `lore.summary`「这个周六晚上是一年一度的「萤火节」」、居民的目标与记忆、`voice.ui.sampleEvents`）；「云溪」在 `world.json` 13 处（包括 `lore.summary` 开头「云溪镇是一个依山傍水的小镇」、支柱「云溪镇的温馨底色不可改变」、地点「云溪图书馆」「云溪诊所」） | **残留（是否清理待确认）** |
| 叙事开关 | 关掉居民的 LLM 日程、日记、反思、史诗和对话 | `life.json` 写了 `"directors": false` 和 `"narrative": {"scheduleLlm": false, "diary": false, "reflect": false, "epic": false, "conversations": false}` | 一致（见 §2.4） |
| 史诗配置 | 史诗算叙事，在镜川关掉 | `world.json` 仍有 `epic` 配置（书名「镜川札记」）；续写由 `narrative.epic` 关掉 | 配置保留，开关关闭 |
| 大厅公开 | 未涉及 | 没有写 `listed: false`，第一次登记会是「公开」 | — |

### 2.4 叙事内容在镜川的下线范围与实现现状

范围（§1.2 第 2 条）：只对 `jingchuan` 生效；不改云溪镇；不删除叙事代码；做法是关掉开关并去掉新世界里的叙事数据。世界史诗和「📜 故事」算叙事，在镜川关掉。

| 功能 / 入口 | 位置 | 镜川截至核对时 | 云溪镇 |
| --- | --- | --- | --- |
| 叙事导演、人员流动、议会、大纲维护 | `server/sim.ts`（`god = !this.life?.directorsOff`） | 由 `directors: false` 关掉 | 生活世界同样默认关掉后台导演 |
| 世界架构师 | `plugins/builtin/architect/architect.ts` | 同上，`directorsOff` 时不跑 | 同上 |
| 居民 LLM 日程 | `server/sim/planning.ts` | `narrative.scheduleLlm: false` → 只用规则兜底日程，不调 LLM | `yunxi/life.json` 没有 `narrative`，缺省全开 |
| 日记 | `server/sim.ts` | `narrative.diary: false` → 跳过写日记与整理 | 缺省全开 |
| 反思 | `server/sim/cognition.ts` | `narrative.reflect: false` → 跳过 | 缺省全开 |
| 世界史诗 | `server/sim.ts` | `narrative.epic: false` → 不再续写 | `8b8abe7` 里「史诗不算导演：生活世界里也照常续写」；镇芯改动后条件是 `!this.life?.enabled || this.life.narrative.epic`，缺省仍续写 |
| 居民之间的对话 | `server/sim.ts`（`checkConversations`）、`server/sim/social.ts` | `narrative.conversations: false` → 不再检查、发起居民之间的自发对话 | 缺省全开 |
| 「📜 故事」入口（前端） | `public/index.html` `#btn-story`、`#life-story`；`public/js/hud.js` 命令面板 | 镇芯的 `feat/mmo-core` 没有改前端。绘町的工作树 `/workspace/ai-town-client-dev`（`feat/mmo-client`，未提交）里有改动：`app.narrativeOff = Boolean(app.life && app.life.narrative === false)`，并用 `body.narrative-off` 隐藏 `#btn-story`、`#life-story` 和命令面板里的「📜 故事」 | 不写该字段，行为不变 |
| 剧情弧、剧情线、萤火节倒计时 | `worlds/jingchuan/` | 见 §2.3：都已为空 | 云溪镇保留 `arcs/rift.json`、9 条 `threads`、萤火节 |

**前后端开关写法不一致（待镇芯、绘町对齐）**：服务端（镇芯）的 `narrative` 是一个对象，五个子开关；服务端发给前端的 `life` 字段只展开了 `life.json` 的 `world` 并加 `directors`（`server/sim/views.ts`），没有带上 `narrative`。前端（绘町，未提交）判断的是 `app.life.narrative === false`，按对象来看这个条件不会成立，镜川里的「📜 故事」入口可能不会被隐藏。

设计页「命题」一节把世界史诗算进生活世界已关掉的导演；[mmo-life.md](mmo-life.md) §6 和 `8b8abe7` 的代码则写明史诗不算导演、照常续写。按 §1.2 第 2 条，镜川里史诗算叙事、要关掉；云溪镇不受影响。

### 2.5 仍待定或待核对的

| 项 | 状态 |
| --- | --- |
| 大厅显示的世界名（`voice.name` = 「镜川镇」）是否改成「镜川」 | **待镇芯确认** |
| 镜川文字里残留的「萤火节」「云溪镇」是否清理 | **待确认** |
| 前端「📜 故事」入口与服务端 `narrative` 对象的对应关系 | **待镇芯、绘町对齐** |
| 玩家在对话框里自由输入时的 LLM 对话是否属于「居民的对话」 | **待确认**。截至核对时，`narrative.conversations` 只挡住了居民之间自发对话的检查（`checkConversations`） |
| 线上 `WORLDS_ENABLED`、`PINNED_WORLDS`、`DEFAULT_WORLD`、`REALTIME` 的实际值 | **稍后核对**：等本机验证通过、准备上线时再看（§1.2 第 4 条）。`REALTIME` 声明默认 `off`；无锁定战斗和实时通道要 `on` |

---

## 3. 上线清单：新建 MMORPG 世界上线，再下线云溪镇

> 推进方式：按猫猫头子 2026-12-10 的说法（§1.2 第 6 条，只是猫猫头子的转述），本机验证通过后由架构师推进，不再逐项等用户确认。同时保留这些要求：**只走功能分支**；**禁止 force push**；**下线云溪镇前先把备份拷到机器外**；**不删除云溪镇存档**。本文只是清单，没有执行其中任何一步。

### 3.1 涉及的设置

来源：`server/settings/schema.ts`。值的优先级是 **面板保存的值（`data/settings.json`）> 环境变量（只作初始值）> 默认值**；已经导入过的项，再改 `.env` 不会生效（README「设置」）。所以线上这三项应当在**管理面板 `/admin` → 设置 → 世界**里改（`public/js/admin/worlds.js` 开头也这样提示）。

| 设置 | 含义（声明里的原文） | 默认值 | 生效方式 |
| --- | --- | --- | --- |
| `WORLDS_ENABLED` | 启用的世界：worlds/ 里的哪些世界包可以登记和运行（逗号分隔的短名）。没启用的世界不进大厅、打不开、不调用模型；以前的存档保留，重新启用后接着运行 | `yunxi` | **重启** |
| `PINNED_WORLDS` | 常驻世界：不休眠、不会被卸载，但计入上限；逗号分隔 | `yunxi` | 即时 |
| `DEFAULT_WORLD` | 默认世界：旧路径 `/api/*` 映射到的世界 | `yunxi` | 即时 |

补充：
- 启动时只登记 `WORLDS_ENABLED` 里有、并且 `worlds/` 里确实存在的世界包；列表里写了但没有对应包的短名会被忽略并打日志（`server/index.ts`）。所以新世界包必须先随代码部署上去，再把它加进 `WORLDS_ENABLED`。
- 常驻世界里没启用的，启动和定时任务都会跳过（`server/index.ts`、`server/worlds/manager.ts` `tick`）。
- 同时运行的世界上限 `MAX_ACTIVE_WORLDS` 默认 4（即时生效）。

### 3.2 上线前：把备份拷到机器外

1. 备份位置：`/opt/ai-town-backups/data-<时间>.tgz`（systemd 模式，部署目录 `/opt/ai-town`；nohup 模式是 `/root/ai-town-backups/`）。内容是整个 `data/`：`accounts.db`（账号、世界登记、举报、用量账本、审计）、`settings.json`（面板保存的设置）、`worlds/<id>/`（每个世界的 `world.db` 存档、`ops.jsonl`、`snapshots/`）。
2. 这份备份**只在 `tools/deploy.sh` 部署时生成**（先停服务、存档，再打包），没有定时备份。如果上线前不部署，就不会有新的备份。
3. 选一份**替换前**的备份，拷到服务器以外的地方（例如用户的 Mac），记下文件名和大小，校验一下能解开：`tar -tzf <文件> | head`。
4. 备份只保留最新 5 份（`tools/deploy.sh`：`ls -t .../ai-town-backups/data-*.tgz | tail -n +6 | xargs -r rm -f`），之后每部署一次就少一份旧的，见 §3.6。

### 3.3 阶段一：新 MMORPG 世界上线

| 步骤 | 做什么 | 推进 |
| --- | --- | --- |
| 1 | 新世界包 `worlds/jingchuan/` 从镇芯的 `feat/mmo-core` 合入集成分支 `feat/mmo-world`，前端（绘町）和测试（鉴微）一并合入，本机验证通过 | 镇芯 / 绘町 / 鉴微 |
| 2 | 推送功能分支、开 PR、合并到 `main`（只走功能分支，禁止 force push） | 架构师推进 |
| 3 | 部署：`tools/deploy.sh <包含新世界包的提交>`。部署本身会先停服务、备份 `data/`，健康检查失败会自动切回旧版本并恢复部署前的备份 | 架构师推进（会连接 town） |
| 4 | 管理面板改设置（上线新世界）：<br>`WORLDS_ENABLED`：`yunxi` → `yunxi,jingchuan`<br>`PINNED_WORLDS`：按需，例如 `yunxi,jingchuan`（镜川不休眠，但占一个同时运行的名额）<br>`DEFAULT_WORLD`：这一阶段**保持 `yunxi`** | 架构师推进；先记下线上当前值（§1.2 第 4 条） |
| 5 | 重启服务，让 `WORLDS_ENABLED` 生效（面板顶部提示「待重启」，点「立即重启」） | 架构师推进 |
| 6 | 镜川第一次登记：截至核对时 `worlds/jingchuan/world.json` 没写 `listed: false`，会直接是「公开」；如果要先不公开试玩，在世界包写 `listed: false`，或登记后在「世界」页切成「不公开」 | 架构师推进；是否先不公开试玩待定 |
| 7 | 验收：大厅出现镜川（核对大厅标题是「镜川」还是「镜川镇」，见 §2.3）；`/w/jingchuan/` 能打开；暗月界默认开放；镜川没有剧情倒计时、剧情线、剧情弧，「📜 故事」入口不显示；云溪镇照常（叙事和萤火节保持原样）；镜川里玩家从空白进度开始，账号可以登录；日志里没有「WORLDS_ENABLED 里的 … 没有对应的世界包」 | — |

### 3.4 阶段二：下线云溪镇（优先不删除存档）

#### 代码里现有的「停用 / 下线」机制

| 机制 | 对官方世界（云溪镇）的效果 | 存档 | 能否恢复 |
| --- | --- | --- | --- |
| 从 `WORLDS_ENABLED` 移除（重启生效） | 不进大厅、打不开（页面 404「这个世界没有启用」）、不调用模型；登记保留 | **不动** | 加回列表并重启即可接着运行（`server/index.ts`；`test/worlds.test.ts`「启用的世界：WORLDS_ENABLED 过滤官方世界包」） |
| 管理面板「世界」页：官方世界状态切到「不公开」（`unlisted`） | 不在大厅列出，有链接仍能打开 | 不动 | 可切回「公开」 |
| 管理面板「世界」页：官方世界状态切到「暂停」（`paused`） | 世界时间停止推进，玩家化身仍能走动（`server/sim.ts`）；有链接仍能打开 | 不动 | 可切回「公开」 |
| 「下架」（`suspended`） | **官方世界不能下架**（`server/http/admin-api.ts`：「官方世界不能下架」） | — | — |
| 「归档」（`archived`） | 登记表的状态机里有这个状态，但**服务端没有任何接口或面板操作会把世界设成归档**，`release()` 也没有调用处 | — | — |
| 重置（`POST /reset`、`mise run reset`） | 清空存档、回到第一天（重置前先备份成 `world-reset-*.bak.db`） | **清空** | 从备份手动恢复 |

结论：**优先用「从 `WORLDS_ENABLED` 移除」**，它不删存档，也不触发任何短名冷却。

关于「归档后短名 30 天冷却」：冷却只在世界**已归档并且记下了释放时间**时才检查（`server/worlds/registry.ts` `idProblem`，`ID_COOLDOWN_MS`）。既然现在没有入口能归档，下线云溪镇不会触发冷却。反过来说，**不要删除 `data/worlds/yunxi/` 或登记记录**。

#### 步骤

| 步骤 | 做什么 | 推进 |
| --- | --- | --- |
| 1 | **下线云溪镇前**，再次把一份下线前的备份拷到机器外（§3.2） | 必须先做（会连接 town） |
| 2 | 管理面板改设置（下线云溪镇）：<br>`WORLDS_ENABLED`：`yunxi,jingchuan` → `jingchuan`<br>`PINNED_WORLDS`：去掉 `yunxi`，保留 `jingchuan`<br>`DEFAULT_WORLD`：`yunxi` → `jingchuan`（否则旧路径 `/api/*` 会指向一个没启用的世界，返回 404） | 架构师推进 |
| 3 | 重启服务，让 `WORLDS_ENABLED` 生效 | 架构师推进 |
| 4 | 验收：大厅只剩新世界；`/w/yunxi/` 显示「这个世界没有启用」；`data/worlds/yunxi/` 仍在；管理面板「世界」页里云溪镇显示「未启用」 | — |
| 5 | **不删除** `data/worlds/yunxi/`，**不运行** `mise run reset`，**不调用** `/reset` | — |

线上 `WORLDS_ENABLED`、`PINNED_WORLDS`、`DEFAULT_WORLD`、`REALTIME` 的实际值现在没有核对（可能已经在面板里改过，和声明默认值不同）。按 §1.2 第 4 条，等本机验证通过、准备上线时再核对；改之前先在面板里看一眼当前值并记下来。

### 3.5 回滚

| 要回滚什么 | 做法 | 注意 |
| --- | --- | --- |
| 代码 | `tools/deploy.sh <旧提交>` | **只换代码，不还原数据**。`data/` 会被挪进新目录继续用（`tools/deploy.sh` 第 143–151 行）。如果新版本改过存档结构，旧代码可能读不了现在的数据 |
| 数据（整站） | 停服务 → 把现在的 `data/` 挪到一边（不要直接删）→ 解开 `/opt/ai-town-backups/data-<时间>.tgz` 到部署目录 → 启动 | 会把备份之后的所有变化一起退掉：新世界的进度、备份之后新注册的账号、备份之后在面板里改的设置（`settings.json` 也在 `data/` 里） |
| 单个世界（时光回溯） | 管理员在「🛠 建设 → ⏳ 时光回溯」恢复到某个整点快照（`POST /rollback`，需 `confirm: ROLLBACK`） | 每个游戏小时一份快照，每个世界保留 `SNAPSHOT_KEEP` 份（默认 24）；只回退这个世界的存档，回溯前当前存档备份成 `world-before-rollback-*.bak.db`（`server/sim/persistence.ts`、`server/http/world-api.ts`） |
| 只撤销「下线云溪镇」 | 把 `yunxi` 加回 `WORLDS_ENABLED`（按需加回 `PINNED_WORLDS`、改回 `DEFAULT_WORLD`），重启 | 存档没删，接着运行 |
| 只撤销「镜川上线」 | 把 `jingchuan` 从 `WORLDS_ENABLED` 移除，重启 | 镜川的存档保留 |

部署失败时的自动回滚：`tools/deploy.sh` 健康检查失败会切回旧版本，并从**这次部署前**的备份恢复存档。旧版本目录 `<目录>.old-<时间>` 只保留最近 3 个。

### 3.6 风险

- **备份只保留 5 份**：之后每部署一次就删掉最旧的一份。替换前后的关键备份要拷到机器外。
- **备份和数据在同一块盘上**：`/opt/ai-town-backups` 和 `/opt/ai-town/data` 都在服务器本机，盘坏了两份一起没。
- **代码回滚和数据不一致**：`tools/deploy.sh <旧提交>` 不还原数据。新代码写过的存档、`settings.json`、`accounts.db` 可能是旧代码不认识的格式。
- **整站恢复会连带退掉别的东西**：备份里包含账号库和设置文件，恢复整站备份会丢掉备份之后的注册和设置改动。只想回退一个世界时，优先用单世界的时光回溯。
- **运行中直接打包 `data/` 可能不一致**：SQLite 用 WAL 模式（`server/storage/world-store.ts`、`server/accounts/db.ts`）。`deploy.sh` 的备份是在停服务之后做的；手工备份也应当先停服务，或者用能处理 WAL 的方式。
- **`DEFAULT_WORLD` 忘了改**：下线云溪镇后如果 `DEFAULT_WORLD` 还是 `yunxi`，旧路径 `/api/*` 指向没启用的世界。
- **设置被备份覆盖**：整站恢复备份时，`WORLDS_ENABLED` 等设置也会回到备份时的值，恢复后要再核对一遍。
- **玩家进度**：已决定不迁移（§1.2 第 3 条）。玩家档案按账号存在各自世界的存档里（`server/life/index.ts`），所以镜川从空白进度开始、账号保留，不需要额外操作；反过来，要避免误把云溪镇的存档复制到 `data/worlds/jingchuan/`。
- **镜川的叙事残留**：文字里仍有「萤火节」「云溪镇」（§2.3）；前后端的叙事开关写法不一致，前端可能藏不住「📜 故事」入口（§2.4）。上线前要在本机验证。
- **大厅标题**：官方世界登记用 `voice.name`，镜川的 `voice.name` 是「镜川镇」，大厅可能不显示「镜川」（§2.3）。

### 3.7 推进方式与保留的要求

按猫猫头子 2026-12-10 的说法（§1.2 第 6 条）：用户已表示后续不用再等他确认、由架构师负责。这只是猫猫头子的转述。据此，本机验证通过后由架构师推进下面这些步骤；同时保留以下要求：

- 推送、开 PR、合并：**只走功能分支**；**禁止 force push**；禁止直接推送 `main`。
- 连接服务器 town（查看线上设置、拷贝备份）、部署、改线上设置、重启服务：本机验证通过后由架构师推进。
- 下线云溪镇：**之前先把备份拷到机器外**；**不删除云溪镇存档**（不删 `data/worlds/yunxi/`，不运行 `mise run reset`，不调用 `/reset`）。
- 恢复备份、重置这类会覆盖数据的操作：先确认手上有机器外的备份。
