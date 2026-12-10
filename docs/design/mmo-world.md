# 新 MMORPG 世界：决定记录、世界说明与上线清单

> 状态：**文档草案**（2026-12-10，拾卷）。只写文档，没有改代码、没有连接服务器 town、没有部署。
> 核对基准：集成分支 `feat/mmo-world`（= `origin/main` `8b8abe7`）。截至本文写作时，集成分支和它的工作树 `/workspace/ai-town-mmo-dev` 里**还没有新 MMORPG 世界的实现**，`worlds/` 下仍只有 5 个世界包：`yunxi`（云溪镇）、`night-watch`（夜巡）、`dawn-march`（破晓远征）、`little-red`（小红帽）、`pangu`（开天）。
> 写法：已经写下或已经实现的内容注明出处；没有定的一律写 **待定**，不预填世界名、短名或功能。

相关文档：[镜川：生活向 MMORPG 第一版](mmo-life.md) · [驱影：生活世界的战斗](combat-life.md) · [即时战斗内核](combat.md) · [冒险、成长与战斗](adventure.md) · [界面模式](ui-modes.md) · [多世界设计](multi-world.md) · [世界史诗与大纲](epic-outline.md) · 设计页「MMORPG 方向设计与第一版」

---

## 1. 决定记录（用户决定，2026-12-10）

以下三条由用户拍板，经架构师·幕僚长猫猫头子转述。

| # | 决定 | 说明 |
| --- | --- | --- |
| 1 | **新建一个 MMORPG 世界，之后再下线云溪镇** | 对应方案 B：新建一个官方世界，**不**原地重置 `yunxi`。顺序是先让新世界上线，再下线云溪镇 |
| 2 | **叙事内容整体下线** | 「叙事内容」具体包括哪些功能或入口：**待定**（见 §2.4） |
| 3 | **第一阶段按方案顺序一起推进** | 按既有方案的阶段顺序推进第一阶段。方案里各阶段的范围以设计页「技能系统与战斗系统规划 → 分阶段计划」和 [mmo-life.md](mmo-life.md) 为准，本文不重新排期 |

游戏模式参考 Mabinogi，只借机制，不借名字、文本和美术（[mmo-life.md](mmo-life.md) §2、设计页「借鉴了什么」）。

分工（猫猫头子安排）：集成分支 `feat/mmo-world`；镇芯做服务端，绘町做前端，鉴微做测试；拾卷在 `docs/mmo-world` 上写文档。

---

## 2. 新 MMORPG 世界说明

### 2.1 已经定下的

| 项 | 内容 | 出处 |
| --- | --- | --- |
| 与云溪镇的关系 | 新建一个官方世界；云溪镇的存档不动，之后再单独下线 | 决定 1 |
| 游戏模式 | 参考 Mabinogi：无职业，技能靠用来练，满 100 升一段 | [mmo-life.md](mmo-life.md) §2 |
| 世界设定 | **镜川**：一条把天空倒映得一清二楚的长河；玩家是**渡客**，从镜湖码头上岸；货币是**铜钱**；技能段位从「未入门 → 九品 → … → 一品」 | [mmo-life.md](mmo-life.md) §3；`worlds/yunxi/life.json` 的 `world` 字段（`name: 镜川`、`player: 渡客`、`coin: 铜钱`、`town: 云溪镇`） |
| 生活循环 | 采集 → 制作 → 卖给店主 / 打工交差 / 送礼 → 铜钱与好感；熟练度满 100 升段 | [mmo-life.md](mmo-life.md) §4 |
| 驱影战斗 | 夜里（19:00–05:30）出现影灵、影犬；防御 / 重击 / 反击互相克制（猜拳）；打散影子掉影晶；昏倒在诊所醒来，不掉东西 | [combat-life.md](combat-life.md) §1–§3 |
| 后台推演 | 有生活数据（`life.json`）的世界默认关掉上帝视角的后台推演；`life.json` 里写 `"directors": true` 可以打开 | [mmo-life.md](mmo-life.md) §6；`server/life/spec.ts`（`directors` 默认 `false`）；`server/sim.ts`（`god = !this.life?.directorsOff`） |

注意：在现有设计里，「镜川」是设定上的世界名，「云溪镇」是镜川里的起点小镇，两者不是同一个层级（[mmo-life.md](mmo-life.md) §3）。新 MMORPG 世界是否沿用「镜川」这个名字，**待定**。

### 2.2 现有代码里可以复用的（截至 `8b8abe7`）

