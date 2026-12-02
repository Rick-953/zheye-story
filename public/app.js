const main = document.querySelector('#main')
const footer = document.querySelector('#footer')
const toastElement = document.querySelector('#toast')
const dialogElement = document.querySelector('#dialog')

const starters = [
  {
    name: '迟到十年的信', genre: '悬疑',
    description: '旧车站关门前，一封过期十年的信被潮水送回。',
    premise: '临海小镇的旧车站即将关闭。每逢涨潮，寄失的信件就会回到候车长椅上。今天回来的一封信写着你的名字，邮戳却来自十年前。车站代理站长许遥似乎认识写信的人。',
    preference: '叙事舒缓，谜底藏在生活细节里。关系变化克制而真诚。每次选择都有不同的情感代价。',
    style: '海边小镇，褪色蓝绿，胶片颗粒，温柔的夏末阳光',
    characters: '许遥｜短黑发，常穿深红色外套，手腕系着旧蓝绳｜细心耐心，谈起自己的过去总是转移话题｜旧车站的代理站长，保管着一封没有寄出的信',
  },
  {
    name: '温室失名者', genre: '奇幻',
    description: '一场雨，一个空花盆，和一个即将被遗忘的名字。',
    premise: '城郊植物园里有一座雨夜才开放的玻璃温室。将物件放在窗台上，里面就会生长出一段往事。天亮之前，临时看守林葵必须归还其中一个名字。你的旧钥匙被种进了一只没有标签的花盆。',
    preference: '用气味、光线和触感讲述记忆，保留一点温柔的不可知。每节围绕一件具体物品展开。',
    style: '湿润墨绿，老旧玻璃，清晨散射光，安静的魔幻现实',
    characters: '林葵｜齐肩卷发，墨绿色工作围裙｜说话轻声，遇到困难时反而格外果断｜植物园最后一位温室看守，记得每一株植物的名字',
  },
  {
    name: '地球背面', genre: '科幻',
    description: '航天器将失联的最后一分钟，一段等待了十七圈的回信。',
    premise: '近地轨道空间站将在六十秒后退役。你负责检查最后一条来自地面的通信。地面工程师苏岑的声音从旧耳机传来，却带着十七个轨道周期以前的回声。舷窗外，城市正从黑暗里慢慢亮起来。',
    preference: '技术细节服务于人物，不喧宾夺主。情绪克制，让沉默与选择同样重要。',
    style: '地球边缘，深黑太空，城市灯海，冷静克制的青色光线',
    characters: '苏岑｜棕色短发，戴深灰色耳机，浅蓝衬衫｜精确冷静，擅长用具体数字掩饰紧张｜地面通信站夜班工程师，留下了十七圈以前的一段录音',
  },
]

const app = {
  state: null,
  page: '',
  detail: null,
  search: '',
  genre: '全部',
  toastTimer: 0,
  artNote: '',
  historyStories: null,
  artStories: null,
  collectionLoading: '',
  collectionError: '',
  settingsReturnHash: '#library',
  settingsDialog: null,
}

const $ = (selector, root = document) => root.querySelector(selector)
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)]

function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

function icon(name, className = '') {
  return `<span class="icon ${className}" data-icon="${escapeHTML(name)}" aria-hidden="true"></span>`
}

function button(label, action, options = {}) {
  const classes = ['button', options.primary ? 'button-primary' : '', options.secondary ? 'button-secondary' : '', options.danger ? 'button-danger' : '', options.className || ''].filter(Boolean).join(' ')
  return `<button class="${classes}" type="button" data-action="${escapeHTML(action)}"${options.value == null ? '' : ` data-value="${escapeHTML(options.value)}"`}${options.disabled ? ' disabled' : ''}>${options.icon ? icon(options.icon) : ''}<span>${escapeHTML(label)}</span></button>`
}

function artworkFallback(story, type = 'scene') {
  return story.demo ? `/assets/${story.id}-${type}.webp` : ''
}

async function api(path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || '无法完成此操作，请稍后重试。')
  return data
}

function routeOf() {
  const [page = 'library', ...parts] = location.hash.replace(/^#\/?/, '').split('/')
  return { page, id: decodeURIComponent(parts.join('/')) }
}

function storyOf(id) {
  return app.state?.stories.find(story => story.id === id)
}

function dateOf(value) {
  if (!value) return '尚未开始'
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(value))
}

function updateChrome(page) {
  const activePage = page === 'reader' || page === 'edit' ? 'library' : page === 'art-story' ? 'art' : page
  for (const link of $$('[data-nav]')) {
    const active = link.dataset.nav === activePage
    if (active) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }

  const dark = document.documentElement.dataset.theme === 'dark'
  const themeButton = $('#theme')
  themeButton.setAttribute('aria-label', dark ? '切换至浅色外观' : '切换至深色外观')
  themeButton.title = themeButton.getAttribute('aria-label')
  $('.icon', themeButton).dataset.icon = dark ? 'sun' : 'moon'
}

function storyCard(story) {
  const complete = Boolean(story.generated)
  const details = story.description || story.genre
  return `<a class="story-card" href="#reader/${encodeURIComponent(story.id)}" aria-label="${escapeHTML(`${complete ? '继续阅读' : '开始故事'}：${story.title}`)}">
    <span class="cover">
      ${story.cover ? `<img src="${escapeHTML(story.cover)}" alt="《${escapeHTML(story.title)}》的封面" loading="lazy">` : `<span class="cover-placeholder">${icon('book-open')}</span>`}
      <span class="cover-status">${complete ? '续写中' : '序章待开启'}</span>
      ${icon('arrow-right', 'cover-arrow')}
    </span>
    <span class="story-card-copy"><span class="story-card-meta"><span class="genre-pill">${escapeHTML(story.genre)}</span><span>${dateOf(story.playedAt || story.updatedAt)}</span></span>
      <span class="story-card-title">${escapeHTML(story.title)}</span><span class="story-card-description">${escapeHTML(details || '你的下一段故事，从这里开始。')}</span></span>
  </a>`
}

function currentFeatured() {
  return app.state.stories.find(story => story.generated) || app.state.stories[0]
}

