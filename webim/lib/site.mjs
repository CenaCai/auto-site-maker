/**
 * site.mjs — 站点数据模型与变更操作
 *
 * 这是 AI、预览、导出三者的共同契约。
 * 所有写入都要经过 coerceBlock()：未知字段丢弃、类型归一，避免 LLM 幻觉污染产物。
 */

import { BLOCKS } from './blocks.mjs';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** PocketBase 风格 15 位 ID，与 Primo 导出一致 */
export function newId(len = 15) {
  let out = '';
  for (let i = 0; i < len; i += 1) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return out;
}

export const DEFAULT_THEME = {
  primary: '#2f6f4e',
  accent: '#c9a227',
  bg: '#ffffff',
  surface: '#f6f7f5',
  text: '#141a16',
  muted: '#5b665f',
  border: '#e3e6e2',
  radius: '10px',
  radiusLg: '18px',
  fontSans: 'Inter',
  fontDisplay: 'Fraunces',
};

export const THEME_PRESETS = {
  warm: { primary: '#b4553a', accent: '#e0a458', bg: '#fffaf5', surface: '#fdf1e7', text: '#2a1d17', muted: '#7a6558', border: '#f0dfd0' },
  forest: { primary: '#2f6f4e', accent: '#c9a227', bg: '#ffffff', surface: '#f6f7f5', text: '#141a16', muted: '#5b665f', border: '#e3e6e2' },
  midnight: { primary: '#6ea8fe', accent: '#f5c26b', bg: '#0d1117', surface: '#161b22', text: '#f0f6fc', muted: '#9aa6b2', border: '#252c36' },
  sand: { primary: '#8a6d3b', accent: '#c98b4b', bg: '#fbf8f3', surface: '#f4eee4', text: '#241f18', muted: '#6f6455', border: '#e8dfd1' },
  ocean: { primary: '#0f6f8c', accent: '#39b7a5', bg: '#f7fbfc', surface: '#eef6f8', text: '#0d2229', muted: '#527079', border: '#d9e8ec' },
};

export function emptySite(name = 'Untitled Site') {
  return {
    name,
    lang: 'zh-CN',
    theme: { ...DEFAULT_THEME },
    pages: [{ id: newId(), name: 'Home', path: '/', blocks: [] }],
    meta: { description: '', ogImage: '' },
  };
}

/** 按 blocks.mjs 的字段声明裁剪 props —— 未知键直接丢弃 */
export function coerceBlock(type, props = {}) {
  const def = BLOCKS[type];
  if (!def) return null;
  const out = {};
  for (const f of def.fields) {
    const v = props[f.name];
    if (f.type === 'repeater') {
      out[f.name] = Array.isArray(v)
        ? v.slice(0, 12).map((row) => {
            const r = {};
            for (const sf of f.subfields) r[sf.name] = String(row?.[sf.name] ?? '');
            return r;
          })
        : [];
    } else if (f.type === 'image') {
      // 始终输出对象：Primo 的 image 字段期望 {url, alt}，null 会在导入时被判为缺字段
      out[f.name] =
        v && (typeof v === 'string' || v.url)
          ? { url: String(v.url ?? v), alt: String(v.alt ?? '') }
          : { url: '', alt: '' };
    } else if (f.type === 'rich-text') {
      out[f.name] = String(v ?? '');
    } else {
      out[f.name] = String(v ?? '');
    }
  }
  return out;
}

function pageOf(site, path) {
  return site.pages.find((p) => p.path === path) || site.pages[0];
}

export function addBlock(site, { type, props, path = '/', position }) {
  const block = coerceBlock(type, props);
  if (!block) throw new Error(`未知块类型: ${type}`);
  const page = pageOf(site, path);
  const item = { id: newId(), type, props: block };
  const at = Number.isInteger(position) ? Math.max(0, Math.min(position, page.blocks.length)) : page.blocks.length;
  page.blocks.splice(at, 0, item);
  return item;
}

export function updateBlock(site, { index, props, block_id, path = '/' }) {
  const page = pageOf(site, path);
  const i = block_id ? page.blocks.findIndex((b) => b.id === block_id) : Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= page.blocks.length) throw new Error(`块索引无效: ${index}`);
  const cur = page.blocks[i];
  page.blocks[i] = { ...cur, props: coerceBlock(cur.type, { ...cur.props, ...props }) };
  return page.blocks[i];
}

export function removeBlock(site, { index, block_id, path = '/' }) {
  const page = pageOf(site, path);
  const i = block_id ? page.blocks.findIndex((b) => b.id === block_id) : Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= page.blocks.length) throw new Error(`块索引无效: ${index}`);
  return page.blocks.splice(i, 1)[0];
}

export function moveBlock(site, { from, to, path = '/' }) {
  const page = pageOf(site, path);
  const [item] = page.blocks.splice(from, 1);
  if (!item) throw new Error(`块索引无效: ${from}`);
  page.blocks.splice(Math.max(0, Math.min(to, page.blocks.length)), 0, item);
  return item;
}

export function setTheme(site, patch = {}) {
  const preset = THEME_PRESETS[patch.preset];
  const next = { ...site.theme, ...(preset || {}) };
  for (const k of Object.keys(DEFAULT_THEME)) {
    if (typeof patch[k] === 'string' && patch[k].trim()) next[k] = patch[k].trim();
  }
  site.theme = next;
  return site.theme;
}

export function setSite(site, patch = {}) {
  if (patch.name) site.name = String(patch.name).slice(0, 80);
  if (patch.lang) site.lang = String(patch.lang).slice(0, 10);
  if (patch.description) site.meta.description = String(patch.description).slice(0, 300);
  return site;
}

/** 给 LLM 看的结构快照，避免它看全量 JSON 浪费 token */
export function outline(site) {
  return {
    name: site.name,
    theme: { primary: site.theme.primary, bg: site.theme.bg, fontDisplay: site.theme.fontDisplay },
    pages: site.pages.map((p) => ({
      path: p.path,
      blocks: p.blocks.map((b, i) => ({
        index: i,
        id: b.id,
        type: b.type,
        preview: JSON.stringify(b.props).slice(0, 120),
      })),
    })),
  };
}
