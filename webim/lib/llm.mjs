/**
 * llm.mjs — OpenAI 兼容的对话 + 工具调用循环
 *
 * 默认 DeepSeek（https://api.deepseek.com/v1），任何 OpenAI 兼容端点都能换。
 * 不用 streaming：工具调用的增量 JSON 拼装易错，改为「每步一个事件」，
 * 前端照样能看到站点被一块块搭起来。
 */

import { BLOCKS, BLOCK_KEYS, blockCatalog } from './blocks.mjs';
import { addBlock, updateBlock, removeBlock, moveBlock, setTheme, setSite, outline } from './site.mjs';

export const LLM = {
  baseUrl: (process.env.WEBIM_LLM_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/$/, ''),
  apiKey: process.env.WEBIM_LLM_API_KEY || process.env.DEEPSEEK_API_KEY || '',
  model: process.env.WEBIM_LLM_MODEL || 'deepseek-chat',
};

export const hasLLM = () => Boolean(LLM.apiKey);

export function systemPrompt() {
  return `你是一名独立站搭建助手，在网页对话里替运营人员建站。你不写代码，只通过工具调用修改站点结构。

## 可用的块
${blockCatalog()}

## 工具使用规则
1. 一次对话只建一个页面。顺序：set_site → set_theme → add_block(navbar) → add_block(hero) → 3-5 个内容块 → add_block(contact) → add_block(footer)。
2. 文案必须具体、可直接上线。禁止 lorem ipsum、禁止"示例文本"、禁止占位符。
3. 用户没说语言就跟随用户提问的语言；说英文就用英文写文案。
4. 图片只能填已知 URL。没有素材时不要编造图片地址，把 image 字段留空或省略，让用户后续上传。
5. 用户提供素材（图片 URL / 描述）时，把它放进合适的块（hero.image / gallery.images）。
6. 每次只改必要的块。用户说"标题改成 X"，就只调用 update_block，不要重建整站。
7. 全部完成后调用 finish，用一两句话说明做了什么、还缺什么。
8. 不要向用户复述 JSON，也不要在正文里贴代码。

当前站点结构见每条用户消息末尾的 <site_outline>。`;
}

export const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'set_site',
      description: '设置站点名称、描述、语言',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '站点名称（品牌名）' },
          description: { type: 'string', description: 'SEO 描述，一句话' },
          lang: { type: 'string', description: '如 zh-CN / en' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_theme',
      description: '设置配色与字体。优先用预设，再用单值覆盖',
      parameters: {
        type: 'object',
        properties: {
          preset: { type: 'string', enum: ['warm', 'forest', 'midnight', 'sand', 'ocean'] },
          primary: { type: 'string', description: '主色 hex' },
          bg: { type: 'string', description: '背景 hex' },
          text: { type: 'string' },
          muted: { type: 'string' },
          surface: { type: 'string' },
          border: { type: 'string' },
          fontDisplay: { type: 'string', description: '标题字体名' },
          fontSans: { type: 'string', description: '正文字体名' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_block',
      description: '在页面末尾（或指定位置）添加一个块',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: BLOCK_KEYS },
          props: { type: 'object', description: '该块的字段值，见可用块说明' },
          position: { type: 'integer', description: '插入位置，省略则追加到末尾' },
        },
        required: ['type', 'props'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_block',
      description: '修改已有块的字段（只传要改的字段）',
      parameters: {
        type: 'object',
        properties: {
          index: { type: 'integer', description: '块序号，从 0 开始' },
          props: { type: 'object', description: '要覆盖的字段' },
        },
        required: ['index', 'props'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_block',
      description: '删除指定块',
      parameters: {
        type: 'object',
        properties: { index: { type: 'integer' } },
        required: ['index'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'move_block',
      description: '调整块顺序',
      parameters: {
        type: 'object',
        properties: { from: { type: 'integer' }, to: { type: 'integer' } },
        required: ['from', 'to'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description: '本次建站结束，给出简短总结',
      parameters: {
        type: 'object',
        properties: { summary: { type: 'string' } },
        required: ['summary'],
      },
    },
  },
];

/** 执行一个工具调用，返回 { result, summary } */
export function execTool(site, name, args) {
  switch (name) {
    case 'set_site': {
      setSite(site, args);
      return { summary: `站点：${site.name}`, result: { ok: true, name: site.name } };
    }
    case 'set_theme': {
      setTheme(site, args);
      return { summary: `主题：${args.preset || '自定义'}`, result: { ok: true } };
    }
    case 'add_block': {
      const item = addBlock(site, args);
      return {
        summary: `添加 ${BLOCKS[item.type]?.name || item.type}`,
        result: { ok: true, index: site.pages[0].blocks.indexOf(item), id: item.id },
      };
    }
    case 'update_block': {
      const item = updateBlock(site, args);
      return { summary: `更新 ${BLOCKS[item.type]?.name || item.type}`, result: { ok: true } };
    }
    case 'remove_block': {
      const item = removeBlock(site, args);
      return { summary: `删除 ${BLOCKS[item.type]?.name || item.type}`, result: { ok: true } };
    }
    case 'move_block': {
      moveBlock(site, args);
      return { summary: '调整顺序', result: { ok: true } };
    }
    case 'finish':
      return { summary: '完成', result: { ok: true }, done: true };
    default:
      return { summary: `未知工具 ${name}`, result: { error: 'unknown_tool' } };
  }
}

async function callLLM(messages, tools) {
  const body = {
    model: LLM.model,
    messages,
    tools,
    tool_choice: 'auto',
    temperature: 0.7,
  };
  const res = await fetch(`${LLM.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${LLM.apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`LLM ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message;
}

/**
 * 跑一轮 agent：最多 maxTurns 次模型调用，每次执行其工具调用。
 * onEvent(type, payload) 用于 SSE 推送。
 */
export async function runAgent({ site, history, userText, onEvent, maxTurns = 12 }) {
  const messages = [
    { role: 'system', content: systemPrompt() },
    ...history.slice(-8),
    {
      role: 'user',
      content: `${userText}\n\n<site_outline>${JSON.stringify(outline(site))}</site_outline>`,
    },
  ];

  let turns = 0;
  let finalText = '';
  while (turns < maxTurns) {
    turns += 1;
    const msg = await callLLM(messages, TOOLS);
    if (!msg) throw new Error('LLM 返回空消息');

    messages.push(msg);

    if (msg.content && msg.content.trim()) {
      finalText += msg.content.trim();
      onEvent('text', { text: msg.content.trim(), turn: turns });
    }

    const calls = msg.tool_calls || [];
    if (calls.length === 0) break;

    let finished = false;
    for (const call of calls) {
      let args = {};
      try {
        args = JSON.parse(call.function.arguments || '{}');
      } catch {
        args = {};
      }
      const { summary, result, done } = execTool(site, call.function.name, args);
      onEvent('tool', { name: call.function.name, args, summary, result });
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      if (done) {
        finished = true;
        finalText += (finalText ? '\n\n' : '') + (args.summary || '');
      }
    }
    onEvent('site', site);
    if (finished) break;
  }

  return { text: finalText, site, turns };
}