function renderLibrary() {
  const featured = currentFeatured()
  const stories = app.state.stories
  const storyMatches = story => `${story.title} ${story.genre} ${story.description}`.toLowerCase().includes(app.search.trim().toLowerCase())
  const filtered = stories.filter(story => storyMatches(story) && (app.genre === '全部' || story.genre === app.genre))
  const kinds = ['全部', ...new Set(stories.map(story => story.genre).filter(Boolean))]

  return `<section class="home-hero"><div class="wrap hero-layout">
      <div class="hero-copy"><div class="eyebrow"><span class="status-dot"></span> 给每个平行宇宙，一个入口</div>
        <h1>把故事，<br>交给<span>下一页。</span></h1>
        <p class="hero-description">每一次相遇都有另一种写法。选一个故事开始，或写下一个只属于你的世界。</p>
        <div class="hero-actions"><a class="button button-primary" href="#new">开始写故事 ${icon('arrow-right')}</a>${featured ? `<a class="text-link" href="#reader/${encodeURIComponent(featured.id)}">先读一个故事 ${icon('chevron-right')}</a>` : ''}</div>
        <div class="hero-caption"><span>你的选择会改变后面的故事。</span><span class="caption-divider"></span><span>${stories.length.toString().padStart(2, '0')} 个故事，等你翻开</span></div>
      </div>
      ${featured ? `<a class="featured-card" href="#reader/${encodeURIComponent(featured.id)}" aria-label="阅读《${escapeHTML(featured.title)}》">
        <img class="featured-image" src="${escapeHTML(featured.cover || artworkFallback(featured))}" alt="《${escapeHTML(featured.title)}》的故事画面">
        <span class="featured-shade"></span><span class="featured-top"><span class="featured-label">${icon('book-open')} 编辑精选</span><span class="featured-count">${stories.length} 个故事</span></span>
        <span class="featured-bottom"><span class="featured-category">${escapeHTML(featured.genre || '视觉小说')} &nbsp;·&nbsp; 推荐阅读</span><span class="featured-title">${escapeHTML(featured.title)}</span><span class="featured-description">${escapeHTML(featured.description || '打开新的一页，让故事继续向前。')}</span><span class="featured-cta">${completeLabel(featured)} ${icon('arrow-up-right')}</span></span>
      </a>` : `<a class="featured-card featured-empty" href="#new"><span class="featured-shade"></span><span class="featured-top"><span class="featured-label">${icon('sparkles')} 你的故事工作室</span></span><span class="featured-bottom"><span class="featured-category">THE FIRST PAGE IS YOURS</span><span class="featured-title">下一本，会是你的。</span><span class="featured-description">为全新的故事，写下第一段设定。</span><span class="featured-cta">从第一句话开始 ${icon('arrow-up-right')}</span></span></a>`}
    </div></section>
    <section class="wrap onboarding-strip" aria-label="新手指引"><span class="onboarding-icon">${icon('sparkles')}</span><span class="onboarding-text"><strong>第一次来？</strong><span>从一则无需设置的互动故事开始，或创建自己的作品。</span></span>${(() => { const sample = app.state.stories.find(story => story.demo); return sample ? `<a class="onboarding-link" href="#reader/${encodeURIComponent(sample.id)}">打开示例 ${icon('arrow-right')}</a>` : '' })()}</section>
    <section class="wrap library-section" aria-labelledby="library-title"><div class="section-heading"><div><span class="eyebrow eyebrow-quiet">YOUR STORY SHELF</span><h2 id="library-title">故事书架<span class="heading-count">${stories.length}</span></h2></div>
      <div class="library-tools"><label class="search-field">${icon('search')}<span class="visually-hidden">搜索故事</span><input type="search" id="story-search" placeholder="寻找一个故事" value="${escapeHTML(app.search)}" autocomplete="off"></label><a class="button button-text" href="#new">${icon('plus')} 新建作品</a></div>
    </div><div class="filter-row" role="group" aria-label="按类型筛选">${kinds.map(genre => `<button type="button" class="filter-chip${app.genre === genre ? ' is-active' : ''}" data-action="genre" data-value="${escapeHTML(genre)}" aria-pressed="${app.genre === genre}">${escapeHTML(genre)}</button>`).join('')}</div>
    ${filtered.length ? `<div class="library-grid">${filtered.map(storyCard).join('')}<a class="story-card new-story-card" href="#new"><span class="new-cover"><span class="new-cover-icon">${icon('plus')}</span><span>让一个全新的世界开始</span></span><span class="new-story-label">创作属于你的故事</span><span class="new-story-caption">人物、设定和第一场相遇，由你决定。</span></a></div>` : stories.length ? `<div class="empty-state">${icon('search')}<h3>暂时没有这样的故事</h3><p>换个标题或题材试试看。</p><button class="button button-secondary" type="button" data-action="clear-search">清除筛选</button></div>` : `<div class="empty-state">${icon('book-open')}<h3>这本书架，还在等第一个故事。</h3><p>世界由你搭建，人物由你相遇。每一段旅程，都从一句话开始。</p><a class="button button-primary" href="#new">写下第一个故事 ${icon('arrow-right')}</a></div>`}</section>
    <section class="home-bottom"><div class="wrap bottom-layout"><div><span class="eyebrow eyebrow-quiet">A QUIETER KIND OF GAME</span><h2>没有标准答案。<br>只有属于你的结局。</h2></div><a class="text-link" href="#history">看看走过的路线 ${icon('arrow-right')}</a></div></section>`
}

function completeLabel(story) {
  return story.generated ? '继续阅读' : '开始阅读'
}

function renderNewStory() {
  const genres = ['悬疑', '恋爱', '奇幻', '科幻', '冒险', '现实', '其他']
  return `<section class="page-hero page-hero-quiet"><div class="wrap page-heading"><a class="breadcrumb" href="#library">${icon('arrow-left')} 返回故事书架</a><span class="eyebrow eyebrow-quiet">A STORY OF YOUR OWN</span><h1>从第一句话开始。</h1><p>搭好世界的舞台，接下来的故事，让选择来书写。</p></div></section>
    <section class="wrap composer-wrap"><div class="starter-row"><div><span class="eyebrow eyebrow-quiet">不知道写什么？</span><h2>挑一个开场，随时都能改。</h2></div><div class="starter-picks">${starters.map((item, index) => `<button type="button" class="starter-card" data-action="template" data-value="${index}"><span class="starter-symbol">${icon(['mail', 'sprout', 'orbit'][index])}</span><span><strong>${escapeHTML(item.name)}</strong><span>${escapeHTML(item.genre)} · 故事灵感</span></span>${icon('arrow-up-right', 'starter-arrow')}</button>`).join('')}</div></div>
      <form id="story-form" class="composer-form"><div class="form-heading"><span class="eyebrow eyebrow-quiet">THE SETTING</span><h2>这是一个什么样的世界？</h2><p>只填写标题和设定，也足够踏出第一步。</p></div>
        <label class="form-field">故事标题<span class="field-required">必填</span><input name="title" maxlength="80" required placeholder="比如：世界尽头的最后一家书店"></label>
        <div class="form-split"><label class="form-field">故事类型<select name="genre" class="browser-default">${genres.map(genre => `<option value="${escapeHTML(genre)}">${escapeHTML(genre)}</option>`).join('')}</select></label><label class="form-field">一句话简介<span class="field-optional">选填</span><input name="description" maxlength="280" placeholder="一句话，写下这个故事的独特之处"></label></div>
        <label class="form-field">世界与开场<span class="field-required">必填</span><textarea name="premise" rows="5" maxlength="3500" required placeholder="故事发生在什么地方？此刻正在发生什么？第一个出现的人物是谁？"></textarea><span class="field-hint">一段清晰的开场，会让后续的情节更贴近你的想象。</span></label>
        <details class="advanced-details"><summary>加一点人物和叙事偏好</summary><div class="advanced-fields"><label class="form-field">主要人物<span class="field-optional">每行一位，格式为 姓名｜外貌｜性格｜背景</span><textarea name="characters" rows="3" placeholder="林夏｜栗色长发，穿着旧校服｜敏感但善于观察｜刚刚搬回故乡"></textarea></label><label class="form-field">你喜欢的叙事方式<textarea name="preference" rows="2" maxlength="1800" placeholder="节奏、氛围、情绪、篇幅偏好"></textarea></label><label class="form-field">其他写作要求<textarea name="system" rows="2" maxlength="3600" placeholder="希望回避的内容、叙述视角等"></textarea></label><label class="form-field">画面氛围<input name="style" maxlength="300" placeholder="如：胶片质感，傍晚阳光，蓝绿色调"></label></div></details>
        <div class="form-footer"><span>${icon('shield-check')} 故事保存在你的本机。此表单不会自动调用 AI。</span><button class="button button-primary" type="submit">创建故事 ${icon('arrow-right')}</button></div>
      </form></section>`
}

