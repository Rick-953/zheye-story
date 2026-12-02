const protocols = {
  text: [['responses', 'OpenAI Responses'], ['chat', 'OpenAI Chat Completions'], ['anthropic', 'Anthropic Messages'], ['gemini', 'Google Gemini']],
  image: [['images', 'OpenAI Images'], ['gemini-image', 'Google Gemini Images'], ['router-image', 'OpenRouter Images']],
}

const priceFields = [
  ['input', '输入'], ['output', '输出'], ['cacheRead', '缓存读取'], ['cacheWrite', '缓存写入'], ['image', '每张图片'],
]

const element = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

const field = (labelText, name, type = 'text', options = {}) => {
  const label = element('label', 'settings-field')
  label.append(element('span', 'settings-field-label', labelText))
  let input
  if (options.choices) {
    input = element('select', 'settings-input')
    for (const [value, text] of options.choices) {
      const option = element('option', '', text)
      option.value = value
      input.append(option)
    }
  } else {
    input = element('input', 'settings-input')
    input.type = type
    if (type === 'number') {
      input.min = '0'
      input.step = 'any'
    }
  }
  input.name = name
  if (options.required) input.required = true
  if (type === 'number' && options.min != null) input.min = String(options.min)
  if (type === 'number' && options.max != null) input.max = String(options.max)
  if (type === 'number' && options.step != null) input.step = String(options.step)
  if (options.autocomplete) input.autocomplete = options.autocomplete
  if (options.placeholder) input.placeholder = options.placeholder
  label.append(input)
  if (options.hint) label.append(element('span', 'settings-hint', options.hint))
  return label
}

const checkbox = (text, name, hint = '') => {
  const label = element('label', 'settings-check')
  const input = element('input')
  input.type = 'checkbox'
  input.name = name
  label.append(input, element('span', '', text))
  if (hint) label.append(element('span', 'settings-hint', hint))
  return label
}

const money = value => value == null ? '—' : `$${Number(value).toFixed(4)}`
const count = value => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format(value ?? 0)
const escapePath = value => encodeURIComponent(value)

