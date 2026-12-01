/**
 * demo.mjs — 未配置模型密钥时的本地生成器
 *
 * 不是"假数据"：它按同一套块 schema 真实生成站点，走同一个 addBlock 路径。
 * 目的：让整条链路（对话 → 生成 → 预览 → 导出）在没有 API Key 时也能跑通和验收。
 */

import { addBlock, setSite, setTheme } from './site.mjs';

const CJK = /[\u4e00-\u9fa5]/;

const PROFILES = [
  {
    id: 'pet',
    kw: ['宠物', '狗', '猫', '美容', '洗护', 'grooming', 'pet', 'dog', 'cat'],
    theme: 'warm',
    zh: {
      name: '毛孩子美容工作室',
      badge: '预约制 · 一对一',
      headline: '让每只毛孩子，都被温柔对待',
      sub: '专注犬猫洗护与造型。不赶单、不笼养，全流程可见，做完再走。',
      cta1: '预约一次洗护',
      cta2: '看看环境',
      featuresTitle: '为什么家长愿意把毛孩子交给我们',
      features: [
        { title: '一对一不赶单', description: '每个时段只接一位，美容师全程不换手，减少应激。' },
        { title: '全流程可视化', description: '洗护过程可实时查看，剪毛前后对比照片当场交付。' },
        { title: '皮肤状态建档', description: '每次记录皮肤与毛发状况，异常提前提示，不用等到发炎。' },
      ],
      storyTitle: '一间不吵的店',
      story: '<p>我们只做预约，不做流水线。店里没有一整排笼子，也没有从早响到晚的吹水机。</p><p><strong>慢一点，毛孩子才不害怕。</strong></p>',
      contactTitle: '预约与到店',
      contactSub: '建议提前 1-2 天预约，首次到店请预留 90 分钟。',
      ctaTitle: '本周还有 3 个空位',
      ctaSub: '首次洗护赠送皮肤检测与耳道清洁。',
    },
    en: {
      name: 'Good Dog Club',
      badge: 'By appointment only',
      headline: 'Grooming that does not rush your dog',
      sub: 'One pet at a time. No cages, no assembly line. You see the whole process, and we finish before you leave.',
      cta1: 'Book a session',
      cta2: 'See the space',
      featuresTitle: 'Why owners keep coming back',
      features: [
        { title: 'One pet, one groomer', description: 'A single appointment per slot, so your dog is never handed off mid-session.' },
        { title: 'Fully visible process', description: 'Watch the wash live, and get before-and-after photos before you head home.' },
        { title: 'Skin and coat records', description: 'We log condition at every visit, so problems surface before they become infections.' },
      ],
      storyTitle: 'A quiet room, on purpose',
      story: '<p>We book by appointment only. No rows of cages, no dryers running from morning to night.</p><p><strong>Slower, so your dog stays calm.</strong></p>',
      contactTitle: 'Visit and booking',
      contactSub: 'Book 1-2 days ahead. First visits need about 90 minutes.',
      ctaTitle: 'Three slots left this week',
      ctaSub: 'First groom includes a skin check and ear cleaning.',
    },
  },
  {
    id: 'food',
    kw: ['餐厅', '咖啡', '烘焙', '酒吧', '食', 'restaurant', 'cafe', 'coffee', 'bakery', 'bar', 'food'],
    theme: 'sand',
    zh: {
      name: '拾光咖啡',
      badge: '手冲 · 当日烘焙',
      headline: '一杯认真做的咖啡',
      sub: '每周换一支豆子，手冲与意式都在。座位不多，但没人会催你走。',
      cta1: '看看今日豆单',
      cta2: '到店路线',
      featuresTitle: '我们只在意三件事',
      features: [
        { title: '当日烘焙', description: '豆子每周两次小批量烘焙，超过 21 天不再出杯。' },
        { title: '单一产地', description: '每支豆子标注庄园与处理法，风味描述不写玄学。' },
        { title: '不催客', description: '不限时、不最低消费，可以只点一杯坐一下午。' },
      ],
      storyTitle: '开在巷子里的第七年',
      story: '<p>没有网红装修，只有一台用了七年的磨豆机和固定的几位老客。</p><p><strong>把咖啡做好，其他都不重要。</strong></p>',
      contactTitle: '到店',
      contactSub: '周二至周日 9:00–19:00，周一休息。',
      ctaTitle: '本周豆单已更新',
      ctaSub: '埃塞日晒与哥伦比亚水洗，各限量 30 杯。',
    },
    en: {
      name: 'Margin Coffee',
      badge: 'Hand poured · Roasted weekly',
      headline: 'Coffee made with unreasonable care',
      sub: 'A rotating single origin every week. Pour over and espresso. Few seats, and nobody rushes you out.',
      cta1: 'See this week beans',
      cta2: 'Find us',
      featuresTitle: 'Three things we care about',
      features: [
        { title: 'Roasted weekly', description: 'Small batches twice a week. Nothing older than 21 days gets served.' },
        { title: 'Single origin', description: 'Every bag lists farm and process. Tasting notes you can actually taste.' },
        { title: 'No time limit', description: 'No minimum spend, no laptop shaming. One cup can last an afternoon.' },
      ],
      storyTitle: 'Seven years in the same alley',
      story: '<p>No trend-chasing interior. Just a grinder that has run for seven years and a handful of regulars.</p><p><strong>Make the coffee well. Everything else follows.</strong></p>',
      contactTitle: 'Visit',
      contactSub: 'Tue-Sun 9:00-19:00. Closed Mondays.',
      ctaTitle: 'This week beans are in',
      ctaSub: 'Ethiopia natural and Colombia washed, 30 cups each.',
    },
  },
  {
    id: 'consulting',
    kw: ['咨询', '顾问', '代运营', '营销', '设计', 'agency', 'consult', 'marketing', 'studio', 'design'],
    theme: 'midnight',
    zh: {
      name: '间隙咨询',
      badge: '小团队 · 不接量',
      headline: '把增长做对，而不是做多',
      sub: '为 B2B 团队做定位与获客。不卖课、不做代运营，只交付能复用的方法与系统。',
      cta1: '聊聊你的问题',
      cta2: '看过往项目',
      featuresTitle: '我们怎么合作',
      features: [
        { title: '先诊断，再动手', description: '两周诊断期，输出问题清单与优先级，不满意可终止。' },
        { title: '只接能做的', description: '每季度最多三个项目，超出直接说不。' },
        { title: '交付系统而非报告', description: '留下可执行的流程、模板与指标看板，人走了也能跑。' },
      ],
      storyTitle: '为什么不扩大规模',
      story: '<p>我们试过扩张，结果交付质量下滑。<strong>现在只保留能亲自做的项目。</strong></p>',
      contactTitle: '联系',
      contactSub: '请简单说明你的业务与当前卡点，48 小时内回复。',
      ctaTitle: '本季度还剩 1 个名额',
      ctaSub: '如果你正卡在获客成本上，可以聊聊。',
    },
    en: {
      name: 'Gap Consulting',
      badge: 'Small team · Limited slots',
      headline: 'Get growth right, not just bigger',
      sub: 'Positioning and demand work for B2B teams. No courses, no outsourced operations. Just systems you can keep running.',
      cta1: 'Talk through your problem',
      cta2: 'See past work',
      featuresTitle: 'How we work',
      features: [
        { title: 'Diagnose before building', description: 'A two-week diagnostic with a prioritized problem list. Stop there if it is not useful.' },
        { title: 'We say no', description: 'Three projects per quarter, maximum. Anything beyond that gets declined.' },
        { title: 'Systems, not decks', description: 'You keep the workflows, templates and dashboards. They outlive the engagement.' },
      ],
      storyTitle: 'Why we stayed small',
      story: '<p>We tried scaling. Quality dropped. <strong>Now we only take work we can do ourselves.</strong></p>',
      contactTitle: 'Contact',
      contactSub: 'Tell us your business and where you are stuck. We reply within 48 hours.',
      ctaTitle: 'One slot left this quarter',
      ctaSub: 'If acquisition cost is your bottleneck, let us talk.',
    },
  },
  {
    id: 'tech',
    kw: ['saas', '软件', '平台', '工具', 'app', 'ai', 'tech', 'platform', 'software', '系统'],
    theme: 'forest',
    zh: {
      name: '栈台',
      badge: '公测中',
      headline: '把上线流程缩短到一次点击',
      sub: '从模板到域名，全流程自动化。运营不需要懂技术，也不需要等排期。',
      cta1: '免费试用',
      cta2: '看演示',
      featuresTitle: '为运营而建',
      features: [
        { title: '模板即配置', description: '选模板、换素材、改文案，全部在浏览器完成。' },
        { title: '域名自动签发', description: '填一个域名，DNS 校验与证书签发全自动，无需运维介入。' },
        { title: '可回滚发布', description: '每次发布留版本，出问题一键回到上一个可用版本。' },
      ],
      storyTitle: '我们厌倦了排队',
      story: '<p>一个落地页要等两周排期，这在 2026 年说不通。</p><p><strong>所以我们把整条链路做成了自助。</strong></p>',
      contactTitle: '联系我们',
      contactSub: '企业版支持私有部署与 SSO。',
      ctaTitle: '免费额度足够跑通一个站',
      ctaSub: '不需要信用卡。',
    },
    en: {
      name: 'Stackboard',
      badge: 'Now in beta',
      headline: 'Ship a site in one click',
      sub: 'From template to domain, fully automated. No engineering tickets, no waiting on a sprint.',
      cta1: 'Start free',
      cta2: 'Watch a demo',
      featuresTitle: 'Built for operators',
      features: [
        { title: 'Templates as config', description: 'Pick a template, swap assets, edit copy. All in the browser.' },
        { title: 'Automatic domains', description: 'Enter a domain. DNS verification and certificates are handled for you.' },
        { title: 'Reversible publishes', description: 'Every publish is versioned. Roll back in one click.' },
      ],
      storyTitle: 'We got tired of queueing',
      story: '<p>Waiting two weeks for a landing page made no sense in 2026.</p><p><strong>So we made the whole pipeline self-serve.</strong></p>',
      contactTitle: 'Contact',
      contactSub: 'Enterprise plans include private deployment and SSO.',
      ctaTitle: 'The free tier covers a full site',
      ctaSub: 'No credit card required.',
    },
  },
];

