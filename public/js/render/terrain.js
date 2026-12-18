// 静态层：地形瓦片、树木、围栏与农田等静态物件、建筑、小地图底图（世界变化时重建一次）
// 以 Renderer 的方法形式挂载（见 render.js 末尾），方法里的 this 就是 Renderer。
import { buildTree, buildBush } from '../art/plant.js';
import { TREE_SPECIES } from '../art/catalog.js';
import { paintBuilding, paintRuin } from '../art/building.js';
import { tone as shadeHex } from '../art/color.js';
import * as P from '../art/props.js';
import { TS, T, h2, vnoise, clamp01, roundRect } from './util.js';

// 默认色板偏灰绿、偏柔（江南水乡的雨后草地，而不是荧光绿），湖水带一点青
const DEFAULT_PAL = { grass: ['#6a9a50', '#88b268'], blade: ['#5b8a46', '#9cc27c'] };
/** 石板路的色：缝、两种石色、上沿亮边、下沿暗边（暗月界的月石路偏紫） */
const COBBLE = { gap: '#a89676', a: '#e0d0aa', b: '#cdbb92', hi: 'rgba(255,250,230,.45)', lo: 'rgba(110,85,60,.28)' };
const MOON_STONE = { gap: '#4a3f86', a: '#9c90d8', b: '#887cc4', hi: 'rgba(230,220,255,.5)', lo: 'rgba(40,28,90,.4)' };

export class Terrain {
  /** 树与灌木：按种子长出来的矢量植物（art/plant.js），每个树种缓存 4 个变体 */
  buildTreeSprites() {
    this.trees = {};
    for (const k of Object.keys(TREE_SPECIES)) this.trees[k] = [0, 1, 2, 3].map((i) => buildTree(k, (i + 0.5) / 4));
    // 奇幻地貌的树木变体：金秋（暖色叶 + 白桦树皮）、森林（更深的绿）；只在带 biomes 的地图上选用
    this.biomeTrees = {};
    if (this.world.biomes) for (const variant of ['autumn', 'forest']) {
      this.biomeTrees[variant] = {};
      for (const k of Object.keys(TREE_SPECIES)) this.biomeTrees[variant][k] = [0, 1, 2, 3].map((i) => buildTree(k, (i + 0.5) / 4, variant));
    }
    this.bushes = [0, 1, 2, 3].map((i) => buildBush((i + 0.5) / 4));
  }

