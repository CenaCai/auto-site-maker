/**
 * workspace.mjs — 站点 JSON → Primo 工作区文件
 *
 * 产出的目录结构严格对齐 Primo CLI 的 workspace 格式：
 *   site.yaml
 *   blocks/<name>/{config.yaml, fields.yaml, component.svelte}
 *   page-types/default/config.yaml
 *   pages/index.yaml
 *
 * 这样 `primo push <server>` 可以直接消费，不需要任何转换脚本。
 * 格式来源：primocms/primo tests/e2e/fixtures/fixture-site
 */

import { BLOCKS } from './blocks.mjs';
import { newId } from './site.mjs';

/* ---------- 极简 YAML 输出（只覆盖 Primo 用到的子集） ---------- */

const NEEDS_QUOTE = /[:#\-?*&!|>'"%@`{}[\],\n\t]|^\s|\s$|^$/;

function scalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}/.test(s) || /^\d+$/.test(s) || /^true$|^false$|^null$|^~$/i.test(s)) {
    return `'${s.replace(/'/g, "''")}'`;
  }
  if (NEEDS_QUOTE.test(s)) return `'${s.replace(/'/g, "''")}'`;
  return s;
}

/**
 * 递归输出 YAML。indent 表示「当前内容」的缩进层级。
 * 数组对象项：首个键跟 `- ` 同行，其余键对齐到 `- ` 之后两格。
 */
function emit(value, indent) {
  const pad = ' '.repeat(indent);

  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]`;
    return value
      .map((item) => {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const block = emit(item, indent + 2).split('\n');
          const first = block[0].slice(indent + 2);
          return [`${pad}- ${first}`, ...block.slice(1)].join('\n');
        }
        return `${pad}- ${scalar(item)}`;
      })
      .join('\n');
  }

  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return `${pad}{}`;
    return entries
      .map(([k, v]) => {
        if (Array.isArray(v)) {
          return v.length === 0 ? `${pad}${k}: []` : `${pad}${k}:\n${emit(v, indent + 2)}`;
        }
        if (v && typeof v === 'object') {
          return `${pad}${k}:\n${emit(v, indent + 2)}`;
        }
        return `${pad}${k}: ${scalar(v)}`;
      })
      .join('\n');
  }

  return `${pad}${scalar(value)}`;
}

export function yamlDump(value) {
  return emit(value, 0);
}

/* ---------- Primo 字段类型映射 ---------- */

const PRIMO_TYPE = {
  text: 'text',
  'rich-text': 'rich-text',
  image: 'image',
  repeater: 'repeater',
};

function fieldToPrimo(f) {
  const out = { _id: newId(), label: f.label, name: f.name, type: PRIMO_TYPE[f.type] || 'text' };
  if (f.type === 'repeater') {
    out.subfields = f.subfields.map((s) => ({ _id: newId(), label: s.label, name: s.name, type: PRIMO_TYPE[s.type] || 'text' }));
  }
  return out;
}

/** 块的默认值：Primo 用它做插入预览，缺文件会直接校验失败 */
function defaultsFor(fields) {
  const out = {};
  for (const f of fields) {
    if (f.type === 'repeater') out[f.name] = [];
    else if (f.type === 'image') out[f.name] = { url: '', alt: '' };
    else out[f.name] = '';
  }
  return out;
}

/** 块文件夹名：Primo 用它做稳定引用键，导出后不能改 */
const FOLDER = {
  navbar: 'navbar',
  hero: 'hero',
  features: 'features',
  gallery: 'gallery',
  text: 'text-section',
  cta: 'cta',
  contact: 'contact',
  footer: 'footer',
};

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** CSS 值白名单，避免 LLM 传入的值注入到 head 片段 */
const cssValue = (v, fallback) => (/^[a-zA-Z0-9#(),.%\s\-_]+$/.test(String(v ?? '')) ? String(v) : fallback);

/**
 * site/head.svelte —— 定义主题变量与基础排版。
 * 块组件里用的是 var(--primary) 这类变量，不在这里定义，线上就是无色。
 * 同时补 <title>，否则 Primo 构建会警告 no <title>。
 */
function headSvelte(site) {
  const t = site.theme;
  const vars = {
    '--primary': cssValue(t.primary, '#2f6f4e'),
    '--accent': cssValue(t.accent, '#c9a227'),
    '--bg': cssValue(t.bg, '#ffffff'),
    '--surface': cssValue(t.surface, '#f6f7f5'),
    '--text': cssValue(t.text, '#141a16'),
    '--muted': cssValue(t.muted, '#5b665f'),
    '--border': cssValue(t.border, '#e3e6e2'),
    '--radius': cssValue(t.radius, '10px'),
    '--radius-lg': cssValue(t.radiusLg, '18px'),
    '--font-sans': `'${cssValue(t.fontSans, 'Inter')}', system-ui, -apple-system, 'Segoe UI', sans-serif`,
    '--font-display': `'${cssValue(t.fontDisplay, 'Fraunces')}', Georgia, serif`,
  };
  const root = Object.entries(vars)
    .map(([k, v]) => `\t${k}: ${v};`)
    .join('\n');

  return `<title>${escapeHtml(site.name)}</title>
