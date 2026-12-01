#!/usr/bin/env node
/**
 * server.mjs — Web IM 服务
 *
 * 职责边界：只做「对话 → 站点 JSON → 预览 / 导出」。
 * 不做 Primo 的发布——发布交给 primo-cli，避免重复实现它的静态生成管线。
 *
 * 零依赖，Node >= 20。
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

import { emptySite, outline } from './lib/site.mjs';
import { renderSite, renderPage } from './lib/render.mjs';
import { buildWorkspace } from './lib/workspace.mjs';
import { zip } from './lib/zip.mjs';
import { runAgent, hasLLM, LLM } from './lib/llm.mjs';
import { runDemo } from './lib/demo.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const SITE_FILE = path.join(DATA_DIR, 'site.json');

const PORT = Number(process.env.WEBIM_PORT || 8790);
const HOST = process.env.WEBIM_HOST || '127.0.0.1';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ---------------- 站点状态 ---------------- */

function loadSite() {
  try {
    const raw = fs.readFileSync(SITE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed?.pages?.length) return parsed;
  } catch {
    /* 首次运行 */
  }
  return emptySite();
}

let site = loadSite();
let saveTimer = null;

function saveSite() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(SITE_FILE, JSON.stringify(site, null, 2), 'utf8');
    } catch (e) {
      console.error('[webim] 保存失败', e.message);
    }
  }, 200);
}

/* ---------------- HTTP 工具 ---------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function sendJson(res, code, data) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(code, { 'Content-Type': MIME['.json'], 'Content-Length': body.length });
  res.end(body);
}

function sendText(res, code, text, type = 'text/plain; charset=utf-8') {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': body.length });
  res.end(body);
}

function serveStatic(res, baseDir, relPath) {
  const safe = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(baseDir, safe);
  if (!full.startsWith(baseDir)) return sendText(res, 403, 'Forbidden');
  fs.readFile(full, (err, data) => {
    if (err) return sendText(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}

async function readBody(req, limit = 12 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('payload too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** 极简 multipart/form-data 解析，只取第一个文件字段 */
function parseMultipart(buf, boundary) {
  const sep = Buffer.from(`--${boundary}`);
  const parts = [];
  let start = buf.indexOf(sep);
  while (start !== -1) {
    const next = buf.indexOf(sep, start + sep.length);
    if (next === -1) break;
    parts.push(buf.subarray(start + sep.length, next));
    start = next;
  }

  for (const part of parts) {
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd === -1) continue;
    const headers = part.subarray(0, headerEnd).toString('utf8');
    if (!/filename="/i.test(headers)) continue;
    const filename = headers.match(/filename="([^"]+)"/i)?.[1] || 'upload.bin';
    const mime = headers.match(/Content-Type:\s*([^\r\n]+)/i)?.[1]?.trim() || 'application/octet-stream';
    // 去掉结尾的 \r\n
    let body = part.subarray(headerEnd + 4);
    if (body.length >= 2 && body[body.length - 2] === 13 && body[body.length - 1] === 10) {
      body = body.subarray(0, body.length - 2);
    }
    return { filename, mime, data: body };
  }
  return null;
}

