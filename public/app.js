import { renderTitle, renderShelf } from './title.js'
import { createReader } from './reader.js'
import { gameBasePath, missingStageArt } from './game-art.js'
import { openSettings } from './settings.js'

const main = document.querySelector('#main')
const snack = document.querySelector('#toast')
const theme = document.querySelector('#theme')
const root = document.documentElement
const hostedMount = gameBasePath.endsWith('/galgame')
root.toggleAttribute('data-hosted', hostedMount)
const idPath = (id, action = '') => `/api/stories/${encodeURIComponent(id)}${action ? `/${action}` : ''}`
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const icon = (name, className = '') => `<span class="icon ${escapeHTML(className)}" data-icon="${escapeHTML(name)}" aria-hidden="true"></span>`
const app = { state: null, story: null, draft: null, epoch: 0, active: '', settingsReturn: '#home', readerBeforeSettings: null, dialog: null, timer: 0 }
const text = escapeHTML
const routesWithStory = ['reader', 'art-story', 'edit']
const settingsPages = ['settings', 'archive']
const isReady = kind => app.state.profiles.some(profile => profile.id === app.state.settings[`${kind}Id`] && profile.ready)
const jobsInArt = new Set()
const autoAttempt = new Map()
const sleep = delay => new Promise(resolve => setTimeout(resolve, delay))

document.addEventListener('pointerdown', event => {
  if (hostedMount) return
  const surface = event.target.closest('.waves-effect, .gal-control, .settings-button, [role="tab"], .settings-text-button')
  if (!surface || surface.disabled || event.button !== 0 || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const { left, top, width, height } = surface.getBoundingClientRect()
  const x = event.clientX - left, y = event.clientY - top
  const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y))
  const wave = document.createElement('span')
  wave.className = 'material-ink'
  wave.style.left = `${x}px`; wave.style.top = `${y}px`
  surface.append(wave)
  wave.animate([{ transform: 'scale(0)', opacity: .27 }, { transform: `scale(${radius})`, opacity: 0 }], { duration: 440, easing: 'ease-out' }).finished.then(() => wave.remove(), () => wave.remove())
}, { passive: true })