function renderReader(story) {
  const node = story.node
  const job = story.job
  const missingConnection = !app.state.profiles.some(profile => profile.kind === 'text' && profile.ready)
  if (!node) {
    const sample = story.demo === true || Boolean(story.demo)
    return `<section class="reader-page"><div class="wrap page-heading reader-page-heading"><a class="breadcrumb" href="#library">${icon('arrow-left')} 故事书架</a><span class="eyebrow eyebrow-quiet">YOUR STORY BEGINS HERE</span><h1>${escapeHTML(story.title)}</h1><p>${escapeHTML(story.description || story.genre || '')}</p></div>
      <div class="wrap blank-story"><span class="blank-story-icon">${icon('book-open')}</span><span class="eyebrow eyebrow-quiet">第一页还空着</span><h2>故事正在等待第一行文字。</h2><p>${sample ? '这一段试玩故事暂时没有章节。' : '按照你的设定，写下这次旅程的序章。'}${missingConnection && !sample ? '<br>请先在设置里连接文本 API，再开始创作。' : ''}</p>
        ${missingConnection && !sample ? `<a href="#settings" class="button button-secondary">${icon('settings-2')} 打开 API 设置</a>` : button('写下故事序章', 'generate', { icon: 'sparkles', primary: true })}
        ${button('修改世界设定', 'edit-story', { icon: 'square-pen', secondary: true, className: 'button-quiet-gap' })}
        <div class="generation-disclosure">${icon('info')} 只有在你按下生成按钮后，折页才会使用已连接的服务。</div>
      </div></section>`
  }

  const panelIndex = Math.min(node.position, node.panels.length - 1)
  const panel = node.panels[panelIndex]
  const first = panelIndex === 0
  const last = panelIndex === node.panels.length - 1
  const activeIds = node.drafts[node.activeDraft]?.ids || []
  const cover = story.cover || artworkFallback(story)
  const scenePortrait = story.characters.map(person => story.art.portraits?.[`person:${person.name}`]).find(Boolean)
  const portraitURL = scenePortrait ? `/api/media/${scenePortrait.id}/${scenePortrait.tile}` : ''
  const scene = story.scene || artworkFallback(story)
  const complete = Boolean(story.root)

  return `<section class="reader-page"><div class="wrap reader-top"><a class="breadcrumb" href="#library">${icon('arrow-left')} 故事书架</a><div class="reader-top-actions">${button('故事足迹', 'story-history', { icon: 'git-branch', secondary: true })}${button('封面与画面', 'story-art', { icon: 'images', secondary: true })}${button('分享存档', 'export-story', { icon: 'download' })}${button('编辑设定', 'edit-story', { icon: 'square-pen' })}</div></div>
    <div class="wrap reader-heading"><div><span class="eyebrow eyebrow-quiet">${escapeHTML(story.genre)} &nbsp;·&nbsp; ${complete ? '互动故事' : '第一章待开启'}</span><h1>${escapeHTML(story.title)}</h1><p>${escapeHTML(story.description || node.title)}</p></div><span class="reader-date">${icon('clock-3')} ${dateOf(story.playedAt || story.updatedAt)}</span></div>
    <div class="wrap reader-layout"><div class="reading-column"><div class="stage" aria-label="故事对话">
          ${scene ? `<img class="stage-image" src="${escapeHTML(scene)}" alt="${escapeHTML(node.scene.prompt || node.scene.key || story.title)}">` : '<div class="stage-image-empty"></div>'}
          <div class="stage-vignette"></div>${portraitURL ? `<img class="stage-portrait" src="${escapeHTML(portraitURL)}" alt="${escapeHTML(story.characters[0]?.name || '')}">` : ''}
          <span class="scene-label">${escapeHTML(node.scene.key || '故事现场')} <span aria-hidden="true">·</span> ${escapeHTML(node.title)}</span>
          <div class="dialogue-box" aria-live="polite"><div class="dialogue-speaker">${panel.speaker ? escapeHTML(panel.speaker) : '旁白'}</div><p>${escapeHTML(panel.text)}</p></div>
        </div><div class="panel-controls"><button class="round-arrow" type="button" data-action="panel" data-value="-1" aria-label="上一段对白"${first || job?.status === 'pending' ? ' disabled' : ''}>${icon('arrow-left')}</button><span class="panel-counter"><span>${String(panelIndex + 1).padStart(2, '0')}</span> / ${String(node.panels.length).padStart(2, '0')}</span><span class="reader-progress" role="progressbar" aria-label="阅读进度" aria-valuemin="1" aria-valuemax="${node.panels.length}" aria-valuenow="${panelIndex + 1}"><span class="reader-progress-fill reader-progress-step-${panelIndex + 1}"></span></span><button class="round-arrow" type="button" data-action="panel" data-value="1" aria-label="下一段对白"${last || job?.status === 'pending' ? ' disabled' : ''}>${icon('arrow-right')}</button></div>
        ${last ? readerEnding(story, node, activeIds, job, missingConnection) : ''}
      </div><aside class="reader-aside"><div class="aside-cover">${cover || scene ? `<img src="${escapeHTML(cover || scene)}" alt="《${escapeHTML(story.title)}》的封面">` : `<span class="aside-cover-placeholder">${icon('book-open')}</span>`}<span class="aside-cover-icon">${icon('bookmark')}</span></div><span class="eyebrow eyebrow-quiet aside-label">A STORY IN PROGRESS</span><h2>${escapeHTML(node.title)}</h2><p>${escapeHTML(node.memory)}</p><div class="aside-rule"></div><div class="aside-stat"><span>已读小节</span><strong>${story.visited?.length || 1}</strong></div><div class="aside-stat"><span>可选路线</span><strong>${activeIds.length ? activeIds.length : node.ending ? '终章' : '3'}</strong></div><button class="aside-action" type="button" data-action="story-history">${icon('git-branch')} 查看完整阅读足迹 ${icon('arrow-right')}</button></aside></div>
      ${job?.status === 'pending' ? `<div class="wrap job-banner"><span class="job-spinner">${icon('loader-circle')}</span><span><strong>${escapeHTML(job.label || '正在为故事写下下一页')}</strong><small>准备好后，内容会自动出现在这里。</small></span>${button('取消', 'cancel-job', { icon: 'x', secondary: true })}</div>` : ''}</section>`
}

