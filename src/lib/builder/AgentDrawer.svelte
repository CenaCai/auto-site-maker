<script>
	/**
	 * AgentDrawer — 编辑器内的 AI 抽屉
	 *
	 * 它不自己存内容：所有写入都通过 /api/primo/agent/chat，
	 * 后端直接改 Primo 的 page_sections / page_section_entries，
	 * 因此改完就是"用户手动改过"的同一份数据。
	 */
	import { self as pb } from '$lib/pocketbase/instances'

	let { site, page = null } = $props()

	const STORAGE_KEY = 'primo-agent-chat'

	let open = $state(false)
	let busy = $state(false)
	let draft = $state('')
	let messages = $state(/** @type {{role:string, text:string, steps?:string[]}[]} */ ([]))
	let error = $state('')
	let created = $state(/** @type {{page_id:string, slug:string}|null} */ (null))
	let box = $state(null)

	const is_local_dev =
		typeof location !== 'undefined' &&
		(location.hostname === 'localhost' ||
			location.hostname === '127.0.0.1' ||
			location.hostname.endsWith('.localhost'))

	// 本地开发没有 realtime 订阅，改完只能靠刷新把新数据读进来。
	// 把对话存进 sessionStorage，刷新后恢复，避免用户丢掉上下文。
	function persist() {
		try {
			sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ open, messages }))
		} catch {
			/* 隐私模式下不可用，忽略 */
		}
	}

	function restore() {
		try {
			const raw = sessionStorage.getItem(STORAGE_KEY)
			if (!raw) return
			const parsed = JSON.parse(raw)
			if (Array.isArray(parsed?.messages)) messages = parsed.messages
			if (parsed?.open) open = true
		} catch {
			/* 忽略损坏数据 */
		}
	}

	$effect(() => {
		restore()
	})

	$effect(() => {
		messages
		open
		persist()
		if (box) box.scrollTop = box.scrollHeight
	})

	async function send() {
		const text = draft.trim()
		if (!text || busy || !site) return
		draft = ''
		error = ''
		created = null
		busy = true

		messages = [...messages, { role: 'user', text }]
		const assistant_index = messages.length
		messages = [...messages, { role: 'assistant', text: '', steps: [] }]

		const patch = (fn) => {
			const next = messages.slice()
			next[assistant_index] = { ...next[assistant_index] }
			fn(next[assistant_index])
			messages = next
		}

		try {
			const res = await fetch('/api/primo/agent/chat', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: pb.authStore.token
				},
				body: JSON.stringify({
					site: site.id,
					page: page?.id || '',
					message: text,
					history: messages
						.filter((m) => m.text)
						.slice(-8)
						.map((m) => ({ role: m.role, content: m.text }))
				})
			})

			if (!res.ok || !res.body) {
				const detail = await res.json().catch(() => ({}))
				throw new Error(detail.error || `请求失败 (${res.status})`)
			}

			const reader = res.body.getReader()
			const decoder = new TextDecoder()
			let buffer = ''
			let touched = false

			while (true) {
				const { value, done } = await reader.read()
				if (done) break
				buffer += decoder.decode(value, { stream: true })
				const frames = buffer.split('\n\n')
				buffer = frames.pop() || ''

				for (const frame of frames) {
					const event_line = frame.split('\n').find((l) => l.startsWith('event:'))
					const data_line = frame.split('\n').find((l) => l.startsWith('data:'))
					if (!event_line || !data_line) continue

					const event = event_line.slice(6).trim()
					let data = {}
					try {
						data = JSON.parse(data_line.slice(5).trim())
					} catch {
						continue
					}

					if (event === 'text') patch((m) => (m.text = m.text ? m.text + '\n' + data.text : data.text))
					if (event === 'tool') patch((m) => (m.steps = [...(m.steps || []), data.summary || data.error || data.name]))
					if (event === 'page_created') created = data
					if (event === 'structure') touched = true
					if (event === 'error') error = data.message
				}
			}

			// 生产环境由 PocketBase realtime 推送变更；本地开发只能用刷新兜底。
			if (touched && is_local_dev) {
				setTimeout(() => location.reload(), 600)
			}
		} catch (e) {
			error = e.message || String(e)
		} finally {
			busy = false
		}
	}

	function on_keydown(event) {
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault()
			send()
		}
	}
</script>

<button class="wd-fab" class:wd-fab-open={open} onclick={() => (open = !open)} title="AI 助手">
	{open ? '×' : '✦'}
</button>