/* ---------------- 路由 ---------------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  // CORS：允许被 Primo 后台（另一个端口/域名）以内嵌方式调用
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  try {
    /* ---- 静态 ---- */
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return serveStatic(res, PUBLIC_DIR, 'index.html');
    }
    if (req.method === 'GET' && url.pathname.startsWith('/uploads/')) {
      return serveStatic(res, UPLOAD_DIR, url.pathname.replace('/uploads/', ''));
    }
    if (req.method === 'GET' && (url.pathname === '/widget.js' || url.pathname === '/app.js' || url.pathname === '/styles.css')) {
      return serveStatic(res, PUBLIC_DIR, url.pathname.slice(1));
    }

    /* ---- 健康检查（业务探针用，不受代理影响时最可靠） ---- */
    if (url.pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        mode: hasLLM() ? 'llm' : 'demo',
        model: hasLLM() ? LLM.model : null,
        baseUrl: hasLLM() ? LLM.baseUrl : null,
        blocks: site.pages[0]?.blocks.length ?? 0,
        site: site.name,
        uptime: Math.round(process.uptime()),
      });
    }

    /* ---- 当前站点 ---- */
    if (url.pathname === '/api/site') {
      return sendJson(res, 200, { site, outline: outline(site) });
    }

    if (url.pathname === '/api/reset' && req.method === 'POST') {
      site = emptySite();
      saveSite();
      return sendJson(res, 200, { ok: true, site });
    }

    /* ---- 预览 ---- */
    if (url.pathname === '/preview') {
      const p = url.searchParams.get('path') || '/';
      const page = site.pages.find((x) => x.path === p) || site.pages[0];
      return sendText(res, 200, renderPage(site, page), 'text/html; charset=utf-8');
    }

    /* ---- 单文件 HTML 导出 ---- */
    if (url.pathname === '/api/export.html') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(site.name)}.html"`,
      });
      return res.end(renderSite(site));
    }

    /* ---- Primo 工作区导出 ---- */
    if (url.pathname === '/api/export.zip') {
      const files = buildWorkspace(site);
      const buf = zip(files);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="primo-workspace.zip"`,
        'Content-Length': buf.length,
      });
      return res.end(buf);
    }

    if (url.pathname === '/api/workspace') {
      return sendJson(res, 200, { files: buildWorkspace(site) });
    }

    /* ---- 上传素材 ---- */
    if (url.pathname === '/api/upload' && req.method === 'POST') {
      const boundary = (req.headers['content-type'] || '').match(/boundary=(.+)$/)?.[1];
      if (!boundary) return sendJson(res, 400, { error: 'missing boundary' });
      const buf = await readBody(req);
      const file = parseMultipart(buf, boundary);
      if (!file) return sendJson(res, 400, { error: 'no file' });
      const ext = (path.extname(file.filename) || '.bin').toLowerCase().replace(/[^.a-z0-9]/g, '');
      const name = `${randomUUID().slice(0, 8)}${ext}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, name), file.data);
      return sendJson(res, 200, { url: `/uploads/${name}`, name: file.filename, size: file.data.length, mime: file.mime });
    }

    /* ---- 对话（SSE） ---- */
    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const body = await readBody(req, 1024 * 1024);
      let payload = {};
      try {
        payload = JSON.parse(body.toString('utf8') || '{}');
      } catch {
        return sendJson(res, 400, { error: 'invalid json' });
      }
      const text = String(payload.message || '').slice(0, 2000).trim();
      if (!text) return sendJson(res, 400, { error: 'empty message' });

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      const send = (type, data) => {
        res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const onEvent = (type, data) => {
        if (type === 'site') {
          saveSite();
          send('site', { outline: outline(site), blocks: site.pages[0].blocks.length });
        } else {
          send(type, data);
        }
      };

      try {
        send('start', { mode: hasLLM() ? 'llm' : 'demo', model: hasLLM() ? LLM.model : 'local' });
        if (hasLLM()) {
          await runAgent({ site, history: payload.history || [], userText: text, onEvent });
        } else {
          runDemo({ site, userText: text, onEvent });
        }
        saveSite();
        send('site', { outline: outline(site), blocks: site.pages[0].blocks.length, full: site });
        send('done', { ok: true });
      } catch (e) {
        send('error', { message: e.message || String(e) });
        send('done', { ok: false });
      }
      return res.end();
    }

    return sendText(res, 404, 'Not found');
  } catch (e) {
    console.error('[webim]', e);
    if (!res.headersSent) return sendJson(res, 500, { error: e.message || String(e) });
    return res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[webim] listening on http://${HOST}:${PORT}`);
  console.log(`[webim] mode: ${hasLLM() ? `llm (${LLM.model} @ ${LLM.baseUrl})` : 'demo (no API key)'}`);
});