function readerEnding(story, node, ids, job, missingConnection) {
  if (job?.status === 'failed' || job?.status === 'canceled') return `<div class="ending-panel"><span class="eyebrow eyebrow-quiet">这一页暂时停在这里</span><p>${escapeHTML(job.error || '生成未能完成。已保存的故事进度仍然安全。')}</p>${button('再试一次', 'generate', { icon: 'refresh-cw', primary: true })}</div>`
  if (node.ending) return `<div class="ending-panel ending-complete"><span class="eyebrow eyebrow-quiet">THE END · 暂时的句点</span><h2>每个故事都在这里，留下了回声。</h2><p>回到之前读过的小节，试试另一条不同的路。</p>${button('查看其他路线', 'story-history', { icon: 'git-branch', secondary: true })}</div>`
  if (ids.length) return `<div class="choices-panel"><span class="eyebrow eyebrow-quiet">WHAT HAPPENS NEXT?</span><h2>接下来，你想怎么做？</h2><div class="choices-list">${ids.map((id, index) => `<button class="choice-card" type="button" data-action="choose" data-value="${index}"><span class="choice-index">0${index + 1}</span><span class="choice-copy"><strong>${escapeHTML(node.choices[index])}</strong><span>继续走上这条故事线</span></span>${icon('arrow-right')}</button>`).join('')}</div></div>`
  if (missingConnection) return `<div class="ending-panel"><span class="eyebrow eyebrow-quiet">一页，等你亲手写下</span><p>下一章将根据已连接的文本服务和你刚刚的选择继续展开。</p><a class="button button-secondary" href="#settings">${icon('settings-2')} 前往 API 设置</a></div>`
  return `<div class="ending-panel"><span class="eyebrow eyebrow-quiet">WHAT HAPPENS NEXT?</span><h2>故事可以往三个方向发展。</h2><p>使用当前章节的设定和前情，为三个选项分别创作下一小节。</p><form id="generate-form" class="generate-form"><label class="form-field">想让下一章多一点什么？<textarea name="note" rows="3" maxlength="800" placeholder="比如：让她主动提起那封未寄出的信。留意场景里正在融化的冰。"></textarea></label><button class="button button-primary" type="submit">${icon('sparkles')} 续写三个方向</button></form><div class="generation-disclosure">${icon('info')} 仅当你主动续写时，才会向已配置的文本 API 发出请求。</div></div>`
}

function renderHistory(stories = app.historyStories) {
  if (!stories) return `<section class="wrap loading"><span class="icon" data-icon="loader-circle" aria-hidden="true"></span><p>${escapeHTML(app.collectionError || '正在整理你的阅读足迹……')}</p>${app.collectionError ? button('重新加载', 'retry-collection', { icon: 'refresh-cw' }) : ''}</section>`
  const records = stories.filter(story => !app.storyHistory || story.id === app.storyHistory)
    .map(story => ({ story, nodes: story.visited || [] })).filter(entry => entry.nodes.length)
  return `<section class="page-hero page-hero-quiet"><div class="wrap page-heading">${app.storyHistory ? `<a class="breadcrumb" href="#history" data-action="all-history">${icon('arrow-left')} 查看全部足迹</a>` : ''}<span class="eyebrow eyebrow-quiet">EVERY CHOICE LEAVES A TRACE</span><h1>你走过的每一条路。</h1><p>回到之前读过的章节，看看另一个选择通往哪里。</p></div></section><section class="wrap history-list">${records.length ? records.map(({ story, nodes }) => `<section class="history-story"><div class="history-story-heading"><img src="${escapeHTML(story.cover || artworkFallback(story))}" alt="" loading="lazy"><div><span class="eyebrow eyebrow-quiet">${escapeHTML(story.genre)} &nbsp;·&nbsp; ${nodes.length} 段阅读</span><h2>${escapeHTML(story.title)}</h2><p>${escapeHTML(story.description)}</p></div><a class="button button-secondary" href="#reader/${encodeURIComponent(story.id)}">继续阅读 ${icon('arrow-right')}</a></div><div class="timeline">${nodes.map((node, index) => `<div class="timeline-item"><span class="timeline-rail"><span class="timeline-dot"></span></span><button class="timeline-entry" type="button" data-action="jump" data-story="${escapeHTML(story.id)}" data-node="${escapeHTML(node.id)}"><span class="timeline-index">${String(nodes.length - index).padStart(2, '0')}</span><span class="timeline-copy"><strong>${escapeHTML(node.title)}</strong><span>${node.via ? `因为你选择了「${escapeHTML(node.via)}」` : '故事从这里启程'}</span></span>${icon('arrow-right')}</button></div>`).join('')}</div></section>`).join('') : `<div class="empty-state">${icon('history')}<h2>故事还没有留下足迹。</h2><p>读完一页，足迹便会留在这里。现在就挑一本故事开始。</p><a class="button button-primary" href="#library">挑一本故事 ${icon('arrow-right')}</a></div>`}</section>`
}

function renderArt(stories = app.artStories) {
  if (!stories) return `<section class="wrap loading"><span class="icon" data-icon="loader-circle" aria-hidden="true"></span><p>${escapeHTML(app.collectionError || '正在整理故事画廊……')}</p>${app.collectionError ? button('重新加载', 'retry-collection', { icon: 'refresh-cw' }) : ''}</section>`
  const illustrated = stories.filter(story => story.cover || story.art?.assets?.length || story.generated)
  return `<section class="page-hero page-hero-quiet"><div class="wrap page-heading"><span class="eyebrow eyebrow-quiet">THE WORLD BETWEEN THE WORDS</span><h1>故事，也有自己的光。</h1><p>收藏每一处场景，每一张封面。打开故事，为画面选择自己的主人公。</p></div></section><section class="wrap art-library">${illustrated.length ? illustrated.map(story => `<section class="art-story"><div class="art-story-heading"><div><span class="eyebrow eyebrow-quiet">${escapeHTML(story.genre)} &nbsp;·&nbsp; ${(story.art?.assets?.length || 0) + (story.cover ? 1 : 0)} 张画面</span><h2>${escapeHTML(story.title)}</h2></div><a href="#reader/${encodeURIComponent(story.id)}" class="text-link">${story.demo ? '阅读故事' : '制作画面'} ${icon('arrow-right')}</a></div><a class="art-cover-card" href="#reader/${encodeURIComponent(story.id)}"><img src="${escapeHTML(story.cover || artworkFallback(story))}" alt="《${escapeHTML(story.title)}》的封面" loading="lazy"><span class="art-cover-overlay"><span class="eyebrow">COVER STORY</span><strong>${escapeHTML(story.description || story.title)}</strong><span>${icon('arrow-up-right')} 查看故事里的画面</span></span></a>
      ${(story.art?.assets?.length ?? 0) ? `<div class="art-grid">${story.art.assets.map(id => { const bundle = story.bundles?.find(item => item.id === id); return bundle ? `<button class="art-tile" type="button" data-action="story-art" data-story="${escapeHTML(story.id)}"><img src="/api/media/${encodeURIComponent(id)}/0" alt="${escapeHTML(bundle.label)}" loading="lazy"><span>${escapeHTML(bundle.label || (bundle.shape === 'scene' ? '场景' : '角色'))}</span></button>` : '' }).join('')}</div>` : `<p class="art-nudge">${story.demo ? '试玩画面来自本地示例。' : '为这个故事制作专属封面、场景或人物立绘。'}</p>`}</section>`).join('') : `<div class="empty-state">${icon('images')}<h2>你的第一张故事插画还没诞生。</h2><p>从一个故事出发，为它画下场景、封面和人物。</p><a class="button button-primary" href="#new">创建一个故事 ${icon('arrow-right')}</a></div>`}</section>`
}