{#if open}
	<aside class="wd-drawer">
		<header class="wd-head">
			<span class="wd-title">AI 助手</span>
			<span class="wd-sub">{site?.name || ''}</span>
		</header>

		<div class="wd-body" bind:this={box}>
			{#if messages.length === 0}
				<p class="wd-empty">
					直接说你想改什么，例如「首屏标题更克制一点」「把服务列表加到三列」。<br />
					改动会写进当前站点的字段，与手动编辑是同一份数据。
				</p>
			{/if}

			{#each messages as message}
				<div class="wd-msg {message.role}">
					<div class="wd-bubble">{message.text}{#if message.role === 'assistant' && !message.text && busy}<span class="wd-dots"><i></i><i></i><i></i></span>{/if}</div>
					{#if message.steps?.length}
						<ul class="wd-steps">
							{#each message.steps as step}<li>{step}</li>{/each}
						</ul>
					{/if}
				</div>
			{/each}

			{#if created}
				<a class="wd-created" href="/admin/sites/{site.id}/{created.slug}">打开新页面 →</a>
			{/if}

			{#if error}<p class="wd-error">{error}</p>{/if}
		</div>

		<div class="wd-compose">
			<textarea
				bind:value={draft}
				onkeydown={on_keydown}
				rows="2"
				placeholder="描述要改的内容…"
				disabled={busy}
			></textarea>
			<button onclick={send} disabled={busy || !draft.trim()}>{busy ? '处理中' : '发送'}</button>
		</div>
	</aside>
{/if}

<style>
	.wd-fab {
		position: fixed;
		right: 18px;
		bottom: 18px;
		z-index: 60;
		width: 44px;
		height: 44px;
		border-radius: 22px;
		border: 1px solid rgba(255, 255, 255, 0.14);
		background: #1f6f4a;
		color: #fff;
		font-size: 18px;
		line-height: 1;
		cursor: pointer;
		box-shadow: 0 10px 26px -10px rgba(0, 0, 0, 0.6);
	}
	.wd-fab:hover {
		background: #1a5c3d;
	}
	.wd-drawer {
		position: fixed;
		right: 18px;
		bottom: 74px;
		z-index: 60;
		width: 372px;
		max-height: min(620px, calc(100vh - 110px));
		display: flex;
		flex-direction: column;
		background: #ffffff;
		color: #16181a;
		border: 1px solid #e6e7e4;
		border-radius: 14px;
		overflow: hidden;
		box-shadow: 0 24px 60px -14px rgba(0, 0, 0, 0.5);
		font: 13px/1.55 -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif;
	}
	.wd-head {
		display: flex;
		align-items: baseline;
		gap: 8px;
		padding: 11px 14px;
		border-bottom: 1px solid #e6e7e4;
	}
	.wd-title {
		font-weight: 650;
	}
	.wd-sub {
		color: #6b7280;
		font-size: 12px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.wd-body {
		flex: 1;
		overflow-y: auto;
		padding: 12px 14px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		background: #fbfbfa;
	}
	.wd-empty {
		color: #6b7280;
		margin: 0;
		font-size: 12.5px;
		line-height: 1.7;
	}
	.wd-msg {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.wd-msg.user {
		align-items: flex-end;
	}
	.wd-bubble {
		padding: 7px 11px;
		border-radius: 11px;
		max-width: 92%;
		white-space: pre-wrap;
		word-break: break-word;
	}
	.wd-msg.user .wd-bubble {
		background: #1f6f4a;
		color: #fff;
	}
	.wd-msg.assistant .wd-bubble {
		background: #fff;
		border: 1px solid #e6e7e4;
	}
	.wd-steps {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.wd-steps li {
		font-size: 11px;
		color: #1f6f4a;
		background: #eaf3ee;
		border-radius: 5px;
		padding: 1px 6px;
	}
	.wd-dots {
		display: inline-flex;
		gap: 3px;
	}
	.wd-dots i {
		width: 4px;
		height: 4px;
		border-radius: 50%;
		background: #a8b0a9;
		animation: wd-b 1.2s infinite;
	}
	.wd-dots i:nth-child(2) {
		animation-delay: 0.15s;
	}
	.wd-dots i:nth-child(3) {
		animation-delay: 0.3s;
	}
	@keyframes wd-b {
		0%,
		60%,
		100% {
			opacity: 0.25;
		}
		30% {
			opacity: 1;
		}
	}
	.wd-error {
		color: #b91c1c;
		background: #fef2f2;
		border: 1px solid #fecaca;
		border-radius: 8px;
		padding: 6px 9px;
		font-size: 12px;
		margin: 0;
	}
	.wd-created {
		display: block;
		text-align: center;
		padding: 7px 10px;
		border-radius: 8px;
		background: #eaf3ee;
		color: #1f6f4a;
		font-weight: 600;
		font-size: 12.5px;
		text-decoration: none;
	}
	.wd-created:hover {
		background: #dcebe2;
	}
	.wd-compose {
		border-top: 1px solid #e6e7e4;
		padding: 9px;
		display: flex;
		gap: 7px;
		align-items: flex-end;
		background: #fff;
	}
	.wd-compose textarea {
		flex: 1;
		resize: none;
		border: 1px solid #e6e7e4;
		border-radius: 9px;
		padding: 7px 9px;
		font: inherit;
		outline: none;
	}
	.wd-compose textarea:focus {
		border-color: #1f6f4a;
	}
	.wd-compose button {
		border: none;
		background: #1f6f4a;
		color: #fff;
		border-radius: 9px;
		padding: 8px 13px;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.wd-compose button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
</style>
