/**
 * widget.js — 可嵌入 Primo 后台的浮窗入口
 *
 * 用法：在 Primo 站点的 Head HTML 或后台模板里加一行
 *   <script src="http://localhost:8790/widget.js" defer></script>
 *
 * 不改动 Primo 源码，升级上游时不会冲突。
 */
(function () {
  if (window.__webimMounted) return;
  window.__webimMounted = true;

  var script = document.currentScript;
  var BASE = window.WEBIM_BASE || (script ? new URL(script.src).origin : 'http://localhost:8790');

  var style = document.createElement('style');
  style.textContent = [
    '#webim-fab{position:fixed;right:20px;bottom:20px;z-index:2147483000;height:46px;padding:0 18px;',
    'border-radius:23px;border:none;background:#1f6f4a;color:#fff;font:600 14px/1 -apple-system,Segoe UI,sans-serif;',
    'box-shadow:0 10px 28px -8px rgba(16,24,40,.45);cursor:pointer;display:flex;align-items:center;gap:8px}',
    '#webim-fab:hover{background:#1a5c3d}',
    '#webim-panel{position:fixed;right:20px;bottom:78px;width:min(440px,calc(100vw - 40px));height:min(660px,calc(100vh - 110px));',
    'z-index:2147483000;border-radius:14px;overflow:hidden;box-shadow:0 24px 60px -12px rgba(16,24,40,.4);',
    'border:1px solid #e6e7e4;background:#fff;display:none;flex-direction:column}',
    '#webim-panel.open{display:flex}',
    '#webim-panel .hd{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #e6e7e4;',
    'font:600 13px/1 -apple-system,Segoe UI,sans-serif;color:#16181a}',
    '#webim-panel .hd button{margin-left:auto;border:none;background:transparent;font-size:18px;cursor:pointer;color:#6b7280}',
    '#webim-panel iframe{flex:1;border:0;width:100%}',
  ].join('');
  document.head.appendChild(style);

  var fab = document.createElement('button');
  fab.id = 'webim-fab';
  fab.innerHTML = '<span style="font-size:16px">✦</span> AI 建站';
  fab.onclick = function () { panel.classList.toggle('open'); };

  var panel = document.createElement('div');
  panel.id = 'webim-panel';
  panel.innerHTML =
    '<div class="hd">Web IM · 对话建站<button aria-label="关闭">×</button></div>' +
    '<iframe src="' + BASE + '/" title="Web IM"></iframe>';
  panel.querySelector('button').onclick = function () { panel.classList.remove('open'); };

  document.body.appendChild(panel);
  document.body.appendChild(fab);
})();