function renderStoryArt(story) {
  const ready = app.state.profiles.some(profile => profile.kind === 'image' && profile.ready)
  const job = story.job
  const bundles = story.bundles || []
  return `<section class="page-hero page-hero-quiet"><div class="wrap page-heading"><a class="breadcrumb" href="#reader/${encodeURIComponent(story.id)}">${icon('arrow-left')} 返回《${escapeHTML(story.title)}》</a><span class="eyebrow eyebrow-quiet">DRAWING THE WORLD</span><h1>让想象有一个画面。</h1><p>${escapeHTML(story.title)} · 你制作的插画会保存在这本故事的本地存档里。</p></div></section>
    <section class="wrap art-workspace"><div class="art-quick-create"><div class="section-heading"><div><span class="eyebrow eyebrow-quiet">ILLUSTRATION STUDIO</span><h2>为故事添加新画面。</h2></div><span class="art-connection">${icon(ready ? 'circle-check' : 'circle-alert')} ${ready ? '生图 API 已连接' : '需先连接生图 API'}</span></div><div class="art-actions">${button('制作故事封面', 'generate-art', { value: 'cover', primary: true, icon: 'image', disabled: !ready || job?.status === 'pending' })}${story.node ? button('绘制当前场景', 'generate-art', { value: 'scene', secondary: true, icon: 'landmark', disabled: !ready || job?.status === 'pending' }) : ''}${story.characters.length ? button('制作角色表情集', 'generate-art', { value: 'sheet', secondary: true, icon: 'users-round', disabled: !ready || job?.status === 'pending' }) : ''}<a class="text-link art-setup-link" href="#settings">${ready ? '画面风格与 API' : '先配置生图服务'} ${icon('arrow-right')}</a></div>${!ready ? `<p class="art-helper">${icon('info')} 绘制按钮在 API 设置后启用。点击按钮前不会调用任何服务。</p>` : `<label class="form-field art-prompt-field">创作说明<span class="field-optional">选填，最多 800 字</span><textarea id="art-note" rows="2" maxlength="800" placeholder="例：雨刚停下，远处的路灯开始亮起。维持柔和、安静的色调。">${escapeHTML(app.artNote)}</textarea></label>`}${job?.status === 'pending' ? `<div class="job-banner art-job-banner"><span class="job-spinner">${icon('loader-circle')}</span><span><strong>${escapeHTML(job.label)}</strong><small>画面准备好后会自动显示。</small></span>${button('取消', 'cancel-job', { icon: 'x', secondary: true })}</div>` : ''}</div>
      ${story.cover ? `<figure class="art-cover-preview"><img src="${escapeHTML(story.cover)}" alt="《${escapeHTML(story.title)}》当前封面"><figcaption>当前封面</figcaption></figure>` : ''}
      <div class="art-collection-heading"><div><span class="eyebrow eyebrow-quiet">YOUR ILLUSTRATIONS</span><h2>这本故事的画面<span class="heading-count">${bundles.length}</span></h2></div><button class="text-link-button" type="button" data-action="export-story">${icon('download')} 导出故事与插画</button></div>
      ${bundles.length ? `<div class="art-collection">${bundles.map(bundle => bundle.shape === 'sheet' ? renderSheet(story, bundle) : `<article class="art-asset-card"><img src="/api/media/${encodeURIComponent(bundle.id)}/0" alt="${escapeHTML(bundle.label)}" loading="lazy"><div class="art-asset-copy"><span class="eyebrow eyebrow-quiet">${bundle.shape === 'scene' ? 'SCENE' : 'ILLUSTRATION'}</span><strong>${escapeHTML(bundle.label || '未命名插画')}</strong><div class="asset-actions">${bundle.shape === 'cover' ? button(story.cover === `/api/media/${bundle.id}/0` ? '当前封面' : '设为封面', 'assign-art', { value: `${bundle.id}|cover`, secondary: true }) : button('设为当前场景', 'assign-art', { value: `${bundle.id}|${story.node?.id || ''}`, secondary: true, disabled: !story.node })}<a href="/api/media/${encodeURIComponent(bundle.id)}/0?download=1" class="asset-download" aria-label="下载${escapeHTML(bundle.label)}">${icon('download')}</a></div></div></article>`).join('')}</div>` : `<div class="art-empty">${icon('image')}<span>你的第一幅故事画面，会显示在这里。</span></div>`}</div></section>`
}

function renderSheet(story, bundle) {
  const characters = story.characters.filter(person => bundle.target !== 'cast' && person.name === bundle.label)
  const selectedCharacter = characters[0] || story.characters[0]
  return `<article class="sheet-card"><div class="sheet-cover"><img src="/api/media/${encodeURIComponent(bundle.id)}/0" alt="${escapeHTML(bundle.label)} 的立绘总览" loading="lazy"><span>九宫格 · ${escapeHTML(bundle.label)}</span></div><div class="sheet-content"><span class="eyebrow eyebrow-quiet">CHARACTER ART</span><strong>${escapeHTML(bundle.label || '角色立绘')}</strong><p>选择一格设为 ${selectedCharacter ? `「${escapeHTML(selectedCharacter.name)}」` : '故事当前画面的'} 角色。</p><div class="sheet-tiles">${bundle.labels.map((label, index) => `<button type="button" class="sheet-tile${selectedCharacter?.name && story.art.portraits?.[`person:${selectedCharacter.name}`]?.id === bundle.id && story.art.portraits?.[`person:${selectedCharacter.name}`]?.tile === index + 1 ? ' is-selected' : ''}" data-action="assign-sheet" data-value="${escapeHTML(bundle.id)}|${index + 1}|${escapeHTML(selectedCharacter?.name || '')}" aria-label="为${escapeHTML(selectedCharacter?.name || '角色')}选择${escapeHTML(label)}表情"><img src="/api/media/${encodeURIComponent(bundle.id)}/${index + 1}" alt="${escapeHTML(label)}" loading="lazy"><span>${escapeHTML(label)}</span></button>`).join('')}</div>${!selectedCharacter ? '<a href="#reader/' + encodeURIComponent(story.id) + '" class="asset-download">先给故事添加角色</a>' : ''}</div></article>`
}

function renderArchive() {
  return `<section class="page-hero page-hero-quiet"><div class="wrap page-heading"><span class="eyebrow eyebrow-quiet">YOUR STORIES, KEPT CLOSE</span><h1>自己的故事，好好保存。</h1><p>将故事设定、阅读进度和插画打包到本地 JSON 文件，再从备份中恢复。</p></div></section><section class="wrap archive-layout"><article class="archive-card archive-export"><span class="archive-icon">${icon('archive')}</span><span class="eyebrow eyebrow-quiet">LOCAL BACKUP</span><h2>带走整座故事书架。</h2><p>导出全部故事、阅读路线、插画，以及不含 API 密钥的服务商设置。</p><a href="/api/backup" class="button button-primary">${icon('download')} 导出整库备份</a><span class="archive-footnote">仅导出本机保存的内容，不包含服务端以外的文件。</span></article><article class="archive-card archive-import"><span class="archive-icon">${icon('folder-open')}</span><span class="eyebrow eyebrow-quiet">RESTORE A BACKUP</span><h2>把熟悉的故事带回来。</h2><p>上传以前导出的折页备份，选择如何合并故事和是否恢复 API 配置。</p><form id="restore-form"><label class="upload-zone" for="backup-file">${icon('upload')}<strong id="backup-file-label">选择一个 JSON 备份文件</strong><span>最大支持 128 MiB · 故事插画包含在备份内</span><input id="backup-file" name="backup" type="file" accept=".json,application/json" required></label><label class="form-field archive-select-label">已存在相同故事时<select class="browser-default" name="mode"><option value="keep">保留两份故事（推荐）</option><option value="replace">以备份覆盖现有故事</option></select></label><label class="archive-settings-option"><input type="checkbox" name="settings"><span><strong>同时恢复 API 与用量设置</strong><span>API 密钥不会写入备份文件。</span></span></label><button class="button button-primary archive-restore-button" type="submit">${icon('upload')} 恢复备份</button></form></article></section><section class="wrap archive-note">${icon('shield-check')} <span><strong>故事和插画只存放在这台设备上。</strong> 导入与导出会经由本机运行的折页服务完成。</span></section>`
}