const FALLBACK = {
  id: 'generic',
  theme: 'forest',
  zh: {
    name: '新站点',
    badge: '即将上线',
    headline: '把这件事，做得更简单一点',
    sub: '一个清晰的介绍、几件真正重要的事，以及一个能联系到你的方式。',
    cta1: '开始了解',
    cta2: '看看细节',
    featuresTitle: '我们在做什么',
    features: [
      { title: '专注一件事', description: '不做大而全，把一件具体的事做到可交付。' },
      { title: '过程透明', description: '每一步都能看到进展，不需要反复催问。' },
      { title: '结果可验证', description: '用可衡量的方式说明效果，而不是形容词。' },
    ],
    storyTitle: '关于我们',
    story: '<p>我们是一个小团队，用更直接的方式解决一个具体问题。</p>',
    contactTitle: '联系',
    contactSub: '有任何问题，欢迎直接联系我们。',
    ctaTitle: '准备好了就开始',
    ctaSub: '现在就可以。',
  },
  en: {
    name: 'New Site',
    badge: 'Launching soon',
    headline: 'Make this one thing simpler',
    sub: 'A clear introduction, the few things that actually matter, and a way to reach you.',
    cta1: 'Get started',
    cta2: 'See details',
    featuresTitle: 'What we do',
    features: [
      { title: 'One thing, done well', description: 'Not everything for everyone. One specific problem, delivered.' },
      { title: 'Visible process', description: 'You can see progress at every step. No chasing for updates.' },
      { title: 'Measurable results', description: 'Described with numbers, not adjectives.' },
    ],
    storyTitle: 'About us',
    story: '<p>We are a small team solving one specific problem in a more direct way.</p>',
    contactTitle: 'Contact',
    contactSub: 'Questions welcome. Reach out directly.',
    ctaTitle: 'Ready when you are',
    ctaSub: 'Start now.',
  },
};