export function openSettings({ state: initialState, api, refresh }) {
  if (typeof api !== 'function' || typeof refresh !== 'function') {
    throw new TypeError('openSettings 需要 api 和 refresh 函数。')
  }
  const currentDialog = document.querySelector('dialog.settings-dialog')
  if (currentDialog?.open) return currentDialog
  currentDialog?.remove()

  let state = initialState
  let usage = null
  let models = []
  let editingId = ''
  let selectedModel = null
  let activeTab = 'providers'
  let statusMessage = ''
  let modelLoadError = ''

  const dialog = element('dialog', 'settings-dialog')
  dialog.setAttribute('aria-label', '设置')
  dialog.innerHTML = `
    <header class="settings-header">
      <div><span class="settings-eyebrow">折页 · 工作台</span><h1>设置</h1></div>
      <button class="settings-close" type="button" aria-label="关闭设置"><span aria-hidden="true">×</span></button>
    </header>
    <nav class="settings-tabs" aria-label="设置分类" role="tablist">
      <button type="button" role="tab" data-tab="providers" aria-selected="true">API 与模型</button>
      <button type="button" role="tab" data-tab="budget" aria-selected="false">预算与偏好</button>
      <button type="button" role="tab" data-tab="usage" aria-selected="false">费用与缓存</button>
      <button type="button" role="tab" data-tab="backup" aria-selected="false">数据备份</button>
    </nav>
    <div class="settings-feedback" role="status" aria-live="polite" hidden></div>
    <main class="settings-main">
      <section class="settings-panel" data-panel="providers" role="tabpanel"></section>
      <section class="settings-panel" data-panel="budget" role="tabpanel" hidden></section>
      <section class="settings-panel" data-panel="usage" role="tabpanel" hidden></section>
      <section class="settings-panel" data-panel="backup" role="tabpanel" hidden></section>
    </main>`

  for (const button of dialog.querySelectorAll('[data-tab]')) {
    const panel = dialog.querySelector(`[data-panel="${button.dataset.tab}"]`)
    button.id = `settings-tab-${button.dataset.tab}`
    panel.id = `settings-panel-${button.dataset.tab}`
    button.setAttribute('aria-controls', panel.id)
    panel.setAttribute('aria-labelledby', button.id)
  }

  if (!document.querySelector('[data-settings-styles]')) {
    const stylesheet = element('link')
    stylesheet.rel = 'stylesheet'
    stylesheet.href = new URL('./settings.css', import.meta.url)
    stylesheet.dataset.settingsStyles = ''
    document.head.append(stylesheet)
  }

  document.body.append(dialog)
  const $ = selector => dialog.querySelector(selector)
  const feedback = $('.settings-feedback')
  const close = () => dialog.close()

  function setStatus(message, error = false) {
    statusMessage = message
    feedback.textContent = message
    feedback.hidden = !message
    feedback.classList.toggle('is-error', error)
  }

  async function syncState(value) {
    if (value?.state?.profiles) state = value.state
    else if (value?.profiles) state = value
    const fresh = await refresh()
    if (fresh?.profiles) state = fresh
  }

  function setTab(tab) {
    activeTab = tab
    for (const button of dialog.querySelectorAll('[data-tab]')) {
      const selected = button.dataset.tab === tab
      button.setAttribute('aria-selected', String(selected))
      button.tabIndex = selected ? 0 : -1
    }
    for (const panel of dialog.querySelectorAll('[data-panel]')) {
      panel.hidden = panel.dataset.panel !== tab
    }
    if (tab === 'usage') void loadUsage()
  }

  function profileForm() {
    const panel = $('[data-panel="providers"]')
    const layout = element('div', 'settings-provider-layout')
    const list = element('aside', 'settings-card settings-profile-list')
    const listTitle = element('div', 'settings-card-heading')
    listTitle.append(element('div', '', '已连接的 API'), element('span', 'settings-count', String(state?.profiles?.length ?? 0)))
    list.append(listTitle)
    const profiles = state?.profiles ?? []
    if (!profiles.length) list.append(element('p', 'settings-empty', '添加文本 API，即可开始创作。'))
    for (const profile of profiles) {
      const isActive = state.settings?.[`${profile.kind}Id`] === profile.id
      const item = element('article', `settings-profile${isActive ? ' is-active' : ''}`)
      const heading = element('div', 'settings-profile-heading')
      heading.append(element('strong', '', profile.name || profile.base), element('span', `settings-state${profile.ready ? '' : ' is-pending'}`, profile.ready ? '已就绪' : '待配置'))
      const metadata = element('p', 'settings-profile-meta', `${profile.kind === 'text' ? '文本生成' : '图片生成'} · ${profile.model || '尚未选择模型'}`)
      const actions = element('div', 'settings-profile-actions')
      const edit = element('button', 'settings-text-button', '编辑')
      edit.type = 'button'
      edit.addEventListener('click', () => fillForm(profile))
      const remove = element('button', 'settings-text-button is-danger', '移除')
      remove.type = 'button'
      remove.addEventListener('click', async () => {
        if (!window.confirm(`移除「${profile.name || profile.base}」？`)) return
        remove.disabled = true
        try {
          await syncState(await request('DELETE', `/api/profiles/${escapePath(profile.id)}`))
          editingId = ''
          statusMessage = 'API 已移除。'
          render()
        } catch (error) {
          setStatus(error.message, true)
          remove.disabled = false
        }
      })
      actions.append(edit, remove)
      item.append(heading, metadata, actions)
      list.append(item)
    }
    const editor = element('section', 'settings-card settings-editor')
    editor.setAttribute('aria-labelledby', 'settings-provider-title')
    editor.innerHTML = `
      <div class="settings-card-heading"><div><span class="settings-eyebrow">服务商接入</span><h2 id="settings-provider-title">添加 API</h2></div></div>
      <form class="settings-form" autocomplete="off">
        <div class="settings-grid settings-grid-two settings-provider-top"></div>
        <div class="settings-grid settings-grid-two settings-provider-address"></div>
        <div class="settings-model-row"><div class="settings-model-field"></div><button class="settings-button settings-button-secondary settings-model-load" type="button">检测并读取模型</button></div>
        <section class="settings-model-info" aria-live="polite" hidden></section>
    <details class="settings-details" open><summary>价格与高级选项</summary>
          <p class="settings-hint">价格单位为 USD / 百万 token，图片价格为 USD / 张。空白字段按未知价格处理。</p>
          <div class="settings-grid settings-price-fields"></div>
          <div class="settings-grid settings-grid-two settings-advanced-fields"></div>
        </details>
        <div class="settings-form-actions"><button class="settings-button settings-button-primary settings-save-profile" type="submit">保存 API</button><button class="settings-button settings-button-secondary settings-new-profile" type="button">新建配置</button></div>
      </form>`

    const form = editor.querySelector('form')
    const top = editor.querySelector('.settings-provider-top')
    const address = editor.querySelector('.settings-provider-address')
    const modelField = editor.querySelector('.settings-model-field')
    const priceGrid = editor.querySelector('.settings-price-fields')
    const advanced = editor.querySelector('.settings-advanced-fields')
    const presets = state?.presets ?? []

    top.append(
      field('用途', 'kind', 'text', { choices: [['text', '文本生成'], ['image', '图片生成']] }),
      field('服务商模板', 'preset', 'text', { choices: [['', '选择常用服务商…'], ...presets.map((preset, index) => [String(index), `${preset.name}${preset.kind === 'text' ? ' · 文本' : ' · 生图'}`])] }),
      field('显示名称', 'name', 'text', { required: true, placeholder: '例如：我的 OpenAI API' }),
      field('接入协议', 'protocol', 'text', { choices: protocols.text }),
    )
    address.append(
      field('API 地址', 'base', 'url', { required: true, placeholder: 'https://api.example.com/v1' }),
      field('API 密钥', 'key', 'password', { autocomplete: 'new-password', placeholder: '输入供应商提供的密钥', hint: '编辑现有配置时，只有用途、协议和 API 地址都不变，留空才会保留原密钥。更改任一项请重新填写。' }),
    )
    modelField.append(field('模型 ID', 'model', 'text', { placeholder: '从目录选择，或手动输入模型 ID' }))
    const datalist = element('datalist')
    datalist.id = 'settings-model-options'
    modelField.append(datalist)
    modelField.querySelector('input').setAttribute('list', datalist.id)

    priceGrid.classList.add('settings-grid-five')
    for (const [name, label] of priceFields) {
      const price = field(`${label}${name === 'image' ? ' · USD / 张' : ' · USD / 百万 token'}`, `price-${name}`, 'number', { min: 0, max: 1000000, placeholder: '未填写' })
      price.dataset.priceKind = name
      priceGrid.append(price)
    }
    advanced.append(
      field('思考强度', 'effort', 'text', { choices: [['', '默认'], ['none', '关闭'], ['minimal', 'Minimal'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'XHigh'], ['max', 'Max']] }),
      field('Chat 输出字段', 'outputField', 'text', { choices: [['max_tokens', 'max_tokens'], ['max_completion_tokens', 'max_completion_tokens']] }),
      field('图片质量', 'quality', 'text', { choices: [['auto', '自动'], ['low', '低'], ['medium', '中'], ['high', '高']] }),
      field('图片尺寸', 'size', 'text', { placeholder: '自动，或填写 1024x1536' }),
    )
    advanced.insertAdjacentElement('beforebegin', checkbox('请求 JSON 格式', 'json'))
    advanced.insertAdjacentElement('beforebegin', checkbox('发送缓存标识', 'cacheKey', '适用于支持 prompt_cache_key 的服务商。'))
    advanced.insertAdjacentElement('beforebegin', checkbox('启用提示词缓存写入', 'cacheWrite', '适用于支持缓存控制的 Anthropic 服务商。'))
    advanced.insertAdjacentElement('beforebegin', checkbox('保存后设为当前使用的 API', 'active'))
    editor.querySelector('.settings-model-load').addEventListener('click', loadModels)
    form.elements.kind.addEventListener('change', updateKind)
    form.elements.preset.addEventListener('change', applyPreset)
    form.elements.protocol.addEventListener('change', updateAdvanced)
    form.elements.model.addEventListener('input', updateModelInfo)
    form.elements.model.addEventListener('input', () => form.elements.model.setCustomValidity(''))
    form.addEventListener('submit', saveProfile)
    editor.querySelector('.settings-new-profile').addEventListener('click', () => {
      editingId = ''
      models = []
      selectedModel = null
      modelLoadError = ''
      form.reset()
      form.elements.kind.value = 'text'
      form.elements.model.required = false
      form.elements.model.setCustomValidity('')
      form.elements.key.placeholder = '输入供应商提供的密钥'
      form.elements.active.checked = !profiles.some(item => item.kind === form.elements.kind.value && state.settings?.[`${item.kind}Id`] === item.id)
      updateKind()
      updateAdvanced()
      updateModelInfo()
      editor.querySelector('#settings-provider-title').textContent = '添加 API'
      editor.querySelector('.settings-save-profile').textContent = '保存 API'
    })

    panel.replaceChildren(layout)
    layout.append(list, editor)
    updateKind()
    updateAdvanced()
    updateModelInfo()
    if (!editingId) form.elements.active.checked = !profiles.some(item => item.kind === form.elements.kind.value && state.settings?.[`${item.kind}Id`] === item.id)

    function updateKind() {
      const kind = form.elements.kind.value
      const options = protocols[kind]
      const current = form.elements.protocol.value
      form.elements.protocol.replaceChildren(...options.map(([value, label]) => {
        const option = element('option', '', label)
        option.value = value
        return option
      }))
      if (options.some(([value]) => value === current)) form.elements.protocol.value = current
      form.elements.preset.replaceChildren(new Option('选择常用服务商…', ''))
      presets.forEach((preset, index) => {
        if (preset.kind !== kind) return
        form.elements.preset.add(new Option(preset.name, String(index)))
      })
      for (const item of priceGrid.children) item.hidden = kind === 'image' ? item.dataset.priceKind !== 'image' : item.dataset.priceKind === 'image'
      for (const item of editor.querySelectorAll('[name="quality"], [name="size"]')) item.closest('.settings-field').hidden = kind !== 'image'
      for (const item of editor.querySelectorAll('[name="effort"], [name="outputField"]')) item.closest('.settings-field').hidden = kind !== 'text'
      form.elements.model.value = form.elements.model.value.trim()
      models = []
      selectedModel = null
      datalist.replaceChildren()
      modelLoadError = ''
      editor.querySelector('.settings-model-info').hidden = true
      updateAdvanced()
    }

    function applyPreset() {
      const preset = presets[Number(form.elements.preset.value)]
      if (!preset) return
      form.elements.name.value = preset.name
      form.elements.base.value = preset.base
      form.elements.protocol.value = preset.protocol
      form.elements.model.value = preset.model ?? ''
      if (preset.effort) form.elements.effort.value = preset.effort
      if (preset.cacheKey) form.elements.cacheKey.checked = true
      updateAdvanced()
      updateModelInfo()
    }

    function fillForm(profile) {
      editingId = profile.id
      models = []
      selectedModel = null
      form.elements.kind.value = profile.kind
      updateKind()
      form.elements.name.value = profile.name ?? ''
      form.elements.base.value = profile.base ?? ''
      form.elements.protocol.value = profile.protocol
      form.elements.model.value = profile.model ?? ''
      form.elements.key.value = ''
      form.elements.key.placeholder = profile.hasKey ? '已保存密钥。留空表示保持不变' : '输入供应商提供的密钥'
      form.elements.effort.value = profile.effort ?? ''
      form.elements.outputField.value = profile.outputField ?? 'max_tokens'
      form.elements.quality.value = profile.quality ?? 'medium'
      form.elements.size.value = profile.size ?? ''
      form.elements.json.checked = profile.json === true
      form.elements.cacheKey.checked = profile.cacheKey === true
      form.elements.cacheWrite.checked = profile.cacheWrite === true
      form.elements.active.checked = state.settings?.[`${profile.kind}Id`] === profile.id
      for (const [name] of priceFields) form.elements[`price-${name}`].value = profile.prices?.[name] ?? ''
      form.elements.preset.value = ''
      editor.querySelector('#settings-provider-title').textContent = `编辑 ${profile.name}`
      editor.querySelector('.settings-save-profile').textContent = '保存更改'
      updateAdvanced()
      updateModelInfo()
      form.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }

    function readProfile() {
      const data = new FormData(form)
      const value = Object.fromEntries(data)
      const prices = Object.fromEntries(priceFields.map(([name]) => [name, value[`price-${name}`] || null]))
      return {
        ...(editingId && { id: editingId }), kind: value.kind, name: value.name, protocol: value.protocol,
        base: value.base, model: value.model, key: value.key || '', active: form.elements.active.checked,
        effort: value.effort || '', outputField: value.outputField || 'max_tokens',
        quality: value.quality || 'medium', size: value.size || '', prices,
        json: form.elements.json.checked, cacheKey: form.elements.cacheKey.checked,
        cacheWrite: form.elements.cacheWrite.checked,
      }
    }

    async function loadModels() {
      if (!form.reportValidity()) return
      const button = editor.querySelector('.settings-model-load')
      button.disabled = true
      button.textContent = '正在连接…'
      modelLoadError = ''
      try {
        const result = await api('/api/models', readProfile())
        models = result.models ?? []
        const options = models.map(model => {
          const option = element('option')
          option.value = model.id
          option.label = model.name && model.name !== model.id ? model.name : ''
          return option
        })
        datalist.replaceChildren(...options)
        if (!models.length) {
          modelLoadError = '接口已响应，但没有返回可用模型。你仍可手动填写模型 ID。'
        } else {
          setStatus(`连接成功，读取到 ${models.length} 个模型。`)
        }
        updateModelInfo()
      } catch (error) {
        modelLoadError = error.message || '连接失败，请检查 API 地址、协议与密钥。'
        updateModelInfo()
      } finally {
        button.disabled = false
        button.textContent = '检测并读取模型'
      }
    }

    function updateModelInfo() {
      const id = form.elements.model.value.trim()
      selectedModel = models.find(model => model.id === id) ?? null
      const info = editor.querySelector('.settings-model-info')
      info.replaceChildren()
      if (modelLoadError) {
        info.hidden = false
        info.append(element('p', 'settings-empty', modelLoadError))
        return
      }
      if (!selectedModel) {
        info.hidden = true
        return
      }
      info.hidden = false
      const heading = element('div', 'settings-model-info-heading')
      heading.append(element('strong', '', selectedModel.name || selectedModel.id), element('span', 'settings-profile-meta', selectedModel.exact ? '官方匹配' : '模型目录'))
      info.append(heading)
      const facts = []
      if (selectedModel.context) facts.push(`上下文 ${count(selectedModel.context)} tokens`)
      if (selectedModel.maxOutput) facts.push(`最大输出 ${count(selectedModel.maxOutput)} tokens`)
      if (selectedModel.input?.length) facts.push(`输入 ${selectedModel.input.join(' / ')}`)
      if (selectedModel.output?.length) facts.push(`输出 ${selectedModel.output.join(' / ')}`)
      if (selectedModel.reasoning) facts.push('支持推理')
      if (selectedModel.tools) facts.push('支持工具')
      if (selectedModel.released) facts.push(`发布 ${selectedModel.released}`)
      if (selectedModel.updated) facts.push(`更新 ${selectedModel.updated}`)
      if (selectedModel.structured) facts.push('支持结构化输出')
      if (selectedModel.efforts?.length) facts.push(`推理档位 ${selectedModel.efforts.join(' / ')}`)
      if (facts.length) info.append(element('p', 'settings-model-facts', facts.join('　·　')))
      const price = selectedModel.price
      if (price) {
        const prices = element('div', 'settings-price-reference')
        for (const [name, label] of priceFields.slice(0, 4)) {
          if (price[name] != null) prices.append(element('span', '', `${label} $${price[name]} / 百万`))
        }
        if (prices.childNodes.length) info.append(prices)
        const applyPrices = element('button', 'settings-text-button', '采用公开目录价格')
        applyPrices.type = 'button'
        applyPrices.addEventListener('click', () => {
          const fields = { input: price.input, output: price.output, cacheRead: price.cacheRead, cacheWrite: price.cacheWrite }
          for (const [name, value] of Object.entries(fields)) if (value != null) form.elements[`price-${name}`].value = String(value)
          setStatus('已填入公开模型价格，请保存 API。')
        })
        info.append(applyPrices)
      }
    }

    function updateAdvanced() {
      const isText = form.elements.kind.value === 'text'
      const effortField = form.elements.effort.closest('.settings-field')
      const jsonField = form.elements.json.closest('.settings-check')
      const keyCacheField = form.elements.cacheKey.closest('.settings-check')
      const writeCacheField = form.elements.cacheWrite.closest('.settings-check')
      const protocol = form.elements.protocol.value
      effortField.hidden = !isText || protocol === 'anthropic' || protocol === 'gemini'
      jsonField.hidden = !isText || protocol === 'anthropic'
      keyCacheField.hidden = !isText || !['responses', 'chat'].includes(protocol)
      writeCacheField.hidden = !isText || protocol !== 'anthropic'
      form.elements.outputField.closest('.settings-field').hidden = !isText || protocol !== 'chat'
    }

    async function saveProfile(event) {
      event.preventDefault()
      form.elements.model.setCustomValidity(form.elements.model.value.trim() ? '' : '请填写模型 ID，或先检测并读取可用模型。')
      form.elements.model.required = true
      if (!form.reportValidity()) return
      const button = editor.querySelector('.settings-save-profile')
      button.disabled = true
      try {
        await syncState(await api('/api/profiles', readProfile()))
        editingId = ''
        models = []
        selectedModel = null
        statusMessage = 'API 配置已保存。'
        render()
      } catch (error) {
        setStatus(error.message || '保存 API 失败。', true)
      } finally {
        button.disabled = false
      }
    }
  }

  function budgetForm() {
    const panel = $('[data-panel="budget"]')
    const settings = state?.settings ?? {}
    const section = element('section', 'settings-card settings-budget-card')
    section.innerHTML = `
      <div class="settings-card-heading"><div><span class="settings-eyebrow">用量控制</span><h2>预算与偏好</h2></div></div>
      <p class="settings-lede">费用按实际 API 用量和已填写单价估算。达到次数或预算上限时，应用会暂停新的付费生成。</p>
      <form class="settings-form settings-budget-form">
        <div class="settings-grid settings-grid-two settings-active-profiles"></div>
        <div class="settings-grid settings-grid-three settings-budget-fields"></div>
        <label class="settings-check settings-prewrite"><input name="prewrite" type="checkbox"><span>预写下一节的三条分支</span><span class="settings-hint">开启后，进入新章节时会额外发起文本生成。</span></label>
        <div class="settings-form-actions"><button class="settings-button settings-button-primary" type="submit">保存偏好</button></div>
      </form>`
    const form = section.querySelector('form')
    const profiles = state?.profiles ?? []
    const selectors = section.querySelector('.settings-active-profiles')
    for (const [kind, label] of [['text', '当前文本 API'], ['image', '当前生图 API']]) {
      const options = [['', '不使用']]
      options.push(...profiles.filter(profile => profile.kind === kind).map(profile => [profile.id, `${profile.name} · ${profile.model || '未选模型'}`]))
      const input = field(label, `${kind}Id`, 'text', { choices: options })
      input.querySelector('select').value = settings[`${kind}Id`] ?? ''
      selectors.append(input)
    }
    const limits = section.querySelector('.settings-budget-fields')
    limits.classList.add('settings-grid-three')
    limits.append(
      field('每日文本调用次数', 'dailyText', 'number', { required: true, min: 0, max: 5000, step: 1, hint: '填写 0 可暂停文本生成。' }),
      field('每日生图调用次数', 'dailyImage', 'number', { required: true, min: 0, max: 5000, step: 1, hint: '填写 0 可暂停生图。' }),
      field('每日美元预算', 'dailyMoney', 'number', { min: 0, max: 100000, placeholder: '留空表示不设费用上限', hint: '调用估价超过预算时会暂停。' }),
      field('单次最大输出 token', 'maxOutput', 'number', { required: true, min: 512, max: 32768, step: 1, hint: '允许范围 512–32768。' }),
    )
    form.elements.dailyText.value = settings.dailyText ?? 18
    form.elements.dailyImage.value = settings.dailyImage ?? 4
    form.elements.dailyMoney.value = settings.dailyMoney ?? ''
    form.elements.maxOutput.value = settings.maxOutput ?? 8192
    form.elements.prewrite.checked = settings.prewrite === true
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (!form.reportValidity()) return
      const button = form.querySelector('button[type="submit"]')
      button.disabled = true
      const body = {
        textId: form.elements.textId.value, imageId: form.elements.imageId.value,
        dailyText: Number(form.elements.dailyText.value), dailyImage: Number(form.elements.dailyImage.value),
        dailyMoney: form.elements.dailyMoney.value === '' ? null : Number(form.elements.dailyMoney.value),
        maxOutput: Number(form.elements.maxOutput.value), prewrite: form.elements.prewrite.checked,
      }
      try {
        await syncState(await request('PUT', '/api/settings', body))
        statusMessage = '预算与偏好已保存。'
        render()
      } catch (error) {
        setStatus(error.message || '保存设置失败。', true)
      } finally {
        button.disabled = false
      }
    })
    panel.replaceChildren(section)
  }

  async function loadUsage() {
    const panel = $('[data-panel="usage"]')
    panel.setAttribute('aria-busy', 'true')
    try {
      const day = panel.querySelector('[name="usageDay"]')?.value || ''
      usage = await api(`/api/usage${day ? `?day=${encodeURIComponent(day)}` : ''}`)
      usageError = ''
    } catch (error) {
      usageError = error.message || '无法读取今日用量。'
    } finally {
      panel.setAttribute('aria-busy', 'false')
      usagePanel()
    }
  }

  function usagePanel() {
    const panel = $('[data-panel="usage"]')
    const day = usage?.day || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
    const totals = usage?.totals ?? {}
    const settings = state?.settings ?? {}
    const dailyMoney = settings.dailyMoney
    const costs = Number(totals.spent ?? 0) + Number(totals.estimated ?? 0) + Number(totals.reserved ?? 0)
    const fraction = dailyMoney > 0 ? Math.min(100, costs / dailyMoney * 100) : 0
    const cachedRatio = totals.cacheInput ? totals.cached / totals.cacheInput : null
    const section = element('section', 'settings-card settings-usage-card')
    const header = element('div', 'settings-card-heading settings-usage-heading')
    const heading = element('div')
    heading.append(element('span', 'settings-eyebrow', '今日运行状况'), element('h2', '', '费用与缓存'))
    const dateField = field('统计日期', 'usageDay', 'date')
    dateField.classList.add('settings-date-field')
    dateField.querySelector('input').value = day
    dateField.querySelector('input').addEventListener('change', event => {
      usage = null
      void loadUsageForDay(event.target.value)
    })
    header.append(heading, dateField)
    section.append(header)

    if (usageError) {
      const error = element('p', 'settings-feedback is-error', usageError)
      error.setAttribute('role', 'alert')
      section.append(error)
    }
    const metrics = element('div', 'settings-metrics')
    metrics.append(
      metric('供应商账单', money(totals.spent), 'API 已返回的费用'),
      metric('费用估算', money(Number(totals.estimated ?? 0) + Number(totals.reserved ?? 0)), '含预留与待结算'),
      metric('文本调用', `${count(totals.text)} / ${count(settings.dailyText ?? 18)}`, '今日调用次数'),
      metric('图片调用', `${count(totals.image)} / ${count(settings.dailyImage ?? 4)}`, '今日调用次数'),
    )
    section.append(metrics)

    const budget = element('div', 'settings-budget-meter')
    const budgetHeader = element('div', 'settings-meter-heading')
    budgetHeader.append(element('strong', '', dailyMoney == null ? '美元预算尚未设置' : `今日预算 · $${Number(dailyMoney).toFixed(2)}`))
    budgetHeader.append(element('span', 'settings-muted', dailyMoney == null ? '不限制费用' : `${money(costs)} / $${Number(dailyMoney).toFixed(2)}`))
    const progress = element('div', 'settings-progress')
    progress.setAttribute('role', 'progressbar')
    progress.setAttribute('aria-label', '每日预算使用比例')
    progress.setAttribute('aria-valuemin', '0')
    progress.setAttribute('aria-valuemax', '100')
    progress.setAttribute('aria-valuenow', String(Math.round(fraction)))
    const fill = element('span', 'settings-progress-fill')
    fill.style.width = `${fraction}%`
    progress.append(fill)
    budget.append(budgetHeader, progress)
    section.append(budget)

    const cacheCard = element('div', 'settings-cache-card')
    cacheCard.append(element('span', 'settings-eyebrow', '提示词缓存 · 文本 API'))
    const cacheStats = element('div', 'settings-cache-stats')
    cacheStats.append(
      metric('缓存读取', `${count(totals.cached)} tokens`, '已命中的输入 token'),
      metric('输入 tokens', `${count(totals.input)} tokens`, '供应商报告的总输入'),
      metric('缓存覆盖率', cachedRatio == null ? '暂无数据' : `${(cachedRatio * 100).toFixed(1)}%`,
        totals.cacheReports ? `${count(totals.cacheReports)} 次调用已报告缓存` : '供应商暂未报告缓存命中'),
    )
    cacheCard.append(cacheStats)
    const extra = []
    if (totals.written) extra.push(`写入 ${count(totals.written)} tokens`)
    if (totals.reasoning) extra.push(`推理 ${count(totals.reasoning)} tokens`)
    if (totals.unpriced) extra.push(`${count(totals.unpriced)} 次调用待补充账单`)
    if (totals.reconciled) extra.push(`${count(totals.reconciled)} 次调用状态需核对`)
    if (extra.length) cacheCard.append(element('p', 'settings-usage-notes', extra.join('　·　')))
    section.append(cacheCard)

    const calls = element('section', 'settings-calls')
    const callsHeader = element('div', 'settings-card-heading')
    callsHeader.append(element('h3', '', '调用记录'), element('span', 'settings-count', `${count(usage?.entries?.length)} 条`))
    calls.append(callsHeader)
    const entries = (usage?.entries ?? []).slice(0, 100)
    if (!entries.length && !usageError) calls.append(element('p', 'settings-empty', '这一天还没有 API 调用。'))
    if (entries.length) {
      const wrap = element('div', 'settings-table-wrap')
      const table = element('table', 'settings-call-table')
      const thead = element('thead')
      const headerRow = element('tr')
      for (const text of ['时间', '服务与任务', '状态', '费用（USD）']) headerRow.append(element('th', '', text))
      thead.append(headerRow)
      table.append(thead)
      const tbody = element('tbody')
      for (const entry of entries) {
        const row = element('tr')
        const date = new Date(entry.stamp)
        row.append(element('td', 'settings-call-time', Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('zh-CN', { timeZone: usage?.zone || 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' }).format(date)))
        const identity = element('td', 'settings-call-identity')
        identity.append(element('strong', '', entry.profile || 'API'), element('span', 'settings-muted', `${entry.model || '未知模型'} · ${entry.label || entry.kind}`))
        row.append(identity)
        const status = ({ complete: '完成', pending: '处理中', uncertain: '待核对', invalid: '待核对', rejected: '已拒绝', closed: '已核对' })[entry.status] ?? '失败'
        row.append(element('td', '', status))
        const costCell = element('td', 'settings-call-cost')
        if (entry.cost == null && entry.status !== 'pending' && entry.status !== 'rejected') {
          const reconcile = element('form', 'settings-reconcile')
          const costInput = element('input', 'settings-input')
          costInput.type = 'number'
          costInput.min = '0'
          costInput.step = 'any'
          costInput.placeholder = 'USD 账单'
          costInput.setAttribute('aria-label', `填写 ${entry.profile || entry.model} 账单金额（USD）`)
          costInput.required = true
          const save = element('button', 'settings-text-button', '核对')
          save.type = 'submit'
          reconcile.append(costInput, save)
          reconcile.addEventListener('submit', async event => {
            event.preventDefault()
            save.disabled = true
            try {
              await request('PUT', `/api/usage/${escapePath(entry.id)}`, { cost: Number(costInput.value) })
              statusMessage = '账单已核对。'
              await loadUsageForDay(day)
            } catch (error) {
              setStatus(error.message || '核对账单失败。', true)
              save.disabled = false
            }
          })
          costCell.append(reconcile)
        } else {
          costCell.textContent = entry.cost == null ? '处理中' : `$${Number(entry.cost).toFixed(4)}`
        }
        row.append(costCell)
        tbody.append(row)
      }
      table.append(tbody)
      wrap.append(table)
      calls.append(wrap)
      if ((usage?.entries?.length ?? 0) > entries.length) calls.append(element('p', 'settings-hint', '仅显示最近 100 次调用。'))
    }
    section.append(calls)
    panel.replaceChildren(section)
  }

  let usageError = ''

  function metric(title, value, detail) {
    const card = element('article', 'settings-metric')
    card.append(element('span', 'settings-muted', title), element('strong', '', value), element('span', 'settings-metric-detail', detail))
    return card
  }

  async function loadUsageForDay(day) {
    const panel = $('[data-panel="usage"]')
    panel.setAttribute('aria-busy', 'true')
    try {
      usage = await api(`/api/usage${day ? `?day=${encodeURIComponent(day)}` : ''}`)
      usageError = ''
    } catch (error) {
      usageError = error.message || '无法读取用量。'
    } finally {
      panel.setAttribute('aria-busy', 'false')
      usagePanel()
    }
  }

  function backupPanel() {
    const panel = $('[data-panel="backup"]')
    const section = element('section', 'settings-card settings-backup-card')
    const intro = element('div', 'settings-card-heading')
    const title = element('div')
    title.append(element('span', 'settings-eyebrow', '本地数据管理'), element('h2', '', '导出与恢复备份'))
    intro.append(title)
    section.append(intro, element('p', 'settings-lede', '整库备份包含故事、图片素材和服务商设置。出于安全考虑，API 密钥不会写入备份。'))

    const actions = element('div', 'settings-backup-actions')
    const exportButton = element('button', 'settings-button settings-button-primary', '下载整库备份')
    exportButton.type = 'button'
    exportButton.addEventListener('click', async () => {
      exportButton.disabled = true
      try {
        const backup = await api('/api/backup')
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
        const href = URL.createObjectURL(blob)
        const link = element('a')
        link.href = href
        const date = new Intl.DateTimeFormat('sv-SE', { timeZone: usage?.zone || 'Asia/Shanghai' }).format(new Date())
        link.download = `zheye-library-${date}.json`
        document.body.append(link)
        link.click()
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(href), 1000)
        setStatus('整库备份已下载。')
      } catch (error) {
        setStatus(error.message || '导出备份失败。', true)
      } finally {
        exportButton.disabled = false
      }
    })

    const importButton = element('button', 'settings-button settings-button-secondary', '选择备份文件')
    importButton.type = 'button'
    const fileInput = element('input', 'settings-file-input')
    fileInput.type = 'file'
    fileInput.accept = '.json,application/json'
    fileInput.setAttribute('aria-hidden', 'true')
    fileInput.tabIndex = -1
    importButton.addEventListener('click', () => fileInput.click())
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0]
      if (!file) return
      let backup
      try {
        backup = JSON.parse(await file.text())
        if (backup.format !== 'zheye' || backup.version !== 1 || !Array.isArray(backup.stories) || !Array.isArray(backup.media)) {
          throw new Error('这不是有效的折页整库备份。')
        }
      } catch (error) {
        setStatus(error.message || '无法读取备份文件。', true)
        fileInput.value = ''
        return
      }
      const replace = window.confirm(`恢复 ${backup.stories.length} 个故事？\n\n选择「确定」将替换本地同 ID 故事。选择「取消」将导入为新副本。`)
      const restoreProfiles = window.confirm('同时恢复备份中的服务商和预算设置？\n\nAPI 密钥不会从备份恢复，现有密钥会保留。')
      importButton.disabled = true
      try {
        const mode = replace ? 'replace' : 'merge'
        const query = `?mode=${mode}${restoreProfiles ? '&settings=1' : ''}`
        await syncState(await api(`/api/backup${query}`, backup))
        statusMessage = `备份已恢复，共导入 ${backup.stories.length} 个故事。`
        render()
      } catch (error) {
        setStatus(error.message || '恢复备份失败。', true)
      } finally {
        importButton.disabled = false
        fileInput.value = ''
      }
    })
    actions.append(exportButton, importButton, fileInput)
    section.append(actions)
    const note = element('aside', 'settings-backup-note')
    note.append(element('strong', '', '恢复说明'), element('p', '', '同 ID 故事默认导入为副本，可避免覆盖现有内容。选择替换模式时才会覆盖同 ID 故事。'))
    section.append(note)
    panel.replaceChildren(section)
  }

  async function request(method, path, body) {
    if (method === 'GET' || method === 'POST') return api(path, body)
    const response = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || `请求失败（HTTP ${response.status}）。`)
    return result
  }

  function render() {
    profileForm()
    budgetForm()
    usagePanel()
    backupPanel()
    if (statusMessage) setStatus(statusMessage)
    setTab(activeTab)
  }

  dialog.querySelector('.settings-close').addEventListener('click', close)
  dialog.addEventListener('click', event => {
    if (event.target === dialog) close()
  })
  dialog.addEventListener('close', () => {
    dialog.remove()
  }, { once: true })
  const tabs = [...dialog.querySelectorAll('[data-tab]')]
  for (const button of tabs) {
    button.addEventListener('click', () => setTab(button.dataset.tab))
    button.addEventListener('keydown', event => {
      const index = tabs.indexOf(button)
      const keyTargets = {
        ArrowRight: (index + 1) % tabs.length,
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }
      const next = keyTargets[event.key]
      if (next < 0) return
      event.preventDefault()
      tabs[next].focus()
      setTab(tabs[next].dataset.tab)
    })
  }
  render()
  dialog.showModal()
  void loadUsageForDay('')
  return dialog
}
