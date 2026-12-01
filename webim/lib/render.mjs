/**
 * render.mjs — 站点 JSON → 独立 HTML（预览 / 静态交付）
 *
 * 输出是自包含单文件：内联 CSS、无运行时依赖，可直接丢到任何静态托管。
 * 预览与导出用同一套渲染，保证"看到的就是交付的"。
 */

import { BLOCKS } from './blocks.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function baseCss(theme) {
  return `:root{
  --primary:${theme.primary};
  --accent:${theme.accent};
  --bg:${theme.bg};
  --surface:${theme.surface};
  --text:${theme.text};
  --muted:${theme.muted};
  --border:${theme.border};
  --radius:${theme.radius};
  --radius-lg:${theme.radiusLg};
  --font-sans:'${theme.fontSans}',system-ui,-apple-system,'Segoe UI',sans-serif;
  --font-display:'${theme.fontDisplay}',Georgia,serif;
}
*,*::before,*::after{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--text);font-family:var(--font-sans);
  -webkit-font-smoothing:antialiased;line-height:1.5}
img{max-width:100%;display:block}
a{color:inherit}
.btn{display:inline-block;padding:.8rem 1.5rem;border-radius:var(--radius);text-decoration:none;
  font-weight:600;font-size:.95rem;transition:transform .15s ease,opacity .15s ease}
.btn:hover{transform:translateY(-1px)}
.btn-primary{background:var(--primary);color:#fff}
.btn-ghost{border:1px solid var(--border);color:var(--text)}
.btn-ghost:hover{border-color:var(--primary)}`;
}

/** 把每个块的 scoped CSS 提出来（去掉 .xxx 前缀作用域限制，改成全局安全前缀） */
function blockCss() {
  const rules = [];
  for (const [key, b] of Object.entries(BLOCKS)) {
    const style = b.svelte.match(/<style>([\s\S]*?)<\/style>/)?.[1] || '';
    // 仅保留预览需要的排版规则；Svelte 的 :global() 在纯 HTML 里要还原
    rules.push(style.replace(/:global\(([^)]+)\)/g, '$1'));
  }
  return rules.join('\n');
}

function renderBlock(block) {
  const def = BLOCKS[block.type];
  if (!def) return `<!-- unknown block: ${esc(block.type)} -->`;
  try {
    return def.html(block.props);
  } catch (e) {
    return `<!-- render error in ${esc(block.type)}: ${esc(e.message)} -->`;
  }
}

export function renderPage(site, page) {
  const body = page.blocks.map(renderBlock).join('\n');
  return `<!DOCTYPE html>
<html lang="${esc(site.lang)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(site.name)}</title>
<meta name="description" content="${esc(site.meta.description || '')}" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Fraunces:wght@600;700&display=swap" rel="stylesheet" />
<style>
${baseCss(site.theme)}
${blockCss()}
</style>
</head>
<body>
${body}
</body>
</html>`;
}

export function renderSite(site) {
  // v1 单页；多页时由 server 提供 /preview/<path>
  return renderPage(site, site.pages[0]);
}
