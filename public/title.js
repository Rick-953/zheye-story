const shelfTabs = [['all', '全部'], ['played', '玩过的'], ['generated', '已生成']]
const coverPreference = 'zheye-shelf-cover'
let hostedCover = 'landscape'

function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
}

const icon = name => `<img class="game-icon" src="./icons/${name}.svg" alt="">`
const readerHref = story => `#reader/${encodeURIComponent(story.id)}`
const hasPlayed = story => Number.isFinite(Date.parse(story.playedAt))

export function renderTitle(state) {
  const lastPlayed = state.stories.filter(hasPlayed)
    .sort((first, second) => Date.parse(second.playedAt) - Date.parse(first.playedAt))[0]
  const demo = state.stories.find(story => story.demo && story.id === 'demo-coast') || state.stories.find(story => story.demo)

  return `<section class="title-screen" aria-labelledby="title-logo">
    <div class="title-copy">
      <h1 id="title-logo" class="title-logo">折页</h1>
      <p class="title-prologue">末班车还没到，十年前的信先到了。<br>写下世界与角色，让 AI 把相遇画成你的故事。</p>
      <div class="title-menu" role="group" aria-label="游戏菜单">
        <a class="btn waves-effect waves-classic waves-light title-command title-start" href="#new">${icon('play')}开始游戏${icon('arrow-right')}</a>
        <a class="btn waves-effect waves-classic title-command" href="#library">${icon('library')}故事库</a>
        ${lastPlayed
          ? `<a class="btn waves-effect waves-classic title-command" href="${readerHref(lastPlayed)}" aria-describedby="title-progress">${icon('history')}加载上次进度</a>`
          : `<button class="btn title-command" type="button" aria-describedby="title-progress" disabled>${icon('history')}加载上次进度</button>`}
      </div>
      <p id="title-progress" class="title-progress">${lastPlayed ? `上次游玩 · 《${escapeHTML(lastPlayed.title)}》` : '暂无游玩进度'}</p>
      ${demo ? `<a class="title-demo" href="${readerHref(demo)}">试玩《${escapeHTML(demo.title)}》${state.hosted ? '' : '<span>无需 API 密钥</span>'}${icon('arrow-right')}</a>` : ''}
      ${state.hosted ? '' : `<p class="title-rpass"><a href="https://rai.rick.sarl/?app=galgame" target="_blank" rel="noopener noreferrer">使用 RPass 登录</a><span>本机与 RPass 故事库独立，可用备份手动迁移。</span></p>`}
    </div>
  </section>`
}

function storyCard(story) {
  const title = escapeHTML(story.title)
  const description = escapeHTML(story.description || story.genre || '')
  const storyCover = story.cover ? `<img class="shelf-art" src="${escapeHTML(story.cover)}" alt="" loading="lazy" decoding="async">` : icon('book-open')
  return `<a class="card hoverable waves-effect waves-classic shelf-card shelf-story" href="${readerHref(story)}"${hasPlayed(story) ? ' data-played' : ''}${story.generated ? ' data-generated' : ''}>
    <div class="card-image shelf-cover">${storyCover}</div>
    <div class="card-content"><h2 class="card-title">${title}</h2>${description ? `<p>${description}</p>` : ''}</div>
  </a>`
}

export function renderShelf(state) {
  const [firstStory, ...otherStories] = state.stories
  const cover = state.hosted ? hostedCover : globalThis.window?.localStorage.getItem(coverPreference)
  const portrait = cover === 'portrait'

  return `<section class="game-shelf" aria-labelledby="shelf-title" data-cover="${portrait ? 'portrait' : 'landscape'}">
    <div class="shelf-heading">
      <h1 id="shelf-title">故事库</h1>
      <div class="shelf-shortcuts">
        <a class="btn-flat waves-effect waves-classic" href="#history">足迹</a>
        <a class="btn-flat waves-effect waves-classic" href="#art">插画</a>
        <a class="btn-flat waves-effect waves-classic" href="#archive">备份</a>
      </div>
    </div>
    <div class="shelf-toolbar">
      <div class="shelf-tabs" role="tablist" aria-label="筛选故事">
        ${shelfTabs.map(([filter, label], index) => `<button class="btn-flat waves-effect waves-classic shelf-tab" id="shelf-tab-${filter}" type="button" role="tab" aria-controls="shelf-panel" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-shelf-tab="${filter}">${label}</button>`).join('')}
      </div>
      <label class="shelf-format"><span>封面</span><select class="browser-default" data-shelf-cover aria-label="封面比例">
        <option value="landscape"${portrait ? '' : ' selected'}>横版 4:3</option>
        <option value="portrait"${portrait ? ' selected' : ''}>竖版 3:4</option>
      </select></label>
    </div>
    <div id="shelf-panel" role="tabpanel" aria-labelledby="shelf-tab-all">
      <p class="shelf-empty"${firstStory ? ' hidden' : ''}>这里还没有故事。</p>
      <div class="shelf-grid">
        ${firstStory ? storyCard(firstStory) : ''}
        <a class="card hoverable waves-effect waves-classic shelf-card shelf-create" href="#new">
          <div class="card-image shelf-cover">${icon('plus')}</div>
          <div class="card-content"><h2 class="card-title">新建</h2><p>写下人物与开场</p></div>
        </a>
        ${otherStories.map(storyCard).join('')}
      </div>
    </div>
  </section>`
}

function selectShelfTab(tab) {
  const shelf = tab.closest('.game-shelf')
  for (const candidate of shelf.querySelectorAll('[data-shelf-tab]')) {
    candidate.setAttribute('aria-selected', candidate === tab)
    candidate.tabIndex = candidate === tab ? 0 : -1
  }
  const panel = shelf.querySelector('#shelf-panel')
  panel.setAttribute('aria-labelledby', tab.id)
  const filter = tab.dataset.shelfTab
  let firstVisible
  for (const card of panel.querySelectorAll('.shelf-story')) {
    card.hidden = filter !== 'all' && !Object.hasOwn(card.dataset, filter)
    if (!card.hidden) firstVisible ??= card
  }
  const create = panel.querySelector('.shelf-create')
  if (firstVisible) firstVisible.after(create)
  else create.parentElement.prepend(create)
  panel.querySelector('.shelf-empty').hidden = Boolean(firstVisible)
}

globalThis.document?.addEventListener('click', event => {
  const tab = event.target.closest('[data-shelf-tab]')
  if (tab) selectShelfTab(tab)
  if (event.target.closest('.game-skip')) {
    event.preventDefault()
    document.getElementById('main').focus()
  }
})

globalThis.document?.addEventListener('keydown', event => {
  const tab = event.target.closest('[data-shelf-tab]')
  if (!tab || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
  const tabs = [...tab.parentElement.children]
  const current = tabs.indexOf(tab)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
    : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
  event.preventDefault()
  selectShelfTab(tabs[next])
  tabs[next].focus()
})

globalThis.document?.addEventListener('change', event => {
  if (!event.target.matches('[data-shelf-cover]')) return
  const { value } = event.target
  event.target.closest('.game-shelf').dataset.cover = value
  if (document.documentElement.hasAttribute('data-hosted')) hostedCover = value
  else localStorage.setItem(coverPreference, value)
})