function renderSettings() {
  return `<section class="page-hero page-hero-quiet"><div class="wrap page-heading"><span class="eyebrow eyebrow-quiet">YOUR TOOLS, YOUR TERMS</span><h1>在这里，掌握创作方式。</h1><p>配置故事生成、生图、模型和每日用量。</p></div></section><section id="settings-root" class="wrap settings-root"><div class="empty-state settings-loading">${icon('loader-circle')}<h2>正在打开 API 与模型设置</h2><p>设置可独立管理模型、连接方式和预算。</p></div></section>`
}

function renderEditor(story) {
  return `<section class="page-hero page-hero-quiet"><div class="wrap page-heading"><a class="breadcrumb" href="#reader/${encodeURIComponent(story.id)}">${icon('arrow-left')} 返回故事</a><span class="eyebrow eyebrow-quiet">EDIT YOUR STORY</span><h1>故事仍在书写。</h1><p>修改介绍或为世界设定添一点新东西。</p></div></section><section class="wrap editor-wrap"><form id="edit-form" data-story="${escapeHTML(story.id)}" class="composer-form"><label class="form-field">故事标题<input name="title" maxlength="80" required value="${escapeHTML(story.title)}"></label><label class="form-field">一句话简介<textarea name="description" rows="2" maxlength="280">${escapeHTML(story.description)}</textarea></label><label class="form-field">世界与开场<textarea name="premise" rows="5" maxlength="3500" required>${escapeHTML(story.premise)}</textarea></label><label class="form-field">你喜欢的叙事方式<textarea name="preference" rows="3" maxlength="1800">${escapeHTML(story.preference)}</textarea></label><details class="advanced-details"><summary>其他设定</summary><div class="advanced-fields"><label class="form-field">写作要求<textarea name="system" rows="2" maxlength="3600">${escapeHTML(story.system)}</textarea></label><label class="form-field">画面氛围<input name="style" maxlength="300" value="${escapeHTML(story.style)}"></label></div></details><div class="form-footer"><button type="button" class="button button-danger" data-action="delete-story">${icon('trash-2')} 删除故事</button><button class="button button-primary" type="submit">保存设定 ${icon('check')}</button></div></form></section>`
}

function render() {
  if (!app.state) return

  const route = routeOf()
  app.page = route.page
  app.detail = null
  updateChrome(route.page)

  if (route.page === 'reader' || route.page === 'art-story' || route.page === 'edit') {
    const story = storyOf(route.id)
    if (!story) {
      location.hash = '#library'
      return
    }
    app.detail = route.page === 'reader' ? null : story
    const data = story.id === app.currentReaderId ? app.currentReader : null
    if (!data) {
      main.setAttribute('aria-busy', 'true')
      main.innerHTML = `<div class="wrap loading"><span class="icon" data-icon="loader-circle" aria-hidden="true"></span><p>正在打开《${escapeHTML(story.title)}》……</p></div>`
      void openReader(story.id)
      return
    }
    if (route.page === 'art-story') main.innerHTML = renderStoryArt(data)
    else if (route.page === 'edit') main.innerHTML = renderEditor(data)
    else main.innerHTML = renderReader(data)
  } else if (route.page === 'new') main.innerHTML = renderNewStory()
  else if (route.page === 'history') {
    main.innerHTML = renderHistory()
    if (!app.historyStories && !app.collectionError) void loadCollection('history')
  } else if (route.page === 'art') {
    main.innerHTML = renderArt()
    if (!app.artStories && !app.collectionError) void loadCollection('art')
  }
  else if (route.page === 'archive') main.innerHTML = renderArchive()
  else if (route.page === 'settings') main.innerHTML = renderSettings()
  else {
    app.page = 'library'
    main.innerHTML = renderLibrary()
  }

  main.setAttribute('aria-busy', 'false')
  footer.innerHTML = `<div class="wrap footer-inner"><a class="footer-brand" href="#library">${icon('book-open')} 折页</a><span>好故事，不必一次写完。</span><a class="footer-settings" href="#settings">${icon('settings-2')} 本地 API 与创作设置</a></div>`
  initMaterialize()

  if (route.page === 'settings') void mountSettings()
  if (route.page !== 'reader') app.currentReaderId = ''
}

function initMaterialize() {
  const materialize = window.M
  if (!materialize) return
  for (const control of $$('.tooltipped', main)) materialize.Tooltip?.init(control, { enterDelay: 150 })
  for (const select of $$('select.browser-default:not(.initialized)', main)) {
    if (materialize.FormSelect) {
      materialize.FormSelect.init(select)
      select.classList.add('initialized')
    }
  }
}

async function loadState() {
  app.state = await api('/api/state')
  app.historyStories = null
  app.artStories = null
  render()
  return app.state
}

async function refresh() {
  return loadState()
}

async function loadCollection(page) {
  const hash = location.hash
  if (app.collectionLoading === hash) return
  app.collectionLoading = hash
  app.collectionError = ''
  try {
    const stories = await Promise.all(app.state.stories.map(story => api(`/api/stories/${encodeURIComponent(story.id)}`)))
    if (location.hash !== hash) return
    if (page === 'history') app.historyStories = stories
    else app.artStories = stories
  } catch (error) {
    if (location.hash !== hash) return
    app.collectionError = error.message || '暂时无法读取故事。'
  } finally {
    if (location.hash === hash) {
      app.collectionLoading = ''
      render()
    }
  }
}

async function mountSettings() {
  const root = $('#settings-root')
  if (!root) return
  try {
    const settings = await import('./settings.js')
    if (typeof settings.openSettings !== 'function') throw new Error('设置模块需要导出 openSettings 函数。')
    if (routeOf().page !== 'settings') return
    const dialog = await settings.openSettings({ state: app.state, api, refresh })
    app.settingsDialog = dialog
    dialog?.addEventListener('close', () => {
      app.settingsDialog = null
      if (routeOf().page === 'settings') location.hash = app.settingsReturnHash
    }, { once: true })
  } catch (error) {
    if (routeOf().page !== 'settings') return
    root.innerHTML = `<div class="settings-unavailable"><span class="archive-icon">${icon('settings-2')}</span><span class="eyebrow eyebrow-quiet">API SETTINGS</span><h2>设置模块尚未就绪。</h2><p>${escapeHTML(error.message || '无法加载 API 设置。')}</p><a href="#library" class="button button-secondary">返回故事书架</a></div>`
  }
}