- **官方世界包**：仓库 `worlds/<id>/`，至少有 `world.json`；可以带 `map.json`、`arcs/`、`bible.json`、`outline.json`（`server/worlds/pack.ts` `loadPack`）。
- **生活系统**：`worlds/<id>/life.json` 存在才开生活系统（`server/life/spec.ts`）。目前只有 `yunxi` 有 `life.json`。
- **云溪镇生活数据的规模**（`worlds/yunxi/life.json`）：11 个技能，其中 6 个生活技能（采集、伐木、钓鱼、烹饪、编织、木工）和 5 个战斗技能（战斗基础、防御、重击、反击、萤火弹）；18 个配方；30 种物品；2 种影子怪（影灵、影犬）。[mmo-life.md](mmo-life.md) 和设计页里还写着「6 技能」，已经过时。
- **启用开关**：官方世界包要写进 `WORLDS_ENABLED` 并重启才会登记和运行（`server/index.ts`、`server/worlds/enabled.ts`）。
- **先不公开的新世界**：世界包写 `"listed": false` 时，第一次登记为「不公开」（有链接才能看），管理员再在面板里切成「公开」（`server/worlds/registry.ts` `ensureOfficial`）。现有的 `pangu` 就是这样。可以用来在上线前让管理员先试玩。

### 2.3 还没定的（待定）

| 项 | 状态 |
| --- | --- |
| 新世界的短名（id） | **待定**。代码里还没有。规则：3~32 位，小写字母开头，只能有小写字母、数字和短横线；不能用保留字（`server/worlds/pack.ts` `WORLD_ID_RE`、`server/worlds/registry.ts` `RESERVED_IDS`）。本文用 `<新世界id>` 占位 |
| 新世界的显示名 | **待定** |
| 内容范围：是沿用云溪镇的地图、居民和 `life.json`，还是另做一套数据 | **待定** |
| 与设计页里「第二镇：河灯夜镇（已定题，尚未开工）」的关系：新 MMORPG 世界是不是河灯夜镇 | **待定** |
| 玩家在云溪镇的生活进度（技能段位、行囊、铜钱、好感）要不要带到新世界 | **待定**。玩家档案按账号存在**各自世界的存档**里（`server/life/index.ts`，`town.state.lifeState`），新建世界不会自动带过去；要带就需要另做迁移，目前没有这个机制 |
| 「叙事内容整体下线」的范围 | **待定**（见 §2.4） |
| 线上 `REALTIME` 的当前值 | **待定**（没有核对线上）。声明默认 `off`；无锁定战斗和实时通道要 `on`（`server/settings/schema.ts` `REALTIME`） |

### 2.4 「叙事内容」可能涉及的功能和入口（供确认范围）

下面只是把代码和文档里与叙事有关的东西列出来，**不代表它们都在下线范围内**。范围需要用户确认。

| 功能 / 入口 | 位置 | 生活世界（云溪镇）现在的状态 |
| --- | --- | --- |
| 叙事导演 | `server/story/director.ts` | 生活世界默认关掉（`server/sim.ts`） |
| 人员流动 | `server/story/migration.ts`；全站开关 `MIGRATION` | 生活世界默认关掉 |
| 议会（拆除议事） | `server/sim.ts` `council` | 生活世界默认关掉 |
| 大纲维护 | `server/story/outline.ts` | 生活世界默认关掉 |
| 世界架构师 | `plugins/builtin/architect/architect.ts` | 生活世界不跑（`directorsOff` 时直接返回） |
| 世界史诗（「📜 故事」小说） | `server/story/epic.ts`；全站开关 `EPIC`；世界设置 `epic`；入口 `public/index.html` `#btn-story`、命令面板「📜 故事」 | **不算导演，生活世界里照常续写**（`server/sim.ts`：「史诗不算导演：生活世界里也照常续写」）；入口在生活世界里也保留（`public/js/hud.js` 命令面板里「📜 故事」不在 `god` 条件内；`public/life.css` 的 `quiet-world` 隐藏列表里没有 `#btn-story`） |
| 剧情弧 | `server/story/arcs.ts`；`worlds/yunxi/arcs/rift.json` | `this.arcs.tick()` 不在 `god` 判断里（`server/sim.ts`），生活世界里是否仍推进剧情弧：**待核对** |
| 导演类界面入口 | 沉浸模式、故事面板、关系网络、建设与编年史、决策队列、发布事件 | 生活世界关着后台推演时，前端收起这些入口（[mmo-life.md](mmo-life.md) §6.1；`public/js/hud.js`） |

