# 程序化美术（art-proc）

目标：把旧的 20×27 像素精灵和方块房子换成**手绘感、非像素风**的素材，并且全部由代码从「部件 + 种子」组合生成——人物像《洛奇》(Mabinogi) 捏人那样拼部件，建筑和植物像《无人深空》那样由描述表 + 规则生成。原则：简单而不简陋——一套小而清楚的数据表 + 几个纯函数，不引入美术管线或外部素材包。

## 业内做法与取舍

| 参考 | 要点 | 本项目怎么用 |
| --- | --- | --- |
| Mana Seed 纸娃娃系统 <https://seliel-the-shaper.itch.io/farmer-base> | 角色 = 身体/发型/衣服等独立图层按固定顺序叠放，换色用调色板 | 人物按方向固定图层顺序（后发→腿→躯干→手臂→头→脸→前发→饰品），每层是一个部件函数；颜色由调色板斜坡生成 |
| 《无人深空》DESCRIPTOR 表 <https://stepmodifications.org/wiki/NoMansSky:Reference_Guides/DESCRIPTOR_Files> 与 GDC 2017 演讲 <https://www.gamedeveloper.com/programming/video-how-continuous-world-generation-works-in-i-no-man-s-sky-i-> | 模型里每组可选部件由种子挑选，同一种子永远得到同一结果 | `art/catalog.js` 就是描述表（发型、眼型、衣着、体型、建筑风格、树种）；`resolveLook/resolveBuilding` 用种子按权重挑部件，是纯函数、可测试 |
| Runions 等《空间殖民算法》<https://algorithmicbotany.org/papers/colonization.egwnp2007.pdf>（及 L-system 植物建模） | 分枝递归生长，枝粗按管道模型递减 | `art/plant.js` 用递归分枝 + 管道模型收细画树干，枝端聚成叶团，再分三层明暗上色；松树用分层锥体 |
| Müller 等 CGA 形状文法 <https://doi.org/10.1145/1141911.1141931> | 建筑 = 体块 → 立面切分 → 门窗/屋顶/装饰的规则替换 | `art/building.js`：墙体材质 → 按开间切门窗 → 屋顶形式（歇山/四坡/草顶/尖塔/穹顶/平顶）→ 装饰（藤蔓、灯笼、招幌、雨棚等） |

不选的方案：直接画 PNG 素材（不能组合、量大难维护）；骨骼动画（Spine 等，当前 2D 俯视小人不需要，成本高）；WebGL 着色器（会改动整个渲染栈，现阶段 Canvas 2D 足够）。

## 结构

```
public/js/art/
  rng.js       字符串哈希 + mulberry32，可复现的随机
  color.js     调色板斜坡 ramp()：暗部色相偏冷、亮部偏暖（手绘常用的“色相偏移”）
  paint.js     渐变填充、裁剪、辉光、剪影描边（8 方向印章）
  catalog.js   纯数据：部件表、颜色表、建筑风格、树种
  character.js 矢量捏人：resolveLook(种子) → 各部件函数 → 四方向缓存图
  plant.js     分枝树、灌木、药圃/花坛/苎麻田
  building.js  形状文法房子
public/js/sprites.js  门面：人形走 character.js，怪物/生物仍走像素路径
```

- 所有图在首次使用时以 RES 倍分辨率画进离屏画布并缓存（人物按 look 的 JSON 缓存，树/灌木按变体缓存），每帧只做 drawImage。
- 静态底图（地面、道路、房子）按设备像素比超采样（≤2，受像素预算限制），放大绘制时用最近邻以省开销，缩小时才平滑。
- 服务端白名单（`server/avatars.ts`、`server/kernel/look.ts`）只放行 catalog 里有的部件；测试 `test/art.test.ts` 保证两边一致、生成可复现。

## 新增部件

发型 10 种、眼型 5 种、衣着 5 种（短褂/长袍/裙装/马甲/外套）、体型 4 种；创建界面新增“眼睛/衣着/体型”三行。未指定的部件由种子补齐，所以老存档的角色也会得到稳定且各不相同的样子。

## 已知不足

- 部分道具（公告板、桌子、井、稻草人、船、舞台、草垛、铁砧、柴堆、作物、喷泉池）仍是旧画法。
- 暗月界地面、生物与怪物仍是像素风。
- 人物走路仍是 3 帧（站立 + 两步），没有更细的动作（跑、坐、劳作姿势）。