async function openReader(id) {
  try {
    const story = await api(`/api/stories/${encodeURIComponent(id)}`)
    app.currentReaderId = id
    app.currentReader = story
    if (routeOf().id === id && ['reader', 'art-story', 'edit'].includes(routeOf().page)) render()
    if (story.job?.status === 'pending') watchJob(id)
  } catch (error) {
    showToast(error.message)
    if (routeOf().id === id) location.hash = '#library'
  }
}

async function showStory(story) {
  app.currentReaderId = story.id
  app.currentReader = story
  if (app.historyStories) app.historyStories = app.historyStories.map(item => item.id === story.id ? story : item)
  if (app.artStories) app.artStories = app.artStories.map(item => item.id === story.id ? story : item)
  const index = app.state.stories.findIndex(item => item.id === story.id)
  if (index !== -1) {
    const summary = app.state.stories[index]
    app.state.stories[index] = { ...summary, title: story.title, genre: story.genre, description: story.description,
      cover: story.cover, playedAt: story.playedAt, updatedAt: story.updatedAt, generated: Boolean(story.root), demo: Boolean(story.demo) }
  }
  render()
  if (story.job?.status === 'pending') watchJob(story.id)
}

let watchTimer
function watchJob(id) {
  clearTimeout(watchTimer)
  const tick = async () => {
    if (routeOf().id !== id || !['reader', 'art-story'].includes(routeOf().page)) return
    try {
      const story = await api(`/api/stories/${encodeURIComponent(id)}`)
      app.currentReader = story
      app.currentReaderId = id
      render()
      if (story.job?.status === 'pending') watchTimer = setTimeout(tick, 1400)
      else if (story.job?.status === 'complete') showToast('新的一頁已經寫好。')
      else if (story.job?.error) showToast(story.job.error)
    } catch (error) {
      showToast(error.message)
    }
  }
  watchTimer = setTimeout(tick, 1400)
}

function showToast(message) {
  toastElement.textContent = message
  toastElement.hidden = false
  clearTimeout(app.toastTimer)
  app.toastTimer = setTimeout(() => { toastElement.hidden = true }, 3800)
}

function confirmAction({ title, message, confirm, storyId }) {
  dialogElement.innerHTML = `<div class="dialog-heading"><button type="button" class="dialog-close" data-action="close-dialog" aria-label="關閉">${icon('x')}</button><span class="eyebrow eyebrow-quiet">PLEASE CONFIRM</span><h2 id="dialog-title">${escapeHTML(title)}</h2><p>${escapeHTML(message)}</p></div><div class="dialog-actions"><button type="button" class="button button-secondary" data-action="close-dialog">再想一下</button><button type="button" class="button button-danger" data-action="${escapeHTML(confirm)}" data-story="${escapeHTML(storyId)}">確認</button></div>`
  dialogElement.showModal()
}

function parseCharacters(value) {
  return value.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 12).map(line => {
    const [name = '', look = '', personality = '', info = ''] = line.split('｜').map(part => part.trim())
    return { name, look, personality, info }
  }).filter(character => character.name)
}

function openSeed(index) {
  const starter = starters[index]
  if (!starter) return
  location.hash = '#new'
  requestAnimationFrame(() => {
    const form = $('#story-form')
    if (!form) return
    for (const [name, value] of Object.entries(starter)) {
      const field = form.elements.namedItem(name)
      if (field) field.value = value
    }
    $('summary', form.closest('.composer-wrap'))?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    showToast(`「${starter.name}」已填入故事設想。`)
  })
}

async function createStory(form) {
  const formData = new FormData(form)
  const story = await api('/api/stories', {
    title: formData.get('title'), genre: formData.get('genre'), description: formData.get('description'),
    premise: formData.get('premise'), preference: formData.get('preference'), system: formData.get('system'),
    style: formData.get('style'), characters: parseCharacters(formData.get('characters')),
  })
  app.state = await api('/api/state')
  app.historyStories = null
  app.artStories = null
  showToast('故事已保存到本机。来写下第一章吧。')
  location.hash = `#reader/${encodeURIComponent(story.id)}`
  await showStory(story)
}

async function saveStory(form) {
  const id = form.dataset.story
  const original = app.currentReader
  if (!original) return
  const formData = new FormData(form)
  const details = {
    ...original,
    title: formData.get('title'), description: formData.get('description'), premise: formData.get('premise'),
    preference: formData.get('preference'), system: formData.get('system'), style: formData.get('style'),
  }
  const story = await api(`/api/stories/${encodeURIComponent(id)}`, details, 'PUT')
  app.state = await api('/api/state')
  app.historyStories = null
  app.artStories = null
  showToast('故事設定已保存。')
  location.hash = `#reader/${encodeURIComponent(id)}`
  await showStory(story)
}

async function moveReader(action, details = {}) {
  const story = app.currentReader
  if (!story) return
  const result = await api(`/api/stories/${encodeURIComponent(story.id)}/move`, { action, node: story.node?.id, ...details })
  await showStory(result)
}

function startGeneration(note) {
  const story = app.currentReader
  if (!story) return
  api(`/api/stories/${encodeURIComponent(story.id)}/generate`, { note })
    .then(async result => {
      if (result.reused) {
        await openReader(story.id)
        showToast('已打开之前写好的这条路线。')
      } else {
        await openReader(story.id)
        showToast('正在写下新的故事章节。')
      }
    })
    .catch(error => showToast(error.message))
}

async function generateArtwork(shape) {
  const story = app.currentReader
  if (!story) return
  const note = $('#art-note')?.value || ''
  app.artNote = note
  const result = await api(`/api/stories/${encodeURIComponent(story.id)}/image`, {
    shape, node: story.node?.id || '', note,
  })
  if (result.reused) {
    await openReader(story.id)
    location.hash = `#art-story/${encodeURIComponent(story.id)}`
    showToast('已为故事选用之前制作的画面。')
    return
  }
  await openReader(story.id)
  location.hash = `#art-story/${encodeURIComponent(story.id)}`
  showToast('正在为故事准备画面。')
}

async function restoreBackup(form) {
  const file = form.elements.backup.files[0]
  if (!file) throw new Error('请先选择一个备份文件。')
  if (file.size > 128 * 1024 * 1024) throw new Error('备份大于 128 MiB，无法恢复。')
  const data = JSON.parse(await file.text())
  if (data.format !== 'zheye' || data.version !== 1 || !Array.isArray(data.stories)) throw new Error('这不是有效的折页备份。')
  const params = new URLSearchParams({ mode: form.elements.mode.value })
  if (form.elements.settings.checked) params.set('settings', '1')
  const result = await api(`/api/backup?${params}`, data, 'POST')
  app.state = await api('/api/state')
  app.historyStories = null
  app.artStories = null
  location.hash = '#library'
  render()
  showToast(`已恢复 ${result.count} 个故事。`)
}