需要确认的问题：
1. 「下线」是指关掉运行（开关），还是从界面上去掉入口，还是删除代码和数据？
2. 是只对新 MMORPG 世界生效，还是对所有世界（包括下线前的云溪镇）生效？
3. 世界史诗（「📜 故事」小说）算不算「叙事内容」？现在它在生活世界里是照常续写的。

设计页「命题」一节写「生活世界的 6 个上帝视角导演（叙事、人员流动、议会、世界架构师、大纲维护、世界史诗）已关掉」，把世界史诗也算进了导演；[mmo-life.md](mmo-life.md) §6 和代码则写明史诗不算导演、照常续写。两处说法不一致，确认范围时需要留意。

---

## 3. 上线清单：新建 MMORPG 世界上线，再下线云溪镇

> 标 **【需确认】** 的步骤要用户明确同意后才能做：推送、开 PR、部署、连接服务器 town、改线上设置、重启服务、下线云溪镇。本文只是清单，没有执行其中任何一步。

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

### 3.2 上线前：把备份拷到机器外 【需确认：连接 town】

1. 备份位置：`/opt/ai-town-backups/data-<时间>.tgz`（systemd 模式，部署目录 `/opt/ai-town`；nohup 模式是 `/root/ai-town-backups/`）。内容是整个 `data/`：`accounts.db`（账号、世界登记、举报、用量账本、审计）、`settings.json`（面板保存的设置）、`worlds/<id>/`（每个世界的 `world.db` 存档、`ops.jsonl`、`snapshots/`）。
2. 这份备份**只在 `tools/deploy.sh` 部署时生成**（先停服务、存档，再打包），没有定时备份。如果上线前不部署，就不会有新的备份。
3. 选一份**替换前**的备份，拷到服务器以外的地方（例如用户的 Mac），记下文件名和大小，校验一下能解开：`tar -tzf <文件> | head`。
4. 备份只保留最新 5 份（`tools/deploy.sh`：`ls -t .../ai-town-backups/data-*.tgz | tail -n +6 | xargs -r rm -f`），之后每部署一次就少一份旧的，见 §3.6。

### 3.3 阶段一：新 MMORPG 世界上线

| 步骤 | 做什么 | 确认 |
| --- | --- | --- |
| 1 | 新世界包 `worlds/<新世界id>/` 在集成分支 `feat/mmo-world` 合入，测试通过 | 镇芯 / 绘町 / 鉴微 |
| 2 | 推送、开 PR、合并到 `main` | **【需确认】** |
| 3 | 部署：`tools/deploy.sh <包含新世界包的提交>`。部署本身会先停服务、备份 `data/`，健康检查失败会自动切回旧版本并恢复部署前的备份 | **【需确认：部署、连接 town】** |
| 4 | 管理面板改设置（上线新世界）：<br>`WORLDS_ENABLED`：`yunxi` → `yunxi,<新世界id>`<br>`PINNED_WORLDS`：按需，例如 `yunxi,<新世界id>`（新世界不休眠，但占一个同时运行的名额）<br>`DEFAULT_WORLD`：这一阶段**保持 `yunxi`** | **【需确认：改线上设置】** |
| 5 | 重启服务，让 `WORLDS_ENABLED` 生效（面板顶部提示「待重启」，点「立即重启」） | **【需确认：重启】** |
| 6 | 新世界第一次登记：世界包没写 `listed: false` 时直接是「公开」；写了就是「不公开」，管理员在「世界」页切成「公开」 | **【需确认】** 是否先不公开试玩 |
| 7 | 验收：大厅出现新世界；`/w/<新世界id>/` 能打开；云溪镇照常；日志里没有「WORLDS_ENABLED 里的 … 没有对应的世界包」 | — |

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

| 步骤 | 做什么 | 确认 |
| --- | --- | --- |
| 1 | 再次把一份下线前的备份拷到机器外（§3.2） | **【需确认：连接 town】** |
| 2 | 管理面板改设置（下线云溪镇）：<br>`WORLDS_ENABLED`：`yunxi,<新世界id>` → `<新世界id>`<br>`PINNED_WORLDS`：去掉 `yunxi`，保留 `<新世界id>`<br>`DEFAULT_WORLD`：`yunxi` → `<新世界id>`（否则旧路径 `/api/*` 会指向一个没启用的世界，返回 404） | **【需确认：改线上设置】** |
| 3 | 重启服务，让 `WORLDS_ENABLED` 生效 | **【需确认：下线、重启】** |
| 4 | 验收：大厅只剩新世界；`/w/yunxi/` 显示「这个世界没有启用」；`data/worlds/yunxi/` 仍在；管理面板「世界」页里云溪镇显示「未启用」 | — |
| 5 | **不删除** `data/worlds/yunxi/`，**不运行** `mise run reset`，**不调用** `/reset` | — |

