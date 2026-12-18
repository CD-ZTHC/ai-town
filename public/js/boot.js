// 部署窗口（重构方案 §7.5）：经典脚本，放在模块入口之前。
// 入口模块或它依赖的模块加载失败（服务正在重启、新旧版本混杂）时，提示并按 2 / 5 / 10 秒退避刷新，最多 3 次。
// 模块图加载成功后 version.js 会清掉重试计数。
(function () {
  var KEY = 'town-boot-retry';
  var WAIT = [2000, 5000, 10000];
  var shown = false;
  function tries() { try { return Number(sessionStorage.getItem(KEY) || 0); } catch (e) { return 3; } }
  function note(text) {
    var el = document.getElementById('boot-bar');
    if (!el) {
      el = document.createElement('div');
      el.id = 'boot-bar';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:10000;max-width:calc(100vw - 32px);padding:10px 16px;border-radius:12px;background:rgba(30,34,52,.94);color:#f3ecff;font:14px/1.5 system-ui,sans-serif;text-align:center;box-shadow:0 6px 20px rgba(0,0,0,.35)';
      (document.body || document.documentElement).appendChild(el);
    }
    el.textContent = text;
  }
  // 世界主题：样式表加载前按地址里的世界 id 挂上 data-theme，加载画面一开始就是对应世界的配色（与 js/theme.js 的 worldTheme 一致）。
  // 镜川直接确定；其它世界等 init 带回 worldId 与地图生成器后由 main.js 决定。云溪镇与默认世界不挂，样式不变。
  try {
    var wm = /\/w\/([a-z][a-z0-9_]{1,23})(?:\/|$)/.exec(location.pathname);
    if (wm && wm[1] === 'jingchuan') document.documentElement.setAttribute('data-theme', 'jingchuan');
  } catch (e) { /* 忽略 */ }
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (shown || !t || t.tagName !== 'SCRIPT' || t.type !== 'module') return;
    shown = true;
    var n = tries();
    if (n >= WAIT.length) { note('页面没能加载完整，请稍后手动刷新'); return; }
    try { sessionStorage.setItem(KEY, String(n + 1)); } catch (err) { /* 隐私模式 */ }
    note('服务正在更新，' + WAIT[n] / 1000 + ' 秒后自动重试…');
    setTimeout(function () { location.reload(); }, WAIT[n]);
  }, true);
})();