async function performAction(target) {
  const action = target.dataset.action
  const story = target.dataset.story ? storyOf(target.dataset.story) : app.currentReader

  if (action === 'template') return openSeed(Number(target.dataset.value))
  if (action === 'genre') {
    app.genre = target.dataset.value
    return render()
  }
  if (action === 'clear-search') {
    app.genre = '全部'
    app.search = ''
    return render()
  }
  if (action === 'close-dialog') return dialogElement.close()
  if (action === 'retry-state') return loadState().catch(error => showToast(error.message))
  if (action === 'retry-collection') {
    app.collectionError = ''
    app.collectionLoading = ''
    if (app.page === 'history') app.historyStories = null
    else app.artStories = null
    return render()
  }
  if (action === 'all-history') {
    app.storyHistory = ''
    return render()
  }
  if (action === 'delete-story') {
    if (!story) return
    return confirmAction({ title: '要从故事书架移除这本故事吗？', message: '此操作会删除故事设定、阅读路线与故事专属插画，无法撤销。', confirm: 'confirm-delete-story', storyId: story.id })
  }
  if (action === 'confirm-delete-story') {
    const id = target.dataset.story
    await api(`/api/stories/${encodeURIComponent(id)}`, {}, 'DELETE')
    dialogElement.close()
    app.currentReaderId = ''
    app.state = await api('/api/state')
    app.historyStories = null
    app.artStories = null
    location.hash = '#library'
    render()
    return showToast('故事和它的路线已从本机移除。')
  }
  if (action === 'edit-story' && story) return location.assign(`#edit/${encodeURIComponent(story.id)}`)
  if (action === 'panel') return moveReader('panel', { position: Number(story.node.position) + Number(target.dataset.value) })
  if (action === 'choose') return moveReader('child', { index: Number(target.dataset.value), node: story.node.id })
  if (action === 'jump') {
    const id = target.dataset.story
    const result = await api(`/api/stories/${encodeURIComponent(id)}/move`, { action: 'jump', node: target.dataset.node })
    app.state = await api('/api/state')
    app.historyStories = null
    app.artStories = null
    app.currentReaderId = id
    app.currentReader = result
    location.hash = `#reader/${encodeURIComponent(id)}`
    return render()
  }
  if (action === 'story-history') {
    app.storyHistory = story?.id
    return location.assign('#history')
  }
  if (action === 'story-art') {
    if (!story) return
    app.artNote = ''
    app.currentReaderId = story.id
    app.currentReader = await api(`/api/stories/${encodeURIComponent(story.id)}`)
    return location.assign(`#art-story/${encodeURIComponent(story.id)}`)
  }
  if (action === 'generate') {
    const note = $('#generate-form textarea')?.value || ''
    return startGeneration(note)
  }
  if (action === 'generate-art') return generateArtwork(target.dataset.value)
  if (action === 'cancel-job') {
    if (story?.job?.id) await api(`/api/stories/${encodeURIComponent(story.id)}/cancel`, { id: story.job.id })
    return openReader(story.id)
  }
  if (action === 'assign-art') {
    const [id, targetId] = target.dataset.value.split('|')
    const bundle = story.bundles?.find(item => item.id === id)
    if (!bundle) return showToast('找不到这幅画面。')
    if (bundle.shape === 'scene' && targetId) {
      const result = await api(`/api/stories/${encodeURIComponent(story.id)}/art`, { id, node: targetId })
      return showStory(result)
    }
    const result = await api(`/api/stories/${encodeURIComponent(story.id)}/art`, { id })
    return showStory(result)
  }
  if (action === 'assign-sheet') {
    const [id, tile, character] = target.dataset.value.split('|')
    const result = await api(`/api/stories/${encodeURIComponent(story.id)}/art`, { id, tile: Number(tile), character })
    return showStory(result)
  }
  if (action === 'export-story') {
    const id = story?.id || target.dataset.story
    if (!id) return
    const link = document.createElement('a')
    link.href = `/api/stories/${encodeURIComponent(id)}/backup`
    link.download = `zheye-${id}.json`
    link.click()
    return
  }
}

document.addEventListener('click', event => {
  const actionTarget = event.target.closest('[data-action]')
  if (actionTarget) {
    event.preventDefault()
    if (actionTarget.disabled) return
    void Promise.resolve(performAction(actionTarget)).catch(error => showToast(error.message || '无法完成此操作。'))
    return
  }

  const anchor = event.target.closest('a[href^="#"]')
  if (anchor) {
    if (anchor.hash === '#settings' && routeOf().page !== 'settings') app.settingsReturnHash = location.hash || '#library'
    if (anchor.dataset.nav === 'history') {
      app.storyHistory = ''
      if (routeOf().page === 'history') render()
    }
    clearTimeout(watchTimer)
  }
})

document.addEventListener('input', event => {
  if (event.target.id !== 'story-search') return
  const position = event.target.selectionStart
  app.search = event.target.value
  render()
  const field = $('#story-search')
  field?.focus()
  field?.setSelectionRange(position, position)
})

document.addEventListener('change', event => {
  if (event.target.id === 'backup-file') $('#backup-file-label').textContent = event.target.files[0]?.name || '选择一个 JSON 备份文件'
})

document.addEventListener('submit', event => {
  const form = event.target
  if (!['story-form', 'edit-form', 'generate-form', 'restore-form'].includes(form.id)) return
  event.preventDefault()
  if (!form.reportValidity()) return
  const submit = $('button[type="submit"]', form)
  if (submit) submit.disabled = true
  const operation = form.id === 'story-form' ? createStory(form)
    : form.id === 'edit-form' ? saveStory(form)
      : form.id === 'restore-form' ? restoreBackup(form)
        : Promise.resolve(startGeneration(new FormData(form).get('note') || ''))
  Promise.resolve(operation).catch(error => showToast(error.message || '無法完成此操作。')).finally(() => {
    if (submit?.isConnected) submit.disabled = false
  })
})

document.addEventListener('click', event => {
  if (event.target.closest('#theme')) {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    localStorage.setItem('zheye-theme', next)
    updateChrome(app.page)
  }
})

document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest('input, textarea, select') || dialogElement.open) return
  if (app.page !== 'reader' || !app.currentReader?.node || app.currentReader?.job?.status === 'pending') return
  if (event.key === 'ArrowLeft' && app.currentReader.node.position > 0) void moveReader('panel', { position: app.currentReader.node.position - 1 })
  if (event.key === 'ArrowRight' && app.currentReader.node.position < app.currentReader.node.panels.length - 1) void moveReader('panel', { position: app.currentReader.node.position + 1 })
})

window.addEventListener('hashchange', () => {
  clearTimeout(watchTimer)
  const route = routeOf()
  if (route.page !== 'settings' && app.settingsDialog?.open) app.settingsDialog.close()
  const needsStory = ['reader', 'edit', 'art-story'].includes(route.page)
  if (needsStory && app.currentReaderId !== route.id) {
    main.setAttribute('aria-busy', 'true')
    main.innerHTML = `<div class="wrap loading"><span class="icon" data-icon="loader-circle" aria-hidden="true"></span><p>正在翻开这一页……</p></div>`
    void openReader(route.id)
    return
  }
  render()
})

document.documentElement.dataset.theme = localStorage.getItem('zheye-theme') === 'dark' ? 'dark' : 'light'
updateChrome('library')

try {
  await loadState()
} catch (error) {
  main.setAttribute('aria-busy', 'false')
  main.innerHTML = `<section class="wrap connection-error"><span class="archive-icon">${icon('cloud-off')}</span><span class="eyebrow eyebrow-quiet">本机故事库</span><h1>暂时无法打开故事书架。</h1><p>${escapeHTML(error.message)}<br>请确认折页本机服务正在运行，然后重新加载页面。</p><button class="button button-primary" type="button" data-action="retry-state">${icon('refresh-cw')} 再试一次</button></section>`
}