<meta name="description" content="${escapeHtml(site.meta.description || '')}" />
<style>
:root {
${root}
}
body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--font-sans); }
.btn { display: inline-block; padding: .8rem 1.5rem; border-radius: var(--radius); text-decoration: none;
	font-weight: 600; font-size: .95rem; transition: transform .15s ease; }
.btn:hover { transform: translateY(-1px); }
.btn-primary { background: var(--primary); color: #fff; }
.btn-ghost { border: 1px solid var(--border); color: var(--text); }
.btn-ghost:hover { border-color: var(--primary); }
</style>
`;
}

export function buildWorkspace(site) {
  const files = [];
  const usedTypes = new Set(site.pages.flatMap((p) => p.blocks.map((b) => b.type)));

  files.push({ path: 'site.yaml', content: yamlDump({ name: site.name, site_id: newId() }) + '\n' });

  // 站点级字段：本版本不使用共享字段，留空数组即可（缺文件会产生校验警告）
  files.push({ path: 'site/fields.yaml', content: '[]\n' });
  files.push({ path: 'site/content.yaml', content: '{}\n' });
  files.push({ path: 'site/head.svelte', content: headSvelte(site) });

  // 页面类型：允许页面上出现过的所有块 + 必需的 layout.yaml
  files.push({
    path: 'page-types/default/config.yaml',
    content:
      yamlDump({
        _id: newId(),
        name: 'Default',
        icon: 'mdi:file-document-outline',
        allowed_blocks: [...usedTypes].map((t) => FOLDER[t]),
      }) + '\n',
  });

  // 单页站不需要共享头尾，用注释桩即可（Primo 校验器接受）
  files.push({
    path: 'page-types/default/layout.yaml',
    content: `# 该页面类型的共享区块。当前站点的导航/页脚作为页面 section 存在，
# 因此此处留空。若要多页共享头尾，在下面启用 header/footer：
#
# header:
#   - block: navbar
# body:
#   - block: hero
# footer:
#   - block: footer
`,
  });

  // 块：定义 + 字段 + 默认值 + 组件（缺 content.yaml 会校验失败）
  for (const type of usedTypes) {
    const def = BLOCKS[type];
    const dir = `blocks/${FOLDER[type]}`;
    files.push({ path: `${dir}/config.yaml`, content: yamlDump({ _id: newId(), name: def.name }) + '\n' });
    files.push({ path: `${dir}/fields.yaml`, content: yamlDump(def.fields.map(fieldToPrimo)) + '\n' });
    files.push({ path: `${dir}/content.yaml`, content: yamlDump(defaultsFor(def.fields)) + '\n' });
    files.push({ path: `${dir}/component.svelte`, content: def.svelte + '\n' });
  }

  // 页面：block 引用文件夹名，content 里是字段值
  for (const page of site.pages) {
    const slug = page.path === '/' ? 'index' : page.path.replace(/^\//, '').replace(/\//g, '-');
    files.push({
      path: `pages/${slug}.yaml`,
      content:
        yamlDump({
          _id: newId(),
          name: page.name,
          page_type: 'default',
          sections: page.blocks.map((b) => ({
            _id: newId(),
            block: FOLDER[b.type],
            content: b.props,
          })),
        }) + '\n',
    });
  }

  return files;
}
