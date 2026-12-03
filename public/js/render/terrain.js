// 静态层：地形瓦片、树木、围栏与农田等静态物件、建筑、小地图底图（世界变化时重建一次）
// 以 Renderer 的方法形式挂载（见 render.js 末尾），方法里的 this 就是 Renderer。
import { shade } from '../sprites.js';
import { buildTree, buildBush } from '../art/plant.js';
import { TREE_SPECIES } from '../art/catalog.js';
import { paintBuilding } from '../art/building.js';
import { TS, T, h2, vnoise, mix, clamp01, roundRect } from './util.js';

// 默认色板偏灰绿、偏柔（江南水乡的雨后草地，而不是荧光绿），湖水带一点青
const DEFAULT_PAL = { grass: ['#6a9a50', '#88b268'], blade: ['#5b8a46', '#9cc27c'] };

export class Terrain {
  /** 树与灌木：按种子长出来的矢量植物（art/plant.js），每个树种缓存 4 个变体 */
  buildTreeSprites() {
    this.trees = {};
    for (const k of Object.keys(TREE_SPECIES)) this.trees[k] = [0, 1, 2, 3].map((i) => buildTree(k, (i + 0.5) / 4));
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
      else if (t === T.MOONPATH) this.paintSpeckle(g, x, y, '#8d86b8', '#77709f', '#a9a2d4');
      else if (t === T.VOID) this.paintVoid(g, x, y);
      else if (t === T.PLAZA) this.paintPlaza(g, x, y);
      else if (t === T.DIRT) this.paintSpeckle(g, x, y, '#c9a46e', '#b58f5a', '#d8b884');
      else if (t === T.SAND) this.paintSpeckle(g, x, y, '#ecd9a2', '#dcc68a', '#f6e8bd');
      else if (t === T.SOIL) {
        this.paintSpeckle(g, x, y, '#8a5c3a', '#744a2c', '#9a6a45');
        g.fillStyle = 'rgba(60,35,20,.45)';
        for (let i = 4; i < TS; i += 8) g.fillRect(X, Y + i, TS, 2);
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
    // 暗月界：浮岛边缘的微光
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (tile(x, y) !== T.VOID) continue;
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const nt = tile(x + dx, y + dy);
        if (nt !== T.MOON && nt !== T.MOONPATH) continue;
        const X = x * TS, Y = y * TS;
        g.fillStyle = dy === -1 ? 'rgba(60,40,110,.95)' : 'rgba(170,140,255,.35)';
        if (dy === -1) g.fillRect(X, Y, TS, 10); // 岛的侧面
        if (dy === 1) g.fillRect(X, Y + TS - 3, TS, 3);
        if (dx === -1) g.fillRect(X, Y, 3, TS);
        if (dx === 1) g.fillRect(X + TS - 3, Y, 3, TS);
      }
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
    for (let py = 0; py < wc.height; py++) for (let px = 0; px < wc.width; px++) {
      const x = Math.floor(px / 4), y = Math.floor(py / 4), t = this.tileAt(x, y);
      const wx = px * k, wy = py * k;
      let a, b, n;
      if (t === T.WATER || t === T.DEEP) { [a, b] = t === T.DEEP ? DEEP : WATER; n = vnoise(wx / 90, wy / 90, 3) * 0.8 + vnoise(wx / 23, wy / 23, 5) * 0.2; }
      else { [a, b] = pal(this.grassPal(x, y)); n = vnoise(wx / 150, wy / 150) * 0.7 + vnoise(wx / 37, wy / 37, 2) * 0.3 + (h2(px, py) - 0.5) * 0.12; }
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
  }

  paintMoonGrass(g, x, y) {
    const X = x * TS, Y = y * TS;
    for (let by = 0; by < TS; by += 4) for (let bx = 0; bx < TS; bx += 4) {
      const n = vnoise((X + bx) / 120, (Y + by) / 120, 5) * 0.8 + (h2(X + bx, Y + by, 3) - 0.5) * 0.3;
      g.fillStyle = mix('#3b3470', '#5a4f9a', n);
      g.fillRect(X + bx, Y + by, 4, 4);
    }
    if (h2(x, y, 11) > 0.7) { g.fillStyle = '#b9a8ff'; g.fillRect(X + h2(x, y, 12) * 28, Y + h2(x, y, 13) * 28, 2, 2); }
  }

  paintVoid(g, x, y) {
    const X = x * TS, Y = y * TS;
    g.fillStyle = mix('#0b0820', '#1a1240', vnoise(x / 6, y / 6, 9));
    g.fillRect(X, Y, TS, TS);
    for (let i = 0; i < 2; i++) if (h2(x, y, 20 + i) > 0.55) {
      g.fillStyle = h2(x, y, 30 + i) > 0.8 ? '#fff6d0' : 'rgba(200,190,255,.7)';
      g.fillRect(X + h2(x, y, 40 + i) * 30, Y + h2(x, y, 50 + i) * 30, 1.5, 1.5);
    }
  }

  /** 石板路：错缝的圆角石块，上沿受光、下沿压暗 */
  paintCobble(g, x, y) {
    const X = x * TS, Y = y * TS;
    g.fillStyle = '#a89676';
    g.fillRect(X, Y, TS, TS);
    for (let r = 0; r < 4; r++) {
      const off = (r + y * 4) % 2 ? 4 : 0;
      for (let cI = -1; cI < 4; cI++) {
        const sx = X + cI * 8 + off, sy = Y + r * 8;
        const n = h2(x * 4 + cI, y * 4 + r);
        const x0 = Math.max(X, sx + 0.8), x1 = Math.min(X + TS, sx + 7.6);
        if (x1 - x0 < 1) continue;
        g.fillStyle = mix('#c7b48a', '#e2d3ad', n);
        roundRect(g, x0, sy + 0.8, x1 - x0, 6.6, 2); g.fill();
        g.fillStyle = 'rgba(255,250,230,.35)'; g.fillRect(x0 + 1, sy + 1.4, x1 - x0 - 2, 1);
        g.fillStyle = 'rgba(80,60,40,.18)'; g.fillRect(x0 + 1, sy + 6.2, x1 - x0 - 2, 1);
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

  paintSpeckle(g, x, y, base, dark, light) {
    const X = x * TS, Y = y * TS;
    g.fillStyle = base;
    g.fillRect(X, Y, TS, TS);
    for (let i = 0; i < 14; i++) {
      g.fillStyle = h2(x, y, i) > 0.5 ? dark : light;
      g.fillRect(X + Math.floor(h2(x, y, i + 30) * 30), Y + Math.floor(h2(x, y, i + 50) * 30), 2, 2);
    }
  }

  drawFence(g, o, X, Y) {
    // 木栅栏：圆头立柱 + 两道横木，左亮右暗
    g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(X, Y + 25, TS, 3);
    const rail = g.createLinearGradient(0, Y + 10, 0, Y + 22); rail.addColorStop(0, '#a77d52'); rail.addColorStop(1, '#6e4c2e');
    g.fillStyle = rail;
    if (o.dir === 'h') { roundRect(g, X, Y + 10, TS, 4, 1.5); g.fill(); roundRect(g, X, Y + 18, TS, 4, 1.5); g.fill(); }
    else { roundRect(g, X + 13, Y, 6, TS, 2); g.fill(); }
    const post = g.createLinearGradient(X + 12, 0, X + 20, 0); post.addColorStop(0, '#c9a072'); post.addColorStop(0.5, '#a57b50'); post.addColorStop(1, '#6e4c2e');
    g.fillStyle = post; g.beginPath(); g.moveTo(X + 12, Y + 26); g.lineTo(X + 12, Y + 7); g.quadraticCurveTo(X + 16, Y + 2, X + 20, Y + 7); g.lineTo(X + 20, Y + 26); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(50,30,20,.5)'; g.lineWidth = 0.8; g.stroke();
  }

  drawCrop(g, o, X, Y) {
    for (let i = 0; i < 3; i++) {
      const cx = X + 5 + i * 10, cy = Y + 16;
      if (o.kind === 'melon') {
        g.fillStyle = '#3c7a2e'; g.fillRect(cx - 4, cy - 6, 8, 3);
        g.fillStyle = '#2f6d2f'; g.beginPath(); g.ellipse(cx, cy + 2, 5, 4, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#5aa84a'; g.fillRect(cx - 3, cy, 1, 5); g.fillRect(cx, cy - 1, 1, 6); g.fillRect(cx + 3, cy, 1, 5);
      } else {
        g.fillStyle = '#4f9a3c'; g.fillRect(cx - 1, cy - 6, 2, 8);
        g.fillStyle = '#6fc24f'; g.fillRect(cx - 4, cy - 3, 3, 2); g.fillRect(cx + 1, cy - 5, 3, 2);
        if (h2(i, o.x, o.y) > 0.5) { g.fillStyle = '#e04a3a'; g.fillRect(cx - 1, cy + 1, 3, 3); }
      }
    }
  }

  drawBench(g, X, Y) {
    g.fillStyle = 'rgba(0,0,0,.16)'; g.beginPath(); g.ellipse(X + 17, Y + 24, 15, 3.5, 0, 0, 7); g.fill();
    g.fillStyle = '#3e3a40'; g.fillRect(X + 4, Y + 15, 3, 9); g.fillRect(X + 25, Y + 15, 3, 9);
    const seat = g.createLinearGradient(0, Y + 12, 0, Y + 19); seat.addColorStop(0, '#d29a66'); seat.addColorStop(1, '#8a5a32');
    g.fillStyle = seat; roundRect(g, X + 2, Y + 12.5, 28, 5.5, 2); g.fill();
    const back = g.createLinearGradient(0, Y + 5, 0, Y + 10); back.addColorStop(0, '#c08a58'); back.addColorStop(1, '#7e5230');
    g.fillStyle = back; roundRect(g, X + 2, Y + 5.5, 28, 4.5, 2); g.fill();
    g.strokeStyle = 'rgba(60,35,20,.45)'; g.lineWidth = 0.8; roundRect(g, X + 2, Y + 12.5, 28, 5.5, 2); g.stroke(); roundRect(g, X + 2, Y + 5.5, 28, 4.5, 2); g.stroke();
  }

  drawRock(g, o, X, Y) {
    // 圆润的石头：顶光径向渐变 + 一道高光 + 底部苔痕
    const r = 5 + o.v * 5, cx = X + 16, cy = Y + 18;
    g.fillStyle = 'rgba(0,0,0,.16)'; g.beginPath(); g.ellipse(cx + 1.5, cy + r * 0.55, r + 2.5, r * 0.45, 0, 0, 7); g.fill();
    const rg = g.createRadialGradient(cx - r * 0.4, cy - r * 0.5, 1, cx, cy, r * 1.2);
    rg.addColorStop(0, '#d4d8dc'); rg.addColorStop(0.6, '#9aa0a8'); rg.addColorStop(1, '#6a6f78');
    g.fillStyle = rg; g.beginPath(); g.ellipse(cx, cy, r, r * 0.75, 0, 0, 7); g.fill();
    g.strokeStyle = 'rgba(40,40,50,.45)'; g.lineWidth = 0.8; g.stroke();
    g.fillStyle = 'rgba(90,140,70,.45)'; g.beginPath(); g.ellipse(cx + r * 0.2, cy + r * 0.5, r * 0.6, r * 0.18, 0, 0, 7); g.fill();
  }

  drawStage(g, o, X, Y) {
    const w = o.w * TS, h = o.h * TS;
    g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(X + 4, Y + 6, w, h);
    g.fillStyle = '#7a4f2e'; g.fillRect(X, Y + h - 8, w, 8);
    for (let i = 0; i < w; i += 8) { g.fillStyle = i % 16 ? '#c08a55' : '#b37d4a'; g.fillRect(X + i, Y, 7, h - 8); }
    g.fillStyle = '#d9a46a'; g.fillRect(X, Y, w, 2);
    // 彩旗
    const cols = ['#ff6b6b', '#ffd166', '#4ecdc4', '#a78bfa', '#ff9f68'];
    g.strokeStyle = '#5a4030'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(X, Y + 2); g.quadraticCurveTo(X + w / 2, Y + 14, X + w, Y + 2); g.stroke();
    for (let i = 1; i < 12; i++) {
      const t = i / 12, fx = X + w * t, fy = Y + 2 + Math.sin(t * Math.PI) * 6;
      g.fillStyle = cols[i % cols.length];
      g.beginPath(); g.moveTo(fx - 4, fy); g.lineTo(fx + 4, fy); g.lineTo(fx, fy + 7); g.fill();
    }
  }

  drawHay(g, X, Y) {
    g.fillStyle = 'rgba(0,0,0,.18)'; g.beginPath(); g.ellipse(X + 17, Y + 26, 15, 5, 0, 0, 7); g.fill();
    g.fillStyle = '#d9b44a'; g.beginPath(); g.ellipse(X + 16, Y + 18, 14, 11, 0, 0, 7); g.fill();
    g.fillStyle = '#e9cb6a'; for (let i = 0; i < 8; i++) g.fillRect(X + 5 + i * 3, Y + 10 + (i % 3) * 3, 2, 8);
    g.fillStyle = '#b58f2f'; g.fillRect(X + 3, Y + 18, 26, 2);
  }

  drawAnvil(g, X, Y) {
    g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(X + 6, Y + 24, 22, 4);
    g.fillStyle = '#6a4a30'; g.fillRect(X + 9, Y + 16, 14, 10);
    g.fillStyle = '#4a4e57'; g.fillRect(X + 5, Y + 9, 22, 7); g.fillRect(X + 11, Y + 15, 10, 4);
    g.fillStyle = '#6f7582'; g.fillRect(X + 5, Y + 9, 22, 2);
  }

  drawWoodpile(g, X, Y) {
    for (let r = 0; r < 3; r++) for (let i = 0; i < 3 - r; i++) {
      const cx = X + 8 + i * 9 + r * 4.5, cy = Y + 24 - r * 7;
      g.fillStyle = '#8a5a30'; g.beginPath(); g.arc(cx, cy, 4.5, 0, 7); g.fill();
      g.fillStyle = '#d9b27a'; g.beginPath(); g.arc(cx, cy, 3, 0, 7); g.fill();
      g.fillStyle = '#b48650'; g.fillRect(cx - 1, cy - 1, 2, 2);
    }
  }

  /**
   * 建筑：按形状文法拼出来（art/building.js）。云溪镇的建筑按类型取风格；世界包里的建筑带 style（多世界设计 §3.2）：
   *   roofShape gable 人字 / eave 翘檐 / hip 四坡 / thatch 茅草 / flat 平顶 / spire 尖塔 / dome 圆顶；material plaster / wood / timber / stone / brick；
   *   decor chimney 烟囱 / flowers 花箱 / awning 遮阳篷 / lantern 门灯 / ivy 爬藤 / banner 旗帜 / bell 钟
   */
  drawBuilding(g, b) {
    if (b.state === 'ruin') return this.drawRuin(g, b);
    paintBuilding(g, b, this, this.ss || 1);
  }

  /** 废墟：断墙、塌下来的屋顶、瓦砾和杂草（仍然占地、挡路） */
  drawRuin(g, b) {
    const X = b.x * TS, Y = b.y * TS, w = b.w * TS, h = b.h * TS;
    const wallC = shade(b.wall || '#e8dcc4', -0.18);
    g.fillStyle = 'rgba(20,30,20,.18)'; g.fillRect(X + 4, Y + h - 4, w, 8);
    g.fillStyle = '#9c8a74'; g.fillRect(X + 2, Y + h * 0.55, w - 4, h * 0.45);
    // 高低不一的断墙
    for (let i = 0, xx = X + 2; xx < X + w - 2; i++, xx += 10) {
      const hh = 10 + Math.floor(h2(b.x + i, b.y, 3) * (h * 0.5));
      g.fillStyle = shade(wallC, h2(i, b.y) > 0.5 ? 0.05 : -0.06);
      g.fillRect(xx, Y + h - 6 - hh, Math.min(10, X + w - 2 - xx), hh);
    }
    // 塌下的屋顶梁
    g.fillStyle = shade(b.roof || '#8a6a4a', -0.25);
    g.save(); g.translate(X + w * 0.45, Y + h * 0.62); g.rotate(-0.35); g.fillRect(-w * 0.3, -3, w * 0.6, 7); g.restore();
    // 瓦砾与杂草
    for (let i = 0; i < 18; i++) {
      const rx = X + 4 + h2(b.x, i, 11) * (w - 10), ry = Y + h * 0.6 + h2(b.y, i, 13) * (h * 0.36);
      g.fillStyle = i % 3 ? '#8e8272' : '#6f6558'; g.fillRect(rx, ry, 4 + (i % 3), 3);
    }
    for (let i = 0; i < 10; i++) {
      const gx = X + 3 + h2(b.x, i, 17) * (w - 6), gy = Y + h - 8 - h2(b.y, i, 19) * 10;
      g.fillStyle = i % 2 ? '#5a9640' : '#7fb85c'; g.fillRect(gx, gy, 2, 6); g.fillRect(gx + 2, gy + 2, 2, 4);
    }
  }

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