function pickProfile(prompt) {
  const lower = prompt.toLowerCase();
  return PROFILES.find((p) => p.kw.some((k) => lower.includes(k))) || FALLBACK;
}

function guessName(prompt) {
  const quoted = prompt.match(/[「“"']([^」”"']{2,24})[」”"']/);
  if (quoted) return quoted[1];
  const named = prompt.match(/(?:叫做|名叫|名为|named|called)\s*([A-Za-z0-9\u4e00-\u9fa5\- ]{2,24})/i);
  if (named) return named[1].trim();
  return '';
}

export function runDemo({ site, userText, onEvent }) {
  const zh = CJK.test(userText);
  const profile = pickProfile(userText);
  const copy = zh ? profile.zh : profile.en;
  const overrideName = guessName(userText);

  const emit = (name, args, summary) => {
    onEvent('tool', { name, args, summary, result: { ok: true } });
  };

  const name = overrideName || copy.name;

  setSite(site, { name, lang: zh ? 'zh-CN' : 'en', description: copy.sub });
  emit('set_site', { name, lang: zh ? 'zh-CN' : 'en' }, `站点：${name}`);

  setTheme(site, { preset: profile.theme });
  emit('set_theme', { preset: profile.theme }, `主题：${profile.theme}`);
  onEvent('site', site);

  const steps = [
    { type: 'navbar', props: { logo: name, links: (zh ? ['服务', '关于', '联系'] : ['Services', 'About', 'Contact']).map((l) => ({ label: l })), cta_text: copy.cta1 } },
    { type: 'hero', props: { badge: copy.badge, headline: copy.headline, subheadline: copy.sub, primary_cta: copy.cta1, secondary_cta: copy.cta2 } },
    { type: 'features', props: { title: copy.featuresTitle, subtitle: '', items: copy.features } },
    { type: 'text', props: { title: copy.storyTitle, body: copy.story } },
    { type: 'cta', props: { headline: copy.ctaTitle, subheadline: copy.ctaSub, button_text: copy.cta1 } },
    { type: 'contact', props: { title: copy.contactTitle, subtitle: copy.contactSub, email: 'hello@example.com', phone: '', address: '' } },
    { type: 'footer', props: { logo: name, copyright: `© ${new Date().getFullYear()} ${name}`, links: (zh ? ['隐私', '条款'] : ['Privacy', 'Terms']).map((l) => ({ label: l })) } },
  ];

  for (const step of steps) {
    addBlock(site, step);
    emit('add_block', { type: step.type }, `添加 ${step.type}`);
    onEvent('site', site);
  }
  emit('finish', {}, '完成');

  onEvent('text', {
    text: zh
      ? `已生成「${name}」单页站：导航、首屏、${copy.features.length} 条价值点、品牌故事、转化条、联系方式与页脚。图片位暂空——上传素材后可以说"把第 3 张图放进首屏"。`
      : `Generated a single-page site for "${name}": nav, hero, ${copy.features.length} feature cards, story, CTA, contact and footer. Image slots are empty by design — upload assets and ask me to place them.`,
    turn: 1,
  });

  return { text: '', site, turns: steps.length };
}