async function api(path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(new URL(`.${path}`, import.meta.url), { method, credentials: 'same-origin',
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  if (hostedMount && response.status === 401) throw new Error('RPass 登录已失效，请返回 RAI 重新打开折页。')
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || `请求失败（HTTP ${response.status}）。`)
  return result
}

let snackTimer
function toast(message) {
  if (!message) return
  snack.textContent = message
  snack.hidden = false
  clearTimeout(snackTimer)
  snackTimer = setTimeout(() => { snack.hidden = true }, 4600)
}

function route() {
  const [raw, id = ''] = location.hash.slice(1).split('/')
  return { page: raw || 'home', id }
}
function at(id, page = route().page) { return route().id === id && route().page === page }

function setTheme(mode) {
  root.dataset.theme = mode
  const next = mode === 'dark' ? '浅' : '深'
  theme.title = `切换${next}色模式`
  theme.setAttribute('aria-label', theme.title)
  theme.querySelector('.icon').dataset.icon = mode === 'dark' ? 'sun' : 'moon'
}
const scheme = matchMedia('(prefers-color-scheme: dark)')
let parentTheme, hostedTheme
function syncTheme() {
  const preference = hostedMount ? parentTheme || hostedTheme : localStorage.getItem('zheye-theme')
  setTheme(preference || (scheme.matches ? 'dark' : 'light'))
}

function followRaiTheme() {
  let parentRoot
  try { parentRoot = window.parent.document.documentElement }
  catch { return }
  const tokens = ['--bg-primary', '--bg-secondary', '--bg-tertiary', '--bg-hover', '--text-primary', '--text-secondary',
    '--border-color', '--accent-color', '--accent-hover', '--focus-ring-color', '--input-bg', '--error-color',
    '--radius-sm', '--radius-md', '--radius-lg', '--radius-xl', '--floating-menu-shadow', '--font-sans']
  const sync = () => {
    const mode = parentRoot.dataset.theme
    parentTheme = mode === 'light' || mode === 'dark' ? mode : undefined
    theme.hidden = Boolean(parentTheme)
    const styles = window.parent.getComputedStyle(parentRoot)
    for (const token of tokens) root.style.setProperty(token, parentTheme ? styles.getPropertyValue(token) : '')
    syncTheme()
  }
  new MutationObserver(sync).observe(parentRoot, { attributeFilter: ['data-theme', 'data-font-preference'] })
  sync()
}

syncTheme()
if (hostedMount && window.parent !== window) followRaiTheme()
scheme.addEventListener('change', syncTheme)
theme.addEventListener('click', () => {
  const mode = root.dataset.theme === 'dark' ? 'light' : 'dark'
  if (hostedMount) hostedTheme = mode
  else localStorage.setItem('zheye-theme', mode)
  syncTheme()
})

function button(label, attrs = '', primary = false) {
  return `<button type="button" class="${primary ? 'btn' : 'btn-flat'} waves-effect" ${attrs}>${text(label)}</button>`
}
const back = (url, label) => `<a class="back-link waves-effect" href="${text(url)}">${icon('arrow-left')} ${text(label)}</a>`
const storyLink = story => `#reader/${encodeURIComponent(story.id)}`
function frame(title, content, above = '') {
  return `<section class="work-page">${above}<h1>${text(title)}</h1>${content}</section>`
}

function characterCard(person = {}, player = false) {
  const role = player ? '主角 · 左侧' : '对话角色 · 右侧'
  return `<fieldset class="actor-card" data-side="${player ? 'player' : 'other'}"><legend>${role}</legend>
    <label>姓名<input name="name" maxlength="50" placeholder="${player ? '我' : '角色名'}" value="${text(person.name)}"></label>
    <label>外貌与衣着<input name="look" maxlength="360" placeholder="发型、服装、辨识特征" value="${text(person.look)}"></label>
    <label>性格<input name="personality" maxlength="250" placeholder="说话方式、好恶" value="${text(person.personality)}"></label>
    <label>人物信息<input name="info" maxlength="360" placeholder="身份、来历或与主角的关系" value="${text(person.info)}"></label>
    ${player ? '' : button('移除角色', 'data-do="remove-actor"')}</fieldset>`
}
function storyForm(story, edit = false) {
  const characters = story?.characters || []
  const player = characters.find(person => person.side === 'player')
  const stats = story?.stats || []
  const extras = characters.filter(person => person !== player)
  const sample = app.state.stories.find(item => item.demo)
  const hosted = app.state.hosted === true
  const imageReady = isReady('image')
  return frame(edit ? '游戏设定' : '开始新游戏', `
    ${!edit && !isReady('text') ? `<aside class="setup-note"><strong>${hosted ? 'RPass 文本生成暂未开通' : '先连接你的文本 AI'}</strong><p>${hosted ? '可查看当前的文本和生图服务状态。' : '连接后即可生成开场两节。生图 API 可以一起接入。'}</p><a class="btn waves-effect" href="#settings">${hosted ? '查看 RPass 服务' : '连接 API'}</a>${sample ? `<a class="btn-flat waves-effect" href="${storyLink(sample)}">先玩内置故事</a>` : ''}</aside>` : ''}
    <form class="game-form paper" id="story-form" data-edit="${edit ? 'yes' : 'no'}">
      <label>世界观与开场<textarea name="premise" rows="4" required maxlength="3500" placeholder="雨夜的旧车站会收到未来的信。今晚，值班的人是我……">${text(story?.premise)}</textarea></label>
      <div class="field-pair"><label>游戏名<input name="title" maxlength="80" placeholder="留空时取开场首句" value="${text(story?.title)}"></label>
        <label>题材<select class="browser-default" name="genre">${['恋爱','悬疑','奇幻','科幻','冒险','现实','其他'].map(genre => `<option${genre === story?.genre ? ' selected' : ''}>${genre}</option>`).join('')}</select></label></div>
      <h2>登场人物</h2><div class="actor-list">${characterCard(player || { name: '我' }, true)}${(extras.length ? extras : [{}]).map(person => characterCard(person)).join('')}</div>
      ${button('＋ 添加对话角色', 'data-do="add-actor"')}<label>希望怎样展开？<textarea name="preference" rows="2" maxlength="1800" placeholder="例如慢热恋爱。她嘴上说不在乎，但会记得我说过的小事。">${text(story?.preference)}</textarea></label>
      <details class="game-details"><summary>画风、状态条与系统提示词</summary>
        <label>库里的简介<input name="description" maxlength="280" value="${text(story?.description)}"></label>
        <label>画风<input name="style" maxlength="300" placeholder="夏日动画，蓝色剪影，柔和逆光" value="${text(story?.style)}"></label>
        <label>自定义状态条 <small>每行填写「名称 当前值 最大值」</small><textarea name="stats" rows="2" placeholder="生命 80 100&#10;魔力 20 50">${text(stats.map(stat => `${stat.name} ${stat.value} ${stat.max}`).join('\n'))}</textarea></label>
        <label>自定义系统提示词<textarea name="system" rows="3" maxlength="3600" placeholder="叙事人称、角色行为约束、希望避开的内容……">${text(story?.system)}</textarea></label></details>
      <label class="check-line"><input type="checkbox" name="autoArt" aria-describedby="auto-art-note"${story?.autoArt === true ? ' checked' : ''}${imageReady ? '' : ' disabled'}><span>自动绘制新地点和登场角色</span></label>
      <p class="field-note" id="auto-art-note">开启后，每个新地点生成 1 张背景，每位新登场角色生成 1 张九宫格立绘，已有画面直接复用。${hosted ? '每张新图可能扣点，受折页每日次数上限与 RPass 账户额度限制。' : '每张新图可能产生生图费用，受每日预算限制。'}${imageReady ? '' : hosted ? ' RPass 生图暂未开通。' : '连接生图 API 后可启用。'}</p>
      <div class="form-actions">${edit ? button('删除游戏', 'data-do="delete"') : ''}<button type="submit" class="btn waves-effect waves-light"${!edit && !isReady('text') ? ' disabled' : ''}>${edit ? '保存设定' : '生成开场两节，进入游戏'}</button></div>
    </form>`, back(edit ? storyLink(story) : '#home', edit ? '回到游戏' : '标题画面'))
}

function fieldsOf(form, strict) {
  const data = new FormData(form)
  const details = Object.fromEntries(['title','premise','description','genre','style','preference','system'].map(key => [key, String(data.get(key) || '').trim()]))
  if (strict) details.title ||= details.premise.split(/[。！？\n]/)[0].slice(0, 24) || '未命名的故事'
  details.autoArt = form.elements.autoArt.checked
  details.characters = Array.from(form.querySelectorAll('.actor-card'), card => {
    const person = { side: card.dataset.side }
    for (const field of card.querySelectorAll('input')) person[field.name] = field.value.trim()
    if (person.side === 'player') person.name ||= '我'
    if (strict && !person.name && (person.info || person.look || person.personality)) throw new Error('请给填写了设定的角色起个名字。')
    return person
  }).filter(person => person.name)
  if (strict && new Set(details.characters.map(person => person.name)).size !== details.characters.length) throw new Error('请给每位角色使用不同的名字。')
  details.stats = String(data.get('stats') || '').split('\n').filter(line => line.trim()).map(line => {
    const match = /^(.+?)\s+(\d+)\s+(\d+)\s*$/.exec(line.trim())
    if (!match || Number(match[3]) < 1 || Number(match[2]) > Number(match[3])) {
      if (strict) throw new Error('状态条请填写「名称 当前值 最大值」，当前值不能超过最大值。')
      return null
    }
    return { name: match[1], value: Number(match[2]), max: Number(match[3]) }
  }).filter(Boolean)
  return details
}

function renderArt(story) {
  const busy = story.job?.status === 'pending'
  const ready = isReady('image')
  const media = (id, tile = 0) => `./api/media/${encodeURIComponent(id)}/${tile}`
  return frame('场景与立绘', `<form id="art-form" class="game-form paper">
    <div class="field-pair"><label>绘制模板<select name="kind" class="browser-default"><option value="scene">当前场景 · 横向 4:3</option><option value="expressions">同人九表情</option><option value="poses">同人九姿势</option><option value="outfits">同人九套衣着</option><option value="cast">九位不同角色</option><option value="cover">剧情封面</option></select></label>
    <label>角色<select name="character" class="browser-default">${(story.cast || story.characters).map(person => `<option>${text(person.name)}</option>`).join('')}</select></label></div>
    <label>画面要求<textarea name="note" rows="2" maxlength="800" placeholder="需要新的画法时，在这里填写。相同素材会直接复用。"></textarea></label>
    <div class="form-actions">${!ready ? `<a class="btn-flat waves-effect" href="#settings">${app.state.hosted ? '查看 RPass 生图状态' : '连接生图 API'}</a>` : ''}<button class="btn waves-effect" type="submit"${!ready || busy ? ' disabled' : ''}>${busy ? '正在生成…' : '绘制一张'}</button></div></form>
    ${story.job?.error ? `<p role="status" class="form-error">${text(story.job.error)}</p>` : ''}
    <div class="asset-grid">${story.bundles.map(bundle => `<article class="paper art-item"><img loading="lazy" src="${media(bundle.id)}" alt="${text(bundle.label)}"><h2>${text(bundle.label)}</h2>
      ${bundle.shape === 'sheet' ? `<div class="asset-tiles">${bundle.labels.map((label, index) => `<button type="button" class="waves-effect" data-do="tile" data-bundle="${text(bundle.id)}" data-tile="${index + 1}" data-character="${text(bundle.target === 'cast' ? label : bundle.label)}" aria-label="使用${text(label)}"><img src="${media(bundle.id, index + 1)}" alt=""><span>${text(label)}</span></button>`).join('')}</div>` : button(bundle.shape === 'scene' ? '设为当前背景' : '设为封面', `data-do="assign" data-bundle="${text(bundle.id)}"`)}
      <a class="btn-flat" href="${media(bundle.id)}?download=1">下载原图</a></article>`).join('')}</div>
    <a class="btn-flat waves-effect" href=".${idPath(story.id, 'backup')}">导出这部游戏与全部素材</a>`, back(storyLink(story), `回到《${story.title}》`))
}

async function collection(page) {
  const history = page === 'history'
  const items = app.state.stories.filter(story => !history || story.playedAt)
  if (history) items.sort((left, right) => right.playedAt.localeCompare(left.playedAt))
  const details = history ? await Promise.all(items.map(story => api(idPath(story.id)))) : items
  const cards = details.map(story => `<article class="paper record-card">
    ${story.cover ? `<img src="${text(story.cover)}" alt="" loading="lazy">` : ''}<div><h2>${text(story.title)}</h2>
    ${history ? `<p>上次游玩 · ${text(new Date(story.playedAt).toLocaleString('zh-CN'))}</p>
    <a class="btn-flat waves-effect" href="${storyLink(story)}">继续游戏</a>
    <div class="chapter-links">${story.visited.map(node => button(node.title, `data-do="jump-save" data-id="${text(story.id)}" data-node="${text(node.id)}"`)).join('')}</div>` :
    `<p>${text(story.description || story.genre)}</p><a class="btn-flat waves-effect" href="#art-story/${text(story.id)}">场景与立绘</a>`}</div></article>`).join('')
  return frame(history ? '游玩足迹' : '游戏画廊', `<div class="records">${cards || '<p>还没有游玩记录。</p>'}</div>`, back('#library', '故事库'))
}

async function refresh() { app.state = await api('/api/state'); return app.state }
function summarize(story) {
  const item = app.state.stories.find(entry => entry.id === story.id)
  if (item) Object.assign(item, { title: story.title, genre: story.genre, description: story.description, playedAt: story.playedAt,
    updatedAt: story.updatedAt, generated: Boolean(story.root), cover: story.cover })
}

const player = createReader({ api, state: () => app.state, getStory: () => app.story, showStory, escapeHTML, icon, toast, requestArt })

function opening(story) {
  const pending = story.job?.status === 'pending'
  return `<section class="opening-panel"><div class="paper">${back('#library', '故事库')}<h1>${text(story.title)}</h1>
    ${pending ? '<div class="progress" role="progressbar" aria-label="生成开场中"><div class="indeterminate"></div></div><p>正在根据你的世界观编写开场两节……</p>' : `<p>${text(story.job?.error || '设定已保存，可以生成开场两节。')}</p>`}
    ${pending ? button('取消生成', 'data-do="cancel"') : isReady('text') ? button('生成开场两节', 'data-do="open-game"', true) : `<a class="btn" href="#settings">${app.state.hosted ? '查看 RPass 文本状态' : '连接文本 API'}</a>`}
    <a class="btn-flat waves-effect" href="#edit/${text(story.id)}">编辑设定</a></div></section>`
}

function showStory(story) {
  summarize(story)
  if (!at(story.id) || !routesWithStory.includes(route().page)) return
  app.story = story
  const page = route().page
  main.innerHTML = page === 'edit' ? storyForm(story, true) : page === 'art-story' ? renderArt(story) : story.node ? player.render(story) : opening(story)
  main.setAttribute('aria-busy', 'false')
  if (page === 'reader' && story.node) player.mount(story)
  clearTimeout(app.timer)
  if (story.job?.status === 'pending') {
    if (!jobsInArt.has(story.id)) watch(story.id, app.epoch)
  } else if (page === 'reader' && story.autoArt && isReady('image') && story.node && !jobsInArt.has(story.id)) {
    const key = `${story.id}/${story.node.id}`
    if (autoAttempt.get(story.id) !== key && missingStageArt(story).length) {
      autoAttempt.set(story.id, key)
      void requestArt(story)
    }
  }
}

function watch(id, epoch) {
  app.timer = setTimeout(async () => {
    try {
      const before = app.story
      let fresh = await api(idPath(id))
      if (epoch !== app.epoch || !at(id) || jobsInArt.has(id)) return
      if (fresh.job?.status === 'pending' || before !== app.story) return watch(id, epoch)
      if (at(id, 'reader') && fresh.node && !fresh.playedAt) {
        fresh = await api(idPath(id, 'move'), { action: 'panel', node: fresh.node.id, position: fresh.node.position })
        if (epoch !== app.epoch) return
      }
      showStory(fresh)
      if (fresh.job?.error) toast(fresh.job.error)
    } catch (error) {
      if (epoch === app.epoch) { toast(error.message); watch(id, epoch) }
    }
  }, 900)
}

async function requestArt(story) {
  if (!isReady('image')) { toast(app.state.hosted ? 'RPass 生图暂未开通。' : '请先在设置中连接生图 API。'); return }
  if (jobsInArt.has(story.id) || story.job?.status === 'pending') return
  const id = story.id, epoch = app.epoch, node = story.node?.id
  const inScene = () => epoch === app.epoch && at(id, 'reader') && app.story?.node?.id === node
  const tasks = missingStageArt(story)
  jobsInArt.add(id)
  try {
    for (const task of tasks) {
      if (!inScene()) break
      const submission = await api(idPath(id, 'image'), task)
      if (submission.reused) continue
      for (;;) {
        const before = app.story
        const fresh = await api(idPath(id))
        if (!inScene()) return
        if (fresh.job?.status !== 'pending') {
          if (fresh.job?.id === submission.id && fresh.job?.error) throw new Error(fresh.job.error)
          if (before === app.story) showStory(fresh)
          break
        }
        if (before === app.story && fresh.job.id !== app.story.job?.id) showStory(fresh)
        await sleep(750)
      }
    }
  } catch (error) { if (inScene()) toast(error.message) }
  finally {
    jobsInArt.delete(id)
    if (at(id) && routesWithStory.includes(route().page)) {
      try {
        const before = app.story
        const fresh = await api(idPath(id))
        if (before === app.story && at(id)) showStory(fresh)
      } catch (error) { toast(error.message) }
    }
  }
}

async function navigate() {
  const epoch = ++app.epoch
  const { page, id } = route()
  const inSettings = settingsPages.includes(page)
  const fromSettings = settingsPages.includes(app.active)
  const resumed = fromSettings && app.readerBeforeSettings?.id === id ? app.readerBeforeSettings : null
  if (!inSettings) app.readerBeforeSettings = null
  else if (!fromSettings) app.readerBeforeSettings = app.active === 'reader' && main.querySelector('[data-gal-reader]') ? app.story : null
  player.unmount()
  clearTimeout(app.timer)
  if (app.dialog?.open && !inSettings) app.dialog.close()
  app.active = page
  document.body.dataset.page = page
  for (const link of document.querySelectorAll('.game-chrome [data-nav]')) {
    if (link.dataset.nav === page) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  main.setAttribute('aria-busy', 'true')
  window.scrollTo(0, 0)
  try {
    if (routesWithStory.includes(page)) {
      main.innerHTML = '<div class="loading" role="status">读取存档…</div>'
      let story = await api(idPath(id))
      if (epoch !== app.epoch) return
      const sameLine = resumed?.playedAt && resumed.playedAt === story.playedAt &&
        resumed.node?.id === story.node?.id && resumed.node?.position === story.node?.position
      if (page === 'reader' && story.node && !sameLine) {
        story = await api(idPath(id, 'move'), { action: 'panel', node: story.node.id, position: story.node.position })
        if (epoch !== app.epoch) return
      }
      showStory(story)
    } else {
      if (page === 'new') main.innerHTML = storyForm(app.draft)
      else if (inSettings) {
        main.innerHTML = renderTitle(app.state)
        const dialog = openSettings({ state: app.state, api, refresh, initialTab: page === 'archive' ? 'backup' : 'providers' })
        app.dialog = dialog
        dialog.addEventListener('close', () => {
          if (app.dialog === dialog) app.dialog = null
          if (settingsPages.includes(route().page)) location.hash = app.settingsReturn
        }, { once: true })
      } else if (page === 'library') main.innerHTML = renderShelf(app.state)
      else if (page === 'history' || page === 'art') {
        const view = await collection(page)
        if (epoch !== app.epoch) return
        main.innerHTML = view
      }
      else main.innerHTML = renderTitle(app.state)
      main.setAttribute('aria-busy', 'false')
    }
  } catch (error) {
    if (epoch !== app.epoch) return
    main.setAttribute('aria-busy', 'false')
    main.innerHTML = frame('无法打开游戏', `<p>${text(error.message)}</p><a class="btn" href="#home">回到标题画面</a>`)
  }
}

document.addEventListener('click', event => {
  const anchor = event.target.closest('a[href^="#"]')
  if (settingsPages.includes(anchor?.hash.slice(1)) && !settingsPages.includes(route().page)) {
    app.settingsReturn = location.hash || '#home'
    if (route().page === 'new') app.draft = fieldsOf(document.querySelector('#story-form'), false)
  }
  const control = event.target.closest('[data-do]')
  if (!control) return
  const action = control.dataset.do, story = app.story
  const actors = document.querySelector('.actor-list')
  if (action === 'add-actor') {
    if (actors.children.length >= 12) return toast('最多可以设定 12 名角色。')
    actors.insertAdjacentHTML('beforeend', characterCard())
    return actors.lastElementChild.querySelector('input').focus()
  }
  if (action === 'remove-actor') return control.closest('fieldset').remove()
  control.disabled = true
  void (async () => {
    if (action === 'jump-save') {
      const result = await api(idPath(control.dataset.id, 'move'), { action: 'jump', node: control.dataset.node })
      summarize(result); location.hash = storyLink(result); return
    }
    if (action === 'delete') {
      if (!window.confirm(`删除《${story.title}》和${app.state.hosted ? '本账户的' : '本机'}存档？`)) return
      await api(idPath(story.id), {}, 'DELETE'); await refresh(); location.hash = '#library'; return
    }
    if (action === 'open-game') await api(idPath(story.id, 'generate'), {})
    else if (action === 'cancel') await api(idPath(story.id, 'cancel'), { id: story.job.id })
    else if (action === 'assign' || action === 'tile') await api(idPath(story.id, 'art'), { id: control.dataset.bundle, node: story.node?.id,
      ...(action === 'tile' && { tile: Number(control.dataset.tile), character: control.dataset.character }) })
    showStory(await api(idPath(story.id)))
  })().catch(error => toast(error.message)).finally(() => { control.disabled = false })
})

document.addEventListener('submit', event => {
  const form = event.target
  if (!['story-form','art-form'].includes(form.id)) return
  event.preventDefault()
  const control = form.querySelector('[type="submit"]')
  if (control.disabled) return
  control.disabled = true
  void (async () => {
    if (form.id === 'art-form') {
      const id = app.story.id
      const kind = form.elements.kind.value
      await api(idPath(id, 'image'), { shape: ['scene','cover'].includes(kind) ? kind : 'sheet', template: kind, node: app.story.node?.id,
        character: form.elements.character.value, note: form.elements.note.value })
      return showStory(await api(idPath(id)))
    }
    const details = fieldsOf(form, true)
    if (form.dataset.edit === 'yes') {
      const updated = await api(idPath(app.story.id), details, 'PUT')
      summarize(updated); toast('游戏设定已保存。'); location.hash = storyLink(updated); return
    }
    const created = await api('/api/stories', details)
    app.draft = null
    await refresh()
    try { await api(idPath(created.id, 'generate'), {}) }
    catch (error) { toast(error.message) }
    location.hash = storyLink(created)
  })().catch(error => toast(error.message)).finally(() => { control.disabled = false })
})

window.addEventListener('hashchange', () => { void navigate() })
try { await refresh(); await navigate() }
catch (error) { main.innerHTML = frame(hostedMount ? '无法连接 RPass 游戏' : '无法连接本机游戏', `<p>${text(error.message)}</p>`); main.setAttribute('aria-busy', 'false') }
