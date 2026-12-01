/**
 * blocks.mjs — 单一事实源
 *
 * 每个块定义同时驱动三件事：
 *   1. 给 LLM 的字段目录（system prompt / tool schema）
 *   2. 浏览器预览用的 HTML 渲染
 *   3. 导出 Primo 工作区时的 config.yaml / fields.yaml / component.svelte
 *
 * 新增一个块 = 往 BLOCKS 里加一条，三处自动生效。
 */

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Primo 的 image 字段是 { url, alt } */
const img = (v) => (v && v.url ? `<img src="${esc(v.url)}" alt="${esc(v.alt || '')}" loading="lazy" />` : '');

export const BLOCKS = {
  navbar: {
    name: 'Navbar',
    icon: 'mdi:menu',
    desc: '顶部导航：品牌名 + 链接 + 行动按钮',
    fields: [
      { name: 'logo', label: 'Brand', type: 'text' },
      { name: 'links', label: 'Links', type: 'repeater', subfields: [{ name: 'label', label: 'Label', type: 'text' }] },
      { name: 'cta_text', label: 'CTA Text', type: 'text' },
    ],
    svelte: `<script>
let { logo = '', links = [], cta_text = '' } = $props()
</script>

<header class="nav">
	<a class="nav-brand" href="/" data-key="logo">{logo}</a>
	<nav>
		{#each links as link}
			<a href="#{link.label}">{link.label}</a>
		{/each}
	</nav>
	{#if cta_text}
		<a class="nav-cta" href="#contact" data-key="cta_text">{cta_text}</a>
	{/if}
</header>

<style>
	.nav { display: flex; align-items: center; justify-content: space-between; gap: 2rem;
		padding: 1.25rem 2rem; border-bottom: 1px solid var(--border); position: sticky; top: 0;
		background: color-mix(in srgb, var(--bg) 88%, transparent); backdrop-filter: blur(10px); z-index: 10; }
	.nav-brand { font-family: var(--font-display); font-weight: 700; font-size: 1.15rem; color: var(--text); text-decoration: none; }
	nav { display: flex; gap: 1.5rem; flex-wrap: wrap; }
	nav a { color: var(--muted); text-decoration: none; font-size: .95rem; }
	nav a:hover { color: var(--text); }
	.nav-cta { background: var(--primary); color: #fff; padding: .6rem 1.1rem; border-radius: var(--radius);
		text-decoration: none; font-size: .9rem; font-weight: 600; }
	@media (max-width: 720px) { .nav { padding: 1rem 1.25rem; } nav { display: none; } }
</style>`,
    html: (p) => `<header class="nav">
  <a class="nav-brand" href="/">${esc(p.logo)}</a>
  <nav>${(p.links || []).map((l) => `<a href="#${esc(l.label)}">${esc(l.label)}</a>`).join('')}</nav>
  ${p.cta_text ? `<a class="nav-cta" href="#contact">${esc(p.cta_text)}</a>` : ''}
</header>`,
  },

  hero: {
    name: 'Hero',
    icon: 'mdi:star-four-points',
    desc: '首屏：大标题 + 副标题 + 主次按钮 + 可选配图',
    fields: [
      { name: 'badge', label: 'Badge', type: 'text' },
      { name: 'headline', label: 'Headline', type: 'text' },
      { name: 'subheadline', label: 'Subheadline', type: 'text' },
      { name: 'primary_cta', label: 'Primary CTA', type: 'text' },
      { name: 'secondary_cta', label: 'Secondary CTA', type: 'text' },
      { name: 'image', label: 'Image', type: 'image' },
    ],
    svelte: `<script>
let { badge = '', headline = '', subheadline = '', primary_cta = '', secondary_cta = '', image = null } = $props()
</script>

<section class="hero">
	<div class="hero-copy">
		{#if badge}<span class="hero-badge" data-key="badge">{badge}</span>{/if}
		<h1 data-key="headline">{headline}</h1>
		{#if subheadline}<p data-key="subheadline">{subheadline}</p>{/if}
		<div class="hero-actions">
			{#if primary_cta}<a class="btn btn-primary" href="#contact" data-key="primary_cta">{primary_cta}</a>{/if}
			{#if secondary_cta}<a class="btn btn-ghost" href="#features" data-key="secondary_cta">{secondary_cta}</a>{/if}
		</div>
	</div>
	{#if image?.url}
		<div class="hero-media"><img src={image.url} alt={image.alt || ''} /></div>
	{/if}
</section>

<style>
	.hero { display: grid; grid-template-columns: 1.1fr .9fr; gap: 3rem; align-items: center;
		padding: 5rem 2rem; max-width: 1120px; margin: 0 auto; }
	.hero-badge { display: inline-block; font-size: .8rem; letter-spacing: .04em; text-transform: uppercase;
		color: var(--primary); border: 1px solid color-mix(in srgb, var(--primary) 35%, transparent);
		padding: .3rem .7rem; border-radius: 999px; margin-bottom: 1.25rem; }
	h1 { font-family: var(--font-display); font-size: clamp(2rem, 4.5vw, 3.4rem); line-height: 1.1;
		margin: 0 0 1rem; color: var(--text); letter-spacing: -.02em; }
	p { font-size: 1.1rem; line-height: 1.65; color: var(--muted); margin: 0 0 2rem; max-width: 34em; }
	.hero-actions { display: flex; gap: .75rem; flex-wrap: wrap; }
	.hero-media img { width: 100%; border-radius: var(--radius-lg); object-fit: cover;
		box-shadow: 0 20px 50px -20px rgba(0,0,0,.35); }
	@media (max-width: 860px) { .hero { grid-template-columns: 1fr; padding: 3rem 1.25rem; } }
</style>`,
    html: (p) => `<section class="hero">
  <div class="hero-copy">
    ${p.badge ? `<span class="hero-badge">${esc(p.badge)}</span>` : ''}
    <h1>${esc(p.headline)}</h1>
    ${p.subheadline ? `<p>${esc(p.subheadline)}</p>` : ''}
    <div class="hero-actions">
      ${p.primary_cta ? `<a class="btn btn-primary" href="#contact">${esc(p.primary_cta)}</a>` : ''}
      ${p.secondary_cta ? `<a class="btn btn-ghost" href="#features">${esc(p.secondary_cta)}</a>` : ''}
    </div>
  </div>
  ${p.image?.url ? `<div class="hero-media">${img(p.image)}</div>` : ''}
</section>`,
  },

  features: {
    name: 'Features',
    icon: 'mdi:view-grid',
    desc: '价值点网格：3-6 条，每条一个标题 + 一句说明',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'subtitle', label: 'Subtitle', type: 'text' },
      {
        name: 'items', label: 'Items', type: 'repeater',
        subfields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'description', label: 'Description', type: 'text' },
        ],
      },
    ],
    svelte: `<script>
let { title = '', subtitle = '', items = [] } = $props()
</script>

<section class="features" id="features">
	{#if title}<h2 data-key="title">{title}</h2>{/if}
	{#if subtitle}<p class="features-sub" data-key="subtitle">{subtitle}</p>{/if}
	<div class="features-grid">
		{#each items as item}
			<article class="feature">
				<h3>{item.title}</h3>
				<p>{item.description}</p>
			</article>
		{/each}
	</div>
</section>

<style>
	.features { padding: 5rem 2rem; max-width: 1120px; margin: 0 auto; }
	h2 { font-family: var(--font-display); font-size: clamp(1.6rem, 2.6vw, 2.2rem); color: var(--text); margin: 0 0 .5rem; text-align: center; }
	.features-sub { text-align: center; color: var(--muted); margin: 0 0 3rem; }
	.features-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 1.25rem; }
	.feature { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 1.5rem; }
	.feature h3 { margin: 0 0 .5rem; font-size: 1.05rem; color: var(--text); }
	.feature p { margin: 0; color: var(--muted); line-height: 1.6; font-size: .95rem; }
	@media (max-width: 720px) { .features { padding: 3rem 1.25rem; } }
</style>`,
    html: (p) => `<section class="features" id="features">
  ${p.title ? `<h2>${esc(p.title)}</h2>` : ''}
  ${p.subtitle ? `<p class="features-sub">${esc(p.subtitle)}</p>` : ''}
  <div class="features-grid">
    ${(p.items || []).map((i) => `<article class="feature"><h3>${esc(i.title)}</h3><p>${esc(i.description)}</p></article>`).join('')}
  </div>
</section>`,
  },

  gallery: {
    name: 'Gallery',
    icon: 'mdi:image-multiple',
    desc: '图片画廊：2-6 张，用于展示作品/产品/环境',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      {
        name: 'images', label: 'Images', type: 'repeater',
        subfields: [
          { name: 'url', label: 'URL', type: 'text' },
          { name: 'alt', label: 'Alt', type: 'text' },
        ],
      },
    ],
    svelte: `<script>
let { title = '', images = [] } = $props()
</script>

<section class="gallery">
	{#if title}<h2 data-key="title">{title}</h2>{/if}
	<div class="gallery-grid">
		{#each images as image}
			{#if image.url}
				<figure><img src={image.url} alt={image.alt || ''} /></figure>
			{/if}
		{/each}
	</div>
</section>

<style>
	.gallery { padding: 4rem 2rem; max-width: 1120px; margin: 0 auto; }
	h2 { font-family: var(--font-display); font-size: 1.8rem; color: var(--text); margin: 0 0 2rem; text-align: center; }
	.gallery-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: .75rem; }
	figure { margin: 0; border-radius: var(--radius); overflow: hidden; aspect-ratio: 4 / 3; background: var(--surface); }
	figure img { width: 100%; height: 100%; object-fit: cover; transition: transform .4s ease; }
	figure:hover img { transform: scale(1.04); }
	@media (max-width: 720px) { .gallery { padding: 3rem 1.25rem; } }
</style>`,
    html: (p) => `<section class="gallery">
  ${p.title ? `<h2>${esc(p.title)}</h2>` : ''}
  <div class="gallery-grid">
    ${(p.images || []).filter((i) => i.url).map((i) => `<figure>${img(i)}</figure>`).join('')}
  </div>
</section>`,
  },

  text: {
    name: 'Text',
    icon: 'mdi:text',
    desc: '正文段落：一段 HTML 富文本，用于品牌故事/服务说明',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'body', label: 'Body', type: 'rich-text' },
    ],
    svelte: `<script>
let { title = '', body = '' } = $props()
</script>

<section class="prose-section">
	{#if title}<h2 data-key="title">{title}</h2>{/if}
	<div class="prose" data-key="body">{@html body}</div>
</section>

<style>
	.prose-section { padding: 4rem 2rem; max-width: 760px; margin: 0 auto; }
	h2 { font-family: var(--font-display); font-size: 1.7rem; color: var(--text); margin: 0 0 1rem; }
	.prose { color: var(--muted); line-height: 1.75; font-size: 1.02rem; }
	.prose :global(p) { margin: 0 0 1rem; }
	.prose :global(strong) { color: var(--text); }
	@media (max-width: 720px) { .prose-section { padding: 2.5rem 1.25rem; } }
</style>`,
    html: (p) => `<section class="prose-section">
  ${p.title ? `<h2>${esc(p.title)}</h2>` : ''}
  <div class="prose">${p.body || ''}</div>
</section>`,
  },

  cta: {
    name: 'CTA',
    icon: 'mdi:bullhorn',
    desc: '行动号召条：一句主张 + 一个按钮',
    fields: [
      { name: 'headline', label: 'Headline', type: 'text' },
      { name: 'subheadline', label: 'Subheadline', type: 'text' },
      { name: 'button_text', label: 'Button Text', type: 'text' },
    ],
    svelte: `<script>
let { headline = '', subheadline = '', button_text = '' } = $props()
</script>

<section class="cta">
	<h2 data-key="headline">{headline}</h2>
	{#if subheadline}<p data-key="subheadline">{subheadline}</p>{/if}
	{#if button_text}<a class="btn btn-primary" href="#contact" data-key="button_text">{button_text}</a>{/if}
</section>

<style>
	.cta { margin: 3rem auto; max-width: 1120px; padding: 3.5rem 2rem; text-align: center;
		background: color-mix(in srgb, var(--primary) 10%, var(--surface)); border-radius: var(--radius-lg);
		border: 1px solid color-mix(in srgb, var(--primary) 22%, transparent); }
	h2 { font-family: var(--font-display); font-size: clamp(1.5rem, 2.6vw, 2.1rem); color: var(--text); margin: 0 0 .6rem; }
	p { color: var(--muted); margin: 0 0 1.75rem; }
</style>`,
    html: (p) => `<section class="cta">
  <h2>${esc(p.headline)}</h2>
  ${p.subheadline ? `<p>${esc(p.subheadline)}</p>` : ''}
  ${p.button_text ? `<a class="btn btn-primary" href="#contact">${esc(p.button_text)}</a>` : ''}
</section>`,
  },

  contact: {
    name: 'Contact',
    icon: 'mdi:email-outline',
    desc: '联系方式区：邮箱/电话/地址，静态展示（不含表单后端）',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'subtitle', label: 'Subtitle', type: 'text' },
      { name: 'email', label: 'Email', type: 'text' },
      { name: 'phone', label: 'Phone', type: 'text' },
      { name: 'address', label: 'Address', type: 'text' },
    ],
    svelte: `<script>
let { title = '', subtitle = '', email = '', phone = '', address = '' } = $props()
</script>

<section class="contact" id="contact">
	{#if title}<h2 data-key="title">{title}</h2>{/if}
	{#if subtitle}<p class="contact-sub" data-key="subtitle">{subtitle}</p>{/if}
	<ul class="contact-list">
		{#if email}<li><span>Email</span><a href="mailto:{email}">{email}</a></li>{/if}
		{#if phone}<li><span>Phone</span><a href="tel:{phone}">{phone}</a></li>{/if}
		{#if address}<li><span>Address</span><p>{address}</p></li>{/if}
	</ul>
</section>

<style>
	.contact { padding: 4rem 2rem; max-width: 760px; margin: 0 auto; }
	h2 { font-family: var(--font-display); font-size: 1.7rem; color: var(--text); margin: 0 0 .5rem; text-align: center; }
	.contact-sub { text-align: center; color: var(--muted); margin: 0 0 2rem; }
	.contact-list { list-style: none; padding: 0; margin: 0; display: grid; gap: .75rem; }
	.contact-list li { display: grid; grid-template-columns: 90px 1fr; gap: 1rem; padding: .9rem 1.1rem;
		background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); }
	.contact-list span { color: var(--muted); font-size: .85rem; text-transform: uppercase; letter-spacing: .05em; }
	.contact-list a, .contact-list p { color: var(--text); margin: 0; text-decoration: none; }
</style>`,
    html: (p) => `<section class="contact" id="contact">
  ${p.title ? `<h2>${esc(p.title)}</h2>` : ''}
  ${p.subtitle ? `<p class="contact-sub">${esc(p.subtitle)}</p>` : ''}
  <ul class="contact-list">
    ${p.email ? `<li><span>Email</span><a href="mailto:${esc(p.email)}">${esc(p.email)}</a></li>` : ''}
    ${p.phone ? `<li><span>Phone</span><a href="tel:${esc(p.phone)}">${esc(p.phone)}</a></li>` : ''}
    ${p.address ? `<li><span>Address</span><p>${esc(p.address)}</p></li>` : ''}
  </ul>
</section>`,
  },

  footer: {
    name: 'Footer',
    icon: 'mdi:page-layout-footer',
    desc: '页脚：品牌 + 版权 + 链接',
    fields: [
      { name: 'logo', label: 'Brand', type: 'text' },
      { name: 'copyright', label: 'Copyright', type: 'text' },
      { name: 'links', label: 'Links', type: 'repeater', subfields: [{ name: 'label', label: 'Label', type: 'text' }] },
    ],
    svelte: `<script>
let { logo = '', copyright = '', links = [] } = $props()
</script>

<footer class="footer">
	<strong>{logo}</strong>
	<nav>
		{#each links as link}
			<a href="#">{link.label}</a>
		{/each}
	</nav>
	<small>{copyright}</small>
</footer>

<style>
	.footer { display: flex; align-items: center; justify-content: space-between; gap: 1.5rem; flex-wrap: wrap;
		padding: 2rem; border-top: 1px solid var(--border); max-width: 1120px; margin: 3rem auto 0; }
	strong { font-family: var(--font-display); color: var(--text); }
	nav { display: flex; gap: 1.25rem; }
	nav a { color: var(--muted); text-decoration: none; font-size: .9rem; }
	small { color: var(--muted); font-size: .82rem; }
</style>`,
    html: (p) => `<footer class="footer">
  <strong>${esc(p.logo)}</strong>
  <nav>${(p.links || []).map((l) => `<a href="#">${esc(l.label)}</a>`).join('')}</nav>
  <small>${esc(p.copyright)}</small>
</footer>`,
  },
};

export const BLOCK_KEYS = Object.keys(BLOCKS);

/** 给 system prompt 用的紧凑字段目录 */
export function blockCatalog() {
  return BLOCK_KEYS.map((key) => {
    const b = BLOCKS[key];
    const fields = b.fields
      .map((f) =>
        f.type === 'repeater'
          ? `${f.name}: [ { ${f.subfields.map((s) => `${s.name}`).join(', ')} } ]`
          : f.type === 'image'
            ? `${f.name}: {url, alt}`
            : f.name
      )
      .join(' | ');
    return `- ${key}: ${b.desc} 字段: ${fields}`;
  }).join('\n');
}
