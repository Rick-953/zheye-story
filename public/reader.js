import { missingStageArt, spriteFor } from './game-art.js'

const stageSelector = '[data-gal-reader]'
const controls = 'a, button, input, textarea, select, summary, [contenteditable], dialog, [data-gal-controls]'
const positionOf = node => Math.max(0, Math.min(node.position ?? 0, node.panels.length - 1))
const canAdvance = node => positionOf(node) < node.panels.length - 1 || Boolean(node.next && !node.ending)
const atFork = node => !node.ending && !node.next && positionOf(node) === node.panels.length - 1
const previousChapter = story => story.path?.at(-2)?.id
const pendingMessage = job => job.kind === 'image' ? '画面准备好后可续写。' : '正在生成剧情，请稍候。'

export function createReader({ api, getStory, state, showStory, toast, icon, escapeHTML, requestArt }) {
  const text = value => escapeHTML(value ?? '')
  const pathFor = id => `/api/stories/${encodeURIComponent(id)}`
  let session

  function button(label, action, { glyph, value, disabled, primary, iconOnly } = {}) {
    return `<button type="button" class="gal-control${primary ? ' gal-primary' : ''}${iconOnly ? ' gal-icon-button' : ''}" data-gal-action="${action}"${value == null ? '' : ` data-gal-value="${text(value)}"`}${disabled ? ' disabled' : ''}${iconOnly ? ` title="${text(label)}" aria-label="${text(label)}"` : ''}>${glyph ? icon(glyph) : ''}${iconOnly ? '' : `<span>${text(label)}</span>`}</button>`
  }

  function link(label, hash, glyph, iconOnly = false) {
    return `<a class="gal-control${iconOnly ? ' gal-icon-button' : ''}" href="${text(hash)}"${iconOnly ? ` title="${text(label)}" aria-label="${text(label)}"` : ''}>${glyph ? icon(glyph) : ''}${iconOnly ? '' : `<span>${text(label)}</span>`}</a>`
  }

  function ready(kind) {
    const library = state()
    return library?.profiles?.some(profile => profile.kind === kind && profile.ready && profile.id === library.settings?.[`${kind}Id`])
  }

  function sprites(story, panel) {
    const people = story.cast || story.characters || []
    const isPlayer = person => person?.side === 'player' || (!person?.side && person?.name === '我')
    const legacy = !story.node.panels.some(line => line.cast?.length)
    const cast = panel.cast?.length ? panel.cast : legacy ? people.filter(person => isPlayer(person) || person.name === panel.speaker) : []
    const sides = { player: [], other: [] }
    for (const actor of cast) {
      const person = people.find(item => item.name === actor.name)
      if (!person) continue
      const url = spriteFor(story, { ...person, ...actor })
      if (!url) continue
      sides[isPlayer(person) ? 'player' : 'other'].push(`<span class="gal-actor${panel.speaker === actor.name ? ' gal-speaking' : ''}"><img src="${text(url)}" alt="" draggable="false"></span>`)
    }
    return `<div class="gal-cast" aria-hidden="true"><div class="gal-players">${sides.player.join('')}</div><div class="gal-others">${sides.other.join('')}</div></div>`
  }

  function stats(story, panel) {
    const bars = (story.stats || []).map(({ name, value, max }) => {
      const updated = panel.stats?.[name] ?? value
      const current = Math.max(0, Math.min(updated, max))
      return `<div class="gal-stat"><span>${text(name)}</span><span>${current}/${max}</span><meter aria-label="${text(name)}" min="0" max="${max}" value="${current}"></meter></div>`
    })
    return bars.length ? `<div class="gal-stats" data-gal-controls aria-label="故事数值">${bars.join('')}</div>` : ''
  }

  function choices(story) {
    const { node, job } = story
    if (positionOf(node) !== node.panels.length - 1) return ''
    if (node.ending) return '<p class="gal-ending" role="status">本路线完</p>'
    if (!atFork(node)) return ''
    const ids = node.drafts?.[node.activeDraft]?.ids || []
    const pending = job?.status === 'pending'
    const options = (node.choices || []).map((choice, index) => button(choice, 'choose', { value: index, glyph: 'arrow-right', disabled: !ids[index] }))
    return `<section class="gal-choices" data-gal-controls aria-label="选择下一条路线" tabindex="0">${options.join('')}${ids.length ? '' : `
      ${job?.error && job.kind === 'text' ? `<p class="gal-error" role="status">${text(job.error)}</p>` : ''}
      ${pending ? `<p class="gal-wait" role="status">${pendingMessage(job)}</p>` : ready('text')
        ? button(job?.error && job.kind === 'text' ? '重试预写' : '预写三个分支', 'prewrite', { primary: true })
        : link('连接文本 API', '#settings', 'settings-2')}`}</section>`
  }

  function render(story) {
    const { node, job } = story
    const position = positionOf(node)
    const panel = node.panels[position] || { text: '', speaker: '' }
    const forward = canAdvance(node)
    const previous = previousChapter(story)
    const nextSection = forward && position === node.panels.length - 1
    const following = nextSection ? '下一小节' : '下一句'
    return `<section class="gal-reader" data-gal-reader="${text(story.id)}" aria-label="${text(story.title)}">
      <div class="gal-stage">
        ${story.scene ? `<img class="gal-scene" src="${text(story.scene)}" alt="" draggable="false">` : ''}
        ${sprites(story, panel)}
        <button class="gal-hit" type="button" data-gal-action="advance" aria-label="舞台：${following}" aria-describedby="gal-copy"${forward ? '' : ' disabled'}></button>
        <header class="gal-top">
          <h1 title="${text(node.title)}">${text(node.title)}</h1>
          ${job?.status === 'pending' ? `<span class="gal-job" role="status" title="${text(job.label)}">${job.kind === 'image' ? '绘制中' : '生成中'}</span>` : ''}
          <nav data-gal-controls aria-label="阅读菜单">
            ${node.ending ? '' : button(node.next ? '下节建议' : '续写建议', 'feedback')}
            ${button('章节目录', 'chapters', { glyph: 'book-open', iconOnly: true })}
            ${button('阅读设置', 'settings', { glyph: 'settings-2', iconOnly: true })}
            ${link('退出到故事库', '#library', 'log-out', true)}
          </nav>
        </header>
        ${stats(story, panel)}
        <div class="gal-bottom">
          ${choices(story)}
          <div class="gal-dialogue">
            <div id="gal-copy" aria-live="polite" aria-atomic="true">
              <p class="gal-speaker${panel.speaker ? '' : ' gal-narrator'}">${text(panel.speaker || '旁白')}</p>
              <div class="gal-line" tabindex="0"><p>${text(panel.text)}</p></div>
            </div>
            <nav class="gal-paging" data-gal-controls aria-label="对白翻页">
              ${button(!position && previous ? '上一小节' : '上一句', 'previous', { glyph: 'arrow-left', disabled: !position && !previous })}
              <span class="gal-counter" aria-label="第 ${position + 1} 句，共 ${node.panels.length} 句">${position + 1} <span aria-hidden="true">/</span> ${node.panels.length}</span>
              ${button(following, 'advance', { glyph: 'arrow-right', disabled: !forward })}
            </nav>
          </div>
        </div>
      </div>
      <dialog class="gal-menu" aria-labelledby="gal-menu-title"></dialog>
    </section>`
  }

  function chapters(story) {
    const current = story.node.id
    const route = story.path?.length ? story.path : [story.node]
    const seen = new Set(route.map(item => item.id))
    const other = (story.visited || []).filter(item => !seen.has(item.id))
    const list = (label, items) => `<h3>${label}</h3><ol class="gal-chapters">${items.map(item => item.id === current
      ? `<li aria-current="step"><strong>${text(item.title)}</strong><span>当前</span></li>`
      : `<li>${button(item.title, 'jump', { value: item.id, glyph: 'arrow-right' })}${item.via ? `<small>${text(item.via)}</small>` : ''}</li>`).join('')}</ol>`
    return `${list('当前路线', route)}${other.length ? list('其他已读小节', other) : ''}<div class="gal-menu-actions">${link('完整足迹', '#history')}</div>`
  }

  function settings(story, view) {
    const id = encodeURIComponent(story.id)
    const pending = story.job?.status === 'pending'
    const missing = missingStageArt(story).length
    return `<div class="gal-menu-actions">
      ${ready('text') ? button('改写当前小节', 'revise', { disabled: pending }) : ''}
      ${link('游戏设定', `#edit/${id}`)}${link('画面与立绘', `#art-story/${id}`)}${link('API 与用量', '#settings', 'settings-2')}
      ${link('返回故事库', '#library')}${link('返回标题', '#home')}
    </div>
    ${missing && ready('image') ? `<div class="gal-art">${button(`准备缺失画面（最多 ${missing} 张）`, 'prepare', { glyph: 'images', primary: true, disabled: pending || view.preparing })}<p>每张画面可能产生一次生图费用。</p></div>` : ''}
    ${pending ? `<div class="gal-art"><p role="status">${text(story.job.label || '正在生成')}</p>${button('取消生成', 'cancel')}</div>` : ''}
    <p class="gal-shortcuts">点击画面前进，长按快进。也可使用 ← / → 或空格。</p>`
  }

  function noteForm(story, view) {
    const revise = view.menu === 'revise'
    const linear = Boolean(story.node.next)
    const job = story.job
    const label = revise ? '希望这一节怎么改？（选填）' : linear ? '希望下一小节怎么写？' : '希望接下来的路线怎么写？'
    const submitLabel = revise ? '改写这一节' : linear ? '按建议改写下一小节' : '按建议预写三个分支'
    if (!ready('text')) return `<p class="gal-shortcuts">连接文本 API 后，可以提交写作建议。</p><div class="gal-menu-actions">${link('连接文本 API', '#settings', 'settings-2')}</div>`
    return `<form class="gal-note" data-gal-note>
      <label for="gal-note">${label}</label>
      <textarea id="gal-note" name="note" maxlength="800" rows="3"${revise ? '' : ' required'}>${text(view.note)}</textarea>
      ${!revise && linear ? '<p class="gal-shortcuts">只改写下一小节，不改变当前小节和阅读位置。</p>' : ''}
      ${job?.status === 'pending' ? `<p class="gal-wait" role="status">${pendingMessage(job)}</p>` : ''}
      <div class="gal-menu-actions"><button class="gal-control gal-primary" type="submit"${job?.status === 'pending' ? ' disabled' : ''}>${submitLabel}</button></div>
    </form>`
  }

  function focusStage(view) {
    const root = view.root
    const buttons = [...root.querySelectorAll('.gal-stage [data-gal-action]:not(:disabled)')]
    const target = buttons.find(item => item.dataset.galAction === view.focus) ||
      buttons.find(item => item.dataset.galAction === 'advance') ||
      buttons.find(item => ['choose', 'prewrite'].includes(item.dataset.galAction)) ||
      buttons.find(item => item.dataset.galAction === 'chapters')
    target?.focus({ preventScroll: true })
  }

  function displayMenu(view) {
    const story = getStory()
    const dialog = view.root.querySelector('.gal-menu')
    const titles = { chapters: '章节目录', settings: '阅读设置', revise: '改写当前小节', feedback: story.node.next ? '下节建议' : '续写建议' }
    const contents = view.menu === 'chapters' ? chapters(story) : view.menu === 'settings' ? settings(story, view) : noteForm(story, view)
    dialog.innerHTML = `<header><h2 id="gal-menu-title">${titles[view.menu]}</h2>${button('关闭', 'close', { glyph: 'x', iconOnly: true })}</header><div class="gal-menu-body"><p class="gal-error" role="alert" hidden></p>${contents}</div>`
    if (!dialog.open) dialog.showModal()
    const first = dialog.querySelector('textarea') || dialog.querySelector('[data-gal-action="close"]')
    first.focus({ preventScroll: true })
    dialog.oncancel = event => { event.preventDefault(); closeMenu(view) }
  }

  function openMenu(view, name) {
    stopPointer(view)
    view.menu = name
    view.note = ''
    displayMenu(view)
  }

  function closeMenu(view) {
    if (!view.menu) return
    view.menu = ''
    view.note = ''
    view.root.querySelector('.gal-menu').close()
    focusStage(view)
  }

  function live(view) {
    return session === view && view.root.isConnected && view.hash === location.hash && getStory()?.id === view.id
  }

  async function change(view, endpoint, payload) {
    if (!live(view) || view.working) return false
    const menu = view.menu
    const alert = menu && view.root.querySelector('.gal-menu .gal-error')
    if (alert) alert.hidden = true
    view.working = true
    try {
      const before = getStory()
      const path = pathFor(view.id)
      const result = await api(`${path}/${endpoint}`, payload)
      if (!live(view)) return false
      const detail = endpoint === 'move' && getStory() === before ? result : await api(path)
      if (!live(view)) return false
      if (endpoint !== 'move' || payload.action !== 'panel') {
        closeMenu(view)
        view.focus = 'advance'
      }
      await showStory(detail)
      return true
    } catch (error) {
      if (live(view)) {
        const message = error.message || '无法完成此操作。'
        const alert = menu && view.menu === menu && view.root.querySelector('.gal-menu .gal-error')
        if (alert) {
          alert.textContent = message
          alert.hidden = false
        } else toast(message)
      }
      return false
    } finally {
      view.working = false
    }
  }

  function step(view, direction = 1) {
    const story = getStory(), node = story.node
    const position = positionOf(node) + direction
    if (position >= 0 && position < node.panels.length) return change(view, 'move', { action: 'panel', node: node.id, position })
    if (direction > 0 && canAdvance(node)) return change(view, 'move', { action: 'next', node: node.id })
    const previous = direction < 0 && previousChapter(story)
    if (previous) return change(view, 'move', { action: 'jump', node: previous })
    return false
  }

  function stopPointer(view) {
    clearTimeout(view.pointer?.timer)
    view.pointer = null
  }

  async function repeat(view, pointer) {
    if (!live(view) || view.pointer !== pointer || pointer.canceled || view.menu || !canAdvance(getStory().node)) return
    pointer.repeated = true
    if (await step(view) && view.pointer === pointer && !pointer.canceled) {
      pointer.timer = setTimeout(() => void repeat(view, pointer), 115)
    }
  }

  function advanceSurface(target) {
    const control = target?.closest(controls)
    return Boolean(target?.closest('.gal-stage') && (!control || control.classList.contains('gal-hit')))
  }

  function pointerDown(view, event) {
    if (!live(view) || view.menu || view.working || view.pointer || event.button !== 0 || !event.isPrimary ||
        !view.root.contains(event.target) || !advanceSurface(event.target) || !canAdvance(getStory().node)) return
    const pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, repeated: false, canceled: false }
    view.pointer = pointer
    view.root.parentElement.setPointerCapture(event.pointerId)
    pointer.timer = setTimeout(() => void repeat(view, pointer), 340)
  }

  function pointerMove(view, event) {
    const pointer = view.pointer
    if (pointer?.id !== event.pointerId || Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 14) return
    pointer.canceled = true
    clearTimeout(pointer.timer)
  }

  function pointerEnd(view, event) {
    const pointer = view.pointer
    if (pointer?.id !== event.pointerId) return
    stopPointer(view)
    if (!pointer.repeated && !pointer.canceled && event.type === 'pointerup' && live(view) && !view.menu &&
        advanceSurface(document.elementFromPoint(event.clientX, event.clientY))) void step(view)
  }

  async function prepare(view) {
    const story = getStory()
    if (view.preparing || story.job?.status === 'pending' || !missingStageArt(story).length) return
    view.preparing = true
    closeMenu(view)
    try { await requestArt(story) }
    catch { }
    finally {
      view.preparing = false
      if (live(view) && view.menu === 'settings') displayMenu(view)
    }
  }

  function click(view, event) {
    if (!live(view) || !view.root.contains(event.target)) return
    const control = event.target.closest('[data-gal-action]')
    if (!control || control.disabled) return
    const action = control.dataset.galAction
    const story = getStory()
    const node = story.node
    if (action === 'advance' && (!control.classList.contains('gal-hit') || event.detail === 0)) void step(view)
    else if (action === 'previous') void step(view, -1)
    else if (action === 'choose') void change(view, 'move', { action: 'child', node: node.id, index: Number(control.dataset.galValue), draft: node.activeDraft })
    else if (action === 'jump') void change(view, 'move', { action: 'jump', node: control.dataset.galValue })
    else if (action === 'prewrite') void change(view, 'generate', { node: node.id, note: '' })
    else if (action === 'cancel') void change(view, 'cancel', { id: story.job.id })
    else if (action === 'prepare') void prepare(view)
    else if (action === 'close') closeMenu(view)
    else if (['chapters', 'settings', 'feedback', 'revise'].includes(action)) openMenu(view, action)
  }

  async function submit(view, event) {
    if (!live(view) || !view.root.contains(event.target) || !event.target.matches('[data-gal-note]')) return
    event.preventDefault()
    const story = getStory()
    if (view.working || story.job?.status === 'pending') return
    const note = event.target.elements.note.value.trim()
    const revise = view.menu === 'revise'
    if (!note && !revise) return toast('请输入续写建议。')
    const button = event.target.querySelector('button[type="submit"]')
    button.disabled = true
    const mode = revise ? 'revise' : story.node.next ? 'upcoming' : ''
    await change(view, 'generate', { ...(mode && { mode }), node: story.node.id, note })
    if (button.isConnected) button.disabled = false
  }

  function keydown(view, event) {
    if (!live(view) || view.menu || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
        (event.target.closest(controls) && !event.target.closest('.gal-hit'))) return
    if (!['ArrowLeft', 'ArrowRight', ' ', 'Enter'].includes(event.key)) return
    event.preventDefault()
    void step(view, event.key === 'ArrowLeft' ? -1 : 1)
  }

  function mount(story) {
    const root = document.querySelector(stageSelector)
    if (root?.dataset.galReader !== story.id) return
    if (!session || session.id !== story.id || session.hash !== location.hash) {
      unmount()
      const controller = new AbortController()
      const view = { id: story.id, hash: location.hash, root, controller, focus: 'advance', menu: '', note: '', pointer: null }
      session = view
      const { signal } = controller
      document.addEventListener('click', event => click(view, event), { signal })
      document.addEventListener('submit', event => void submit(view, event), { signal })
      document.addEventListener('input', event => {
        if (event.target.id === 'gal-note' && view.root.contains(event.target)) view.note = event.target.value
      }, { signal })
      document.addEventListener('focusin', event => {
        const action = event.target.dataset.galAction
        if (action && view.root.contains(event.target) && !view.menu) view.focus = action
      }, { signal })
      document.addEventListener('keydown', event => keydown(view, event), { signal })
      document.addEventListener('pointerdown', event => pointerDown(view, event), { signal })
      document.addEventListener('pointermove', event => pointerMove(view, event), { signal })
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        document.addEventListener(type, event => pointerEnd(view, event), { signal })
      }
      document.addEventListener('contextmenu', event => {
        if (view.pointer && view.root.contains(event.target) && advanceSurface(event.target)) event.preventDefault()
      }, { signal })
      window.addEventListener('blur', () => stopPointer(view), { signal })
      document.addEventListener('visibilitychange', () => { if (document.hidden) stopPointer(view) }, { signal })
    }
    session.root = root
    if (session.menu) displayMenu(session)
    else if (document.activeElement === document.body || document.activeElement === root.parentElement) focusStage(session)
  }

  function unmount() {
    if (!session) return
    stopPointer(session)
    session.controller.abort()
    session.root.querySelector('.gal-menu')?.close()
    session = null
  }

  return { render, mount, unmount }
}