  buildStatic() {
    const { W, H } = this.world;
    // 底图超采样：在像素预算内按 1~2 倍画，放大镜头时边缘仍然干净（低内存设备预算减半）
    const budget = (globalThis.navigator?.deviceMemory ?? 8) <= 2 ? 4.5e6 : 9e6;
    const dpr = Math.max(1, globalThis.devicePixelRatio || 1);
    const ss = this.ss = Math.max(1, Math.min(2, dpr, Math.floor(Math.sqrt(budget / (W * H * TS * TS)) * 4) / 4));
    const c = document.createElement('canvas');
    c.width = W * TS * ss; c.height = H * TS * ss;
    const g = c.getContext('2d');
    g.scale(ss, ss);
    this.static = c;
    const tile = this.tileAt;
    const isGround = (t) => t === T.GRASS || t === T.FLOWER;
    const isWater = (t) => t === T.WATER || t === T.DEEP;
    this.paintWash(g);

    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const t = tile(x, y);
      const X = x * TS, Y = y * TS;
      if (t === T.GRASS || t === T.FLOWER) this.paintGrass(g, x, y, t === T.FLOWER);
      else if (t === T.PATH) this.paintCobble(g, x, y);
      else if (t === T.MOON) this.paintMoonGrass(g, x, y);
      else if (t === T.MOONPATH) this.paintCobble(g, x, y, MOON_STONE);
      else if (t === T.VOID) this.paintVoid(g, x, y);
      else if (t === T.PLAZA) this.paintPlaza(g, x, y);
      else if (t === T.DIRT) this.paintGround(g, x, y, '#c9a46e');
      else if (t === T.SAND) this.paintGround(g, x, y, '#ecd9a2');
      else if (t === T.SOIL) {
        this.paintGround(g, x, y, '#8a5c3a');
        // 垄沟：一道暗一道亮的平涂条
        for (let i = 4; i < TS; i += 8) { g.fillStyle = 'rgba(60,35,20,.4)'; g.fillRect(X, Y + i, TS, 2); g.fillStyle = 'rgba(190,140,100,.25)'; g.fillRect(X, Y + i - 1.5, TS, 1.2); }
      } else if (isWater(t)) {
        // 底色已由 paintWash 铺好（平滑过渡），这里只加几道粼光
        if (h2(x, y, 41) > 0.6) { g.strokeStyle = 'rgba(220,240,250,.18)'; g.lineWidth = 1; g.beginPath(); const lx = X + h2(x, y, 42) * 20, ly = Y + 6 + h2(x, y, 43) * 20; g.moveTo(lx, ly); g.quadraticCurveTo(lx + 5, ly - 1.5, lx + 10, ly); g.stroke(); }
      } else if (t === T.BRIDGE || t === T.WOOD) {
        const vertical = t === T.BRIDGE ? isWater(tile(x, y - 1)) || isWater(tile(x, y + 1)) ? false : true : false;
        const horizontalPlanks = t === T.WOOD ? !(tile(x, y - 1) === T.WOOD && tile(x, y + 1) === T.WOOD && tile(x - 1, y) !== T.WOOD) : vertical;
        g.fillStyle = '#6e4a2c';
        g.fillRect(X, Y, TS, TS);
        for (let i = 0; i < 4; i++) {
          g.fillStyle = ['#b98b58', '#a97c4b', '#c39664', '#ad7f4e'][(i + x + y) % 4];
          if (horizontalPlanks) g.fillRect(X, Y + i * 8, TS, 7);
          else g.fillRect(X + i * 8, Y, 7, TS);
        }
        g.fillStyle = 'rgba(60,40,20,.5)';
        if (horizontalPlanks) { g.fillRect(X + 4, Y + 3, 2, 2); g.fillRect(X + 26, Y + 19, 2, 2); }
        else { g.fillRect(X + 3, Y + 4, 2, 2); g.fillRect(X + 19, Y + 26, 2, 2); }
        if (t === T.BRIDGE) {
          // 栏杆
          g.fillStyle = '#5a3a20';
          if (!isWater(tile(x, y - 1)) && tile(x, y - 1) !== T.BRIDGE) g.fillRect(X, Y, TS, 4);
          if (!isWater(tile(x, y + 1)) && tile(x, y + 1) !== T.BRIDGE) g.fillRect(X, Y + TS - 4, TS, 4);
          if (tile(x, y - 1) !== T.BRIDGE) { g.fillStyle = '#7a5230'; g.fillRect(X, Y, TS, 3); }
          if (tile(x, y + 1) !== T.BRIDGE) { g.fillStyle = '#7a5230'; g.fillRect(X, Y + TS - 3, TS, 3); }
        }
      }
    }
    // 边缘过渡：草地侵入道路，水边泡沫
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const t = tile(x, y);
      const X = x * TS, Y = y * TS;
      if (t === T.PATH || t === T.DIRT || t === T.PLAZA || t === T.SAND) {
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
          if (!isGround(tile(x + dx, y + dy))) continue;
          for (let i = 0; i < TS; i += 3) {
            const len = 1 + Math.floor(h2(x * 7 + i, y * 3 + dx + dy * 5) * 4);
            const pal = this.grassPal(x + dx, y + dy);
            g.fillStyle = pal === DEFAULT_PAL ? (h2(i, x + y) > 0.5 ? '#719f55' : '#7eab60') : (h2(i, x + y) > 0.5 ? pal.grass[0] : pal.grass[1]);
            if (dy === -1) g.fillRect(X + i, Y, 3, len);
            if (dy === 1) g.fillRect(X + i, Y + TS - len, 3, len);
            if (dx === -1) g.fillRect(X, Y + i, len, 3);
            if (dx === 1) g.fillRect(X + TS - len, Y + i, len, 3);
          }
        }
      }
      if (isWater(t)) {
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
          const nt = tile(x + dx, y + dy);
          if (nt < 0 || isWater(nt) || nt === T.BRIDGE || nt === T.WOOD) continue;
          g.fillStyle = 'rgba(255,255,255,.55)';
          if (dy === -1) g.fillRect(X, Y, TS, 3);
          if (dy === 1) g.fillRect(X, Y + TS - 3, TS, 3);
          if (dx === -1) g.fillRect(X, Y, 3, TS);
          if (dx === 1) g.fillRect(X + TS - 3, Y, 3, TS);
          g.fillStyle = 'rgba(30,70,110,.35)';
          if (dy === -1) g.fillRect(X, Y + 3, TS, 4);
          if (dx === -1) g.fillRect(X + 3, Y, 4, TS);
          if (dx === 1) g.fillRect(X + TS - 7, Y, 4, TS);
        }
      }
    }
    // 暗月界：浮岛的崖壁（下方是虚空时画一截带硬边阴影的岩壁），其余边缘一道微光
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (tile(x, y) !== T.VOID) continue;
      const X = x * TS, Y = y * TS;
      const land = (dx, dy) => { const nt = tile(x + dx, y + dy); return nt === T.MOON || nt === T.MOONPATH; };
      if (land(0, -1)) this.paintCliff(g, x, y);
      g.fillStyle = 'rgba(190,165,255,.45)';
      if (land(0, 1)) g.fillRect(X, Y + TS - 2, TS, 2);
      if (land(-1, 0)) g.fillRect(X, Y, 2, TS);
      if (land(1, 0)) g.fillRect(X + TS - 2, Y, 2, TS);
    }
    // 广场马赛克：云溪镇喷泉周围的圆环（手工布局的坐标）
    if (this.world.id === 'town' && (!this.world.generator || this.world.generator === 'yunxi-v1')) {
    g.save();
    g.strokeStyle = 'rgba(170,140,110,.55)';
    g.lineWidth = 6;
    g.beginPath(); g.arc(22.5 * TS, 23.5 * TS, 3.1 * TS, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(200,120,90,.35)';
    g.lineWidth = 3;
    g.beginPath(); g.arc(22.5 * TS, 23.5 * TS, 3.6 * TS, 0, Math.PI * 2); g.stroke();
    g.restore();
    }

    // 静态物体
    for (const o of this.world.objects) {
      const X = o.x * TS, Y = o.y * TS;
      if (o.type === 'fence') this.drawFence(g, o, X, Y);
      else if (o.type === 'crop') this.drawCrop(g, o, X, Y);
      else if (o.type === 'bench') this.drawBench(g, X, Y);
      else if (o.type === 'rock') this.drawRock(g, o, X, Y);
      else if (o.type === 'stage') this.drawStage(g, o, X, Y);
      else if (o.type === 'hay') this.drawHay(g, X, Y);
      else if (o.type === 'anvil') this.drawAnvil(g, X, Y);
      else if (o.type === 'woodpile') this.drawWoodpile(g, X, Y);
    }
    // 建筑
    this.windows = [];
    this.chimneys = [];
    for (const b of this.world.buildings) this.drawBuilding(g, b);
  }

  /** 这一格的地貌调色板（生成器 layout-v1 按区域给出；云溪镇没有，用默认的草地色） */
  grassPal(x, y) {
    const w = this.world;
    if (!w.biomes || !w.biome) return DEFAULT_PAL;
    return w.biomes[w.biome[y * w.W + x]] || DEFAULT_PAL;
  }

  /**
   * 草地与水面的底色：先在 1/4 分辨率的小画布上按噪声逐点算色，再平滑放大铺满整张底图——
   * 得到的是柔和的大色块过渡（像水彩铺底），而不是一格格的像素块；岸边也自然地晕开。
   */
  paintWash(g) {
    const { W, H } = this.world, k = TS / 4;
    const wc = document.createElement('canvas');
    wc.width = W * 4; wc.height = H * 4;
    const wg = wc.getContext('2d');
    const img = wg.createImageData(wc.width, wc.height), d = img.data;
    const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
    const cache = new Map();
    const pal = (p) => { if (!cache.has(p)) cache.set(p, [rgb(p.grass[0]), rgb(p.grass[1])]); return cache.get(p); };
    const WATER = [rgb('#478ea3'), rgb('#68abb8')], DEEP = [rgb('#2e6d86'), rgb('#3f8399')];
    const MOON = [rgb('#3d3574'), rgb('#6457a8')], VOID = [rgb('#0c0a24'), rgb('#2a1d5c')];
    for (let py = 0; py < wc.height; py++) for (let px = 0; px < wc.width; px++) {
      const x = Math.floor(px / 4), y = Math.floor(py / 4), t = this.tileAt(x, y);
      const wx = px * k, wy = py * k;
      let a, b, n;
      if (t === T.WATER || t === T.DEEP) { [a, b] = t === T.DEEP ? DEEP : WATER; n = vnoise(wx / 90, wy / 90, 3) * 0.8 + vnoise(wx / 23, wy / 23, 5) * 0.2; }
      else if (t === T.MOON || t === T.MOONPATH) { [a, b] = MOON; n = vnoise(wx / 120, wy / 120, 5) * 0.75 + vnoise(wx / 31, wy / 31, 6) * 0.25; }
      else if (t === T.VOID) { [a, b] = VOID; n = vnoise(wx / 160, wy / 90, 9) * 0.8 + vnoise(wx / 40, wy / 40, 8) * 0.2; }
      else { [a, b] = pal(this.grassPal(x, y)); n = vnoise(wx / 150, wy / 150) * 0.7 + vnoise(wx / 37, wy / 37, 2) * 0.3; }
      // 动画背景式的色块：把连续的明暗压成三档（暗 / 中 / 亮），边缘由放大时的平滑柔一点
      n = n < 0.4 ? 0.1 : n < 0.62 ? 0.5 : 0.92;
      const i = (py * wc.width + px) * 4;
      for (let j = 0; j < 3; j++) d[i + j] = a[j] + (b[j] - a[j]) * clamp01(n);
      d[i + 3] = 255;
    }
    wg.putImageData(img, 0, 0);
    g.save();
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(wc, 0, 0, W * TS, H * TS);
    g.restore();
  }

  /** 草：底色在 paintWash 里；这里只画几簇弯弯的草叶，花地再点上五瓣小花 */
  paintGrass(g, x, y, flowers) {
    const X = x * TS, Y = y * TS;
    const pal = this.grassPal(x, y);
    g.lineCap = 'round';
    // 一格两簇：细、短、半透明，只是给大色块加一点质感
    for (let i = 0; i < 2; i++) {
      if (h2(x, y, i + 70) < 0.35) continue;
      const tx = X + 3 + h2(x, y, i) * 26, ty = Y + 6 + h2(y, x, i + 9) * 22;
      g.globalAlpha = 0.6;
      for (let j = -1; j <= 1; j++) {
        g.strokeStyle = h2(x, y, i * 3 + j + 3) > 0.5 ? pal.blade[0] : pal.blade[1];
        g.lineWidth = 0.8;
        g.beginPath(); g.moveTo(tx + j * 1.2, ty + 3); g.quadraticCurveTo(tx + j * 1.6, ty + 1, tx + j * 2.4, ty - 1.2 - (j ? 0 : 1.2)); g.stroke();
      }
      g.globalAlpha = 1;
    }
    if (flowers) {
      const cols = ['#ff8fb0', '#ffd96a', '#ffffff', '#c0a0ff', '#ffa86a', '#8fd0ff'];
      const n = 3 + Math.floor(h2(x, y, 5) * 3);
      for (let i = 0; i < n; i++) {
        const fx = X + 4 + h2(x, y, i + 20) * 24, fy = Y + 4 + h2(x, y, i + 40) * 24;
        g.strokeStyle = '#4f8a3a'; g.lineWidth = 0.8; g.beginPath(); g.moveTo(fx, fy + 1); g.lineTo(fx, fy + 4.5); g.stroke();
        g.fillStyle = cols[Math.floor(h2(x, y, i + 60) * cols.length)];
        for (let p = 0; p < 5; p++) { const a = p * 1.2566; g.beginPath(); g.ellipse(fx + Math.cos(a) * 1.3, fy + Math.sin(a) * 1.3, 1.25, 0.9, a, 0, 7); g.fill(); }
        g.fillStyle = '#e9a93a'; g.beginPath(); g.arc(fx, fy, 0.7, 0, 7); g.fill();
      }
    }
    // 奇幻地貌的地表细节（只有带 biomes 的 layout-v1 地图；云溪镇没有 biomes，不受影响）
    const bio = this.world.biomes && this.world.biome ? pal.id : null;
    if (bio) this.paintBiomeDetail(g, x, y, bio);
  }

  /** 六大奇幻地貌的地表层次：金秋落叶、遗迹碎石与苔藓、森林落叶层、旧城与城堡的石板 */
  paintBiomeDetail(g, x, y, bio) {
    const X = x * TS, Y = y * TS;
    const leaf = (lx, ly, c, a) => {
      g.save(); g.translate(lx, ly); g.rotate(a);
      g.fillStyle = c; g.beginPath(); g.moveTo(-2.6, 0); g.quadraticCurveTo(0, -1.8, 2.8, 0); g.quadraticCurveTo(0, 1.8, -2.6, 0); g.fill();
      g.restore();
    };
    if (bio === 'autumn') {
      const cols = ['#e0a43a', '#d07f2a', '#c4612a', '#e6c25a'];
      const n = 2 + Math.floor(h2(x, y, 120) * 3);
      for (let i = 0; i < n; i++) leaf(X + 3 + h2(x, y, i + 121) * 26, Y + 3 + h2(x, y, i + 126) * 26, cols[Math.floor(h2(x, y, i + 131) * cols.length)], h2(x, y, i + 136) * 3);
    } else if (bio === 'forest') {
      // 林下：落叶与苔斑、零星蕨叶，树影斑驳
      if (h2(x, y, 140) > 0.35) { g.fillStyle = 'rgba(30,60,30,.16)'; g.beginPath(); g.ellipse(X + 6 + h2(x, y, 141) * 20, Y + 6 + h2(x, y, 142) * 20, 9, 5, h2(x, y, 143) * 3, 0, 7); g.fill(); }
      if (h2(x, y, 144) > 0.5) { g.fillStyle = 'rgba(120,160,70,.35)'; g.beginPath(); g.ellipse(X + 4 + h2(x, y, 145) * 24, Y + 4 + h2(x, y, 146) * 24, 5, 3, 0, 0, 7); g.fill(); }
      for (let i = 0; i < 2; i++) if (h2(x, y, i + 147) > 0.45) leaf(X + 4 + h2(x, y, i + 150) * 24, Y + 4 + h2(x, y, i + 153) * 24, i ? '#a8763a' : '#8c6a34', h2(x, y, i + 156) * 3);
    } else if (bio === 'ruins') {
      // 风化的石块、断裂的石板缝、苔藓
      if (h2(x, y, 160) > 0.4) {
        const sx = X + 4 + h2(x, y, 161) * 18, sy = Y + 4 + h2(x, y, 162) * 18, sw = 7 + h2(x, y, 163) * 6;
        g.fillStyle = 'rgba(90,80,60,.28)'; g.fillRect(sx + 1, sy + 1.5, sw, 5);
        g.fillStyle = '#b9ad93'; g.fillRect(sx, sy, sw, 5);
        g.fillStyle = 'rgba(255,250,230,.4)'; g.fillRect(sx, sy, sw, 1);
        if (h2(x, y, 164) > 0.5) { g.fillStyle = 'rgba(90,130,60,.55)'; g.beginPath(); g.ellipse(sx + sw * 0.3, sy + 4, 3, 1.4, 0, 0, 7); g.fill(); }
      }
      if (h2(x, y, 165) > 0.55) {
        g.strokeStyle = 'rgba(110,95,65,.35)'; g.lineWidth = 0.8;
        const cx = X + h2(x, y, 166) * 20, cy = Y + h2(x, y, 167) * 20;
        g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + 5, cy + 3); g.lineTo(cx + 3, cy + 8); g.lineTo(cx + 9, cy + 11); g.stroke();
      }
      if (h2(x, y, 168) > 0.6) { g.fillStyle = 'rgba(96,134,62,.4)'; g.beginPath(); g.ellipse(X + 5 + h2(x, y, 169) * 22, Y + 5 + h2(x, y, 170) * 22, 4.5, 2.6, 0, 0, 7); g.fill(); }
    } else if (bio === 'old_town' || bio === 'castle') {
      // 旧城 / 城堡：零散露出的鹅卵石与修琢石板
      if (h2(x, y, 180) > 0.45) {
        const sx = X + 3 + h2(x, y, 181) * 20, sy = Y + 3 + h2(x, y, 182) * 22;
        for (let i = 0; i < 3; i++) {
          const px = sx + (i % 2) * 6 + h2(x, y, i + 183) * 2, py = sy + Math.floor(i / 2) * 5;
          g.fillStyle = bio === 'castle' ? '#8a8796' : '#8d8880'; g.beginPath(); g.ellipse(px + 3, py + 2, 3.2, 2.2, 0, 0, 7); g.fill();
          g.fillStyle = 'rgba(255,250,235,.28)'; g.beginPath(); g.ellipse(px + 2.4, py + 1.4, 1.6, 0.9, 0, 0, 7); g.fill();
        }
      }
      if (bio === 'old_town' && h2(x, y, 188) > 0.75) leaf(X + 4 + h2(x, y, 189) * 24, Y + 4 + h2(x, y, 190) * 24, '#c98a3a', h2(x, y, 191) * 3);
      if (bio === 'castle' && h2(x, y, 192) > 0.7) { g.strokeStyle = 'rgba(30,28,40,.3)'; g.lineWidth = 0.7; g.strokeRect(X + 4 + h2(x, y, 193) * 12, Y + 4 + h2(x, y, 194) * 12, 12, 9); }
    } else if (bio === 'lake') {
      // 湖畔：近水的草地上零星白色小花
      if (h2(x, y, 196) > 0.7) { g.fillStyle = 'rgba(245,245,255,.7)'; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(X + 6 + h2(x, y, i + 197) * 20, Y + 6 + h2(x, y, i + 200) * 20, 1.1, 0, 7); g.fill(); } }
    }
  }

  /** 暗月草：底色在 paintWash；这里是几簇发微光的弯草和偶尔一颗四角星的亮点（sparkle 在 objects.js） */
  paintMoonGrass(g, x, y) {
    const X = x * TS, Y = y * TS;
    g.lineCap = 'round';
    for (let i = 0; i < 2; i++) {
      if (h2(x, y, i + 70) < 0.4) continue;
      const tx = X + 3 + h2(x, y, i) * 26, ty = Y + 6 + h2(y, x, i + 9) * 22;
      for (let j = -1; j <= 1; j++) {
        g.strokeStyle = h2(x, y, i * 3 + j + 3) > 0.5 ? '#7d6fc8' : '#a493e6';
        g.lineWidth = 0.9;
        g.beginPath(); g.moveTo(tx + j * 1.2, ty + 3); g.quadraticCurveTo(tx + j * 1.6, ty + 1, tx + j * 2.4, ty - 1.4 - (j ? 0 : 1.4)); g.stroke();
      }
    }
    if (h2(x, y, 11) > 0.72) this.sparkle(g, X + 4 + h2(x, y, 12) * 24, Y + 4 + h2(x, y, 13) * 24, 1.8, '#d9ccff');
  }

  /** 虚空：底色（深靛的星云带）在 paintWash；这里撒星星 */
  paintVoid(g, x, y) {
    const X = x * TS, Y = y * TS;
    for (let i = 0; i < 2; i++) if (h2(x, y, 20 + i) > 0.6) {
      const sx = X + h2(x, y, 40 + i) * 30, sy = Y + h2(x, y, 50 + i) * 30;
      if (h2(x, y, 30 + i) > 0.85) this.sparkle(g, sx, sy, 2.2, '#fff6d0');
      else { g.fillStyle = 'rgba(210,200,255,.75)'; g.beginPath(); g.arc(sx, sy, 0.8, 0, 7); g.fill(); }
    }
  }

  /** 浮岛的崖壁：上沿一道受光的唇边，岩面两块平涂明暗，下沿参差地断进虚空 */
  paintCliff(g, x, y) {
    const X = x * TS, Y = y * TS, d = 12 + h2(x, y, 61) * 8;
    const jag = (k) => Y + d - h2(x + k, y, 62) * 5;
    g.beginPath(); g.moveTo(X, Y);
    g.lineTo(X + TS, Y);
    for (let k = 4; k >= 0; k--) g.lineTo(X + (k / 4) * TS, jag(k) + (k % 2 ? 3 : 0));
    g.closePath();
    g.fillStyle = '#3a2d6e'; g.fill();
    g.save(); g.clip();
    g.fillStyle = '#2a2056'; g.fillRect(X + TS * (0.45 + h2(x, y, 63) * 0.2), Y, TS, d + 4);
    g.fillStyle = '#5a4b9a'; g.fillRect(X, Y, TS, 3);
    g.restore();
    g.strokeStyle = 'rgba(20,12,44,.8)'; g.lineWidth = 0.8; g.stroke();
  }

  /** 石板路：错缝的圆角石块，上沿受光、下沿压暗 */
  paintCobble(g, x, y, C = COBBLE) {
    const X = x * TS, Y = y * TS;
    g.fillStyle = C.gap;
    g.fillRect(X, Y, TS, TS);
    for (let r = 0; r < 4; r++) {
      const off = (r + y * 4) % 2 ? 4 : 0;
      for (let cI = -1; cI < 4; cI++) {
        const sx = X + cI * 8 + off, sy = Y + r * 8;
        const n = h2(x * 4 + cI, y * 4 + r);
        const x0 = Math.max(X, sx + 0.8), x1 = Math.min(X + TS, sx + 7.6);
        if (x1 - x0 < 1) continue;
        g.fillStyle = n > 0.5 ? C.a : C.b;
        roundRect(g, x0, sy + 0.8, x1 - x0, 6.6, 2); g.fill();
        g.fillStyle = C.hi; g.fillRect(x0 + 1, sy + 1.4, x1 - x0 - 2, 1);
        g.fillStyle = C.lo; g.fillRect(x0 + 1, sy + 5.6, x1 - x0 - 2, 1.6);
      }
    }
  }

  paintPlaza(g, x, y) {
    const X = x * TS, Y = y * TS;
    const alt = (x + y) % 2;
    g.fillStyle = alt ? '#e8dcc2' : '#ddd0b3';
    g.fillRect(X, Y, TS, TS);
    g.fillStyle = 'rgba(150,125,95,.35)';
    g.fillRect(X, Y, TS, 1); g.fillRect(X, Y, 1, TS);
    g.fillStyle = 'rgba(255,255,255,.25)';
    g.fillRect(X + 1, Y + 1, TS - 2, 1);
    if (h2(x, y, 11) > 0.8) { g.fillStyle = 'rgba(150,125,95,.25)'; g.fillRect(X + 8 + h2(x, y) * 12, Y + 10, 6, 1); }
  }

  /** 土路 / 沙地 / 田土：平涂底色 + 几块带硬边阴影的小石子（不再撒像素点） */
  paintGround(g, x, y, base) {
    const X = x * TS, Y = y * TS;
    g.fillStyle = base; g.fillRect(X, Y, TS, TS);
    if (h2(x, y, 3) > 0.5) { g.fillStyle = shadeHex(base, -0.06); g.beginPath(); g.ellipse(X + 8 + h2(x, y, 4) * 16, Y + 8 + h2(x, y, 5) * 16, 7, 4, 0, 0, 7); g.fill(); }
    for (let i = 0; i < 3; i++) {
      if (h2(x, y, i + 80) < 0.45) continue;
      const px = X + 3 + h2(x, y, i + 30) * 26, py = Y + 3 + h2(x, y, i + 50) * 26, r = 1 + h2(x, y, i + 90) * 1.2;
      g.fillStyle = shadeHex(base, -0.22); g.beginPath(); g.ellipse(px + 0.4, py + 0.5, r, r * 0.7, 0, 0, 7); g.fill();
      g.fillStyle = shadeHex(base, 0.12); g.beginPath(); g.ellipse(px, py, r, r * 0.65, 0, 0, 7); g.fill();
    }
  }

  // 静态道具：art/props.js 里按 key 缓存的赛璐璐小图
  drawFence(g, o, X, Y) { P.stampProp(g, P.fence(o.dir === 'h' ? 'h' : 'v'), X, Y); }
  drawCrop(g, o, X, Y) { P.stampProp(g, P.crop(o.kind === 'melon' ? 'melon' : 'veg', Math.floor(h2(o.x, o.y, 7) * 8)), X, Y); }
  drawBench(g, X, Y) { P.stampProp(g, P.bench(), X, Y); }
  drawRock(g, o, X, Y) { P.stampProp(g, P.rock(o.v || 0), X, Y); }
  drawStage(g, o, X, Y) { P.stampProp(g, P.stage(o.w * TS, o.h * TS), X, Y); }
  drawHay(g, X, Y) { P.stampProp(g, P.hay(), X, Y); }
  drawAnvil(g, X, Y) { P.stampProp(g, P.anvil(), X, Y); }
  drawWoodpile(g, X, Y) { P.stampProp(g, P.woodpile(), X, Y); }

  /**
   * 建筑：按形状文法拼出来（art/building.js）。云溪镇的建筑按类型取风格；世界包里的建筑带 style（多世界设计 §3.2）：
   *   roofShape gable 人字 / eave 翘檐 / hip 四坡 / thatch 茅草 / flat 平顶 / spire 尖塔 / dome 圆顶；material plaster / wood / timber / stone / brick；
   *   decor chimney 烟囱 / flowers 花箱 / awning 遮阳篷 / lantern 门灯 / ivy 爬藤 / banner 旗帜 / bell 钟
   */
  drawBuilding(g, b) {
    if (b.state === 'ruin') return this.drawRuin(g, b);
    paintBuilding(g, b, this, this.ss || 1);
  }

  /** 废墟：断墙、塌下来的屋顶、瓦砾和杂草（仍然占地、挡路），见 art/building.js */
  drawRuin(g, b) { paintRuin(g, b, this.ss || 1); }

  buildMinimap() {
    const { W, H, tiles } = this.world;
    const s = 3;
    const c = document.createElement('canvas');
    c.width = W * s; c.height = H * s;
    const g = c.getContext('2d');
    const col = { 0: '#7aa65e', 1: '#d7c79f', 2: '#e4d8bd', 3: '#c6a06a', 4: '#5a9aae', 5: '#e9d59c', 6: '#a77a4c', 7: '#8a5c3a', 8: '#b98b58', 9: '#3a7590', 10: '#8ab46a', 11: '#4a4288', 12: '#0e0a26', 13: '#8d86b8' };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const t = tiles[y * W + x];
      const pal = (t === 0 || t === 10) && this.world.biomes ? this.grassPal(x, y) : null;
      g.fillStyle = pal ? pal.grass[1] : col[t];
      g.fillRect(x * s, y * s, s, s);
    }
    for (const o of this.world.objects) if (o.type === 'moonwell' || o.type === 'crystal') { g.fillStyle = '#c9b8ff'; g.fillRect(o.x * s, o.y * s, (o.w || 1) * s, (o.h || 1) * s); } else if (o.type === 'tree') { g.fillStyle = o.kind === 'sakura' ? '#e89ab8' : '#3f7d3c'; g.fillRect(o.x * s, o.y * s, s, s); }
    for (const b of this.world.buildings) { g.fillStyle = b.roof; g.fillRect(b.x * s, b.y * s, b.w * s, b.h * s); g.strokeStyle = 'rgba(0,0,0,.4)'; g.strokeRect(b.x * s + 0.5, b.y * s + 0.5, b.w * s - 1, b.h * s - 1); }
    this.miniBase = c;
    this.miniScale = s;
    this.mini.width = W * s; this.mini.height = H * s;
  }
}