线上这三项设置现在的实际值没有核对（可能已经在面板里改过，和默认值 `yunxi` 不同）。改之前先在面板里看一眼当前值并记下来。

### 3.5 回滚

| 要回滚什么 | 做法 | 注意 |
| --- | --- | --- |
| 代码 | `tools/deploy.sh <旧提交>` | **只换代码，不还原数据**。`data/` 会被挪进新目录继续用（`tools/deploy.sh` 第 143–151 行）。如果新版本改过存档结构，旧代码可能读不了现在的数据 |
| 数据（整站） | 停服务 → 把现在的 `data/` 挪到一边（不要直接删）→ 解开 `/opt/ai-town-backups/data-<时间>.tgz` 到部署目录 → 启动 | 会把备份之后的所有变化一起退掉：新世界的进度、备份之后新注册的账号、备份之后在面板里改的设置（`settings.json` 也在 `data/` 里） |
| 单个世界（时光回溯） | 管理员在「🛠 建设 → ⏳ 时光回溯」恢复到某个整点快照（`POST /rollback`，需 `confirm: ROLLBACK`） | 每个游戏小时一份快照，每个世界保留 `SNAPSHOT_KEEP` 份（默认 24）；只回退这个世界的存档，回溯前当前存档备份成 `world-before-rollback-*.bak.db`（`server/sim/persistence.ts`、`server/http/world-api.ts`） |
| 只撤销「下线云溪镇」 | 把 `yunxi` 加回 `WORLDS_ENABLED`（按需加回 `PINNED_WORLDS`、改回 `DEFAULT_WORLD`），重启 | 存档没删，接着运行 |
| 只撤销「新世界上线」 | 把 `<新世界id>` 从 `WORLDS_ENABLED` 移除，重启 | 新世界的存档保留 |

部署失败时的自动回滚：`tools/deploy.sh` 健康检查失败会切回旧版本，并从**这次部署前**的备份恢复存档。旧版本目录 `<目录>.old-<时间>` 只保留最近 3 个。

### 3.6 风险

- **备份只保留 5 份**：之后每部署一次就删掉最旧的一份。替换前后的关键备份要拷到机器外。
- **备份和数据在同一块盘上**：`/opt/ai-town-backups` 和 `/opt/ai-town/data` 都在服务器本机，盘坏了两份一起没。
- **代码回滚和数据不一致**：`tools/deploy.sh <旧提交>` 不还原数据。新代码写过的存档、`settings.json`、`accounts.db` 可能是旧代码不认识的格式。
- **整站恢复会连带退掉别的东西**：备份里包含账号库和设置文件，恢复整站备份会丢掉备份之后的注册和设置改动。只想回退一个世界时，优先用单世界的时光回溯。
- **运行中直接打包 `data/` 可能不一致**：SQLite 用 WAL 模式（`server/storage/world-store.ts`、`server/accounts/db.ts`）。`deploy.sh` 的备份是在停服务之后做的；手工备份也应当先停服务，或者用能处理 WAL 的方式。
- **`DEFAULT_WORLD` 忘了改**：下线云溪镇后如果 `DEFAULT_WORLD` 还是 `yunxi`，旧路径 `/api/*` 指向没启用的世界。
- **设置被备份覆盖**：整站恢复备份时，`WORLDS_ENABLED` 等设置也会回到备份时的值，恢复后要再核对一遍。
- **玩家进度**：新世界不会自动继承云溪镇的生活进度（§2.3），需要用户决定是否迁移。

### 3.7 需要用户确认的步骤汇总

- [ ] 推送 `docs/mmo-world` 或其他分支、开 PR、合并
- [ ] 连接服务器 town（查看线上设置、拷贝备份）
- [ ] 部署新世界的代码
- [ ] 改线上设置（`WORLDS_ENABLED`、`PINNED_WORLDS`、`DEFAULT_WORLD`）
- [ ] 重启服务
- [ ] 下线云溪镇
- [ ] 任何恢复备份、重置的操作
