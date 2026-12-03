import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AppError, connection, generateImage, generateText, imageModels, listModels, nativeSpriteAlpha, presets, publicConnection, string } from './lib/providers.mjs'
import { calculateCost, estimateCost, openStore, settingsFrom } from './lib/store.mjs'
import { ancestry, castFor, digest, draftKey, makeStory, nextNodeId, nodeOf, panelPosition, parseSections, promptFor, readerNode, storyCharacters, storyDetails } from './lib/story.mjs'
import { artRequest, applyArt } from './lib/visuals.mjs'
import { enrich, recentModels } from './lib/catalog.mjs'
import { prepareImages } from './lib/assets.mjs'
import { demos, upgradeDemo } from './lib/demos.mjs'
import { backupLimit, isId, makeBackup, restoreBackup } from './lib/backup.mjs'

const project = import.meta.dirname
const require = createRequire(import.meta.url)
const hostNames = new Set(['127.0.0.1', 'localhost', '[::1]'])
const types = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  webp: 'image/webp', png: 'image/png', svg: 'image/svg+xml', woff2: 'font/woff2' }
const sourceFiles = new Map([['/', 'index.html'], ['/app.js', 'app.js'], ['/settings.js', 'settings.js'],
  ['/settings.css', 'settings.css'], ['/style.css', 'style.css'], ['/title.js', 'title.js'], ['/title.css', 'title.css'],
  ['/reader.js', 'reader.js'], ['/reader.css', 'reader.css'], ['/game-art.js', 'game-art.js'], ['/hosted.css', 'hosted.css']])
const vendorFiles = new Map([['/vendor/materialize.min.css', 'css/materialize.min.css'],
  ['/vendor/materialize.min.js', 'js/materialize.min.js']])
const stamp = () => new Date().toISOString()

function rpassUsage(result) {
  const usage = { ...result.usage }
  if (Number.isFinite(result.pointsDeducted) && result.pointsDeducted >= 0) usage.points = result.pointsDeducted
  if (Number.isFinite(result.remainingPoints) && result.remainingPoints >= 0) usage.remainingPoints = result.remainingPoints
  if (result.model) usage.model = string(result.model, 180)
  return Object.keys(usage).length ? usage : null
}

const hostErrors = {
  400: 'RAI 不接受本次生成参数。请检查模型和输出上限。', 401: 'RPass 会话已失效，请返回 RAI 重新登录。',
  402: 'RAI 积分不足。可以先玩已生成的剧情，不会自动重试。', 403: '此 RAI 账户没有这个模型的使用权限。',
  409: '本次生成未完成，原来的进度已保留。', 429: '此 RAI 账户已达调用或模型额度上限。',
  502: 'RAI 未返回完整的生成结果，请核对用量后再手动重试。', 503: 'RAI 暂时无法生成或结算，请稍后核对用量。',
}

function send(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(value))
}

async function bodyOf(request, limit = 256 * 1024) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new AppError(415, '此操作需要 JSON 格式。')
  if (Number(request.headers['content-length']) > limit) {
    request.resume()
    throw new AppError(413, '文件或请求内容过大。')
  }
  if (request.body !== undefined) {
    if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) throw new AppError(400, 'JSON 内容无效。')
    if (Buffer.byteLength(JSON.stringify(request.body)) > limit) throw new AppError(413, '文件或请求内容过大。')
    return request.body
  }
  const chunks = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > limit) {
      request.resume()
      throw new AppError(413, '文件或请求内容过大。')
    }
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks, length).toString('utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    return value
  } catch { throw new AppError(400, 'JSON 内容无效。') }
}

export async function staticFile(request, response, path) {
  const asset = /^\/assets\/[a-z\d-]+\.(?:webp|png|svg|woff2)$/.test(path)
  const icon = /^\/icons\/[a-z\d-]+\.svg$/.test(path)
  const source = sourceFiles.get(path)
  const vendor = vendorFiles.get(path)
  if (!asset && !icon && !source && !vendor) throw new AppError(404, '页面不存在。')
  const file = vendor ? require.resolve(`@materializecss/materialize/dist/${vendor}`) :
    icon ? join(require.resolve('lucide-static/package.json'), '..', path.slice(1)) : join(project, 'public', source ?? path.slice(1))
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) throw new AppError(404, '文件不存在。')
  response.writeHead(200, { 'Content-Type': types[file.split('.').at(-1)], 'Content-Length': info.size,
    'Cache-Control': source || vendor ? 'no-cache' : 'public, max-age=86400' })
  if (request.method === 'HEAD') response.end()
  else {
    const stream = createReadStream(file)
    stream.on('error', () => response.destroy())
    response.on('close', () => stream.destroy())
    stream.pipe(response)
  }
}

function demoAsset(story, name, basePath) {
  const demo = story.demo === true ? story.id : story.demo
  return demo && ['demo-coast', 'demo-glass', 'demo-orbit'].includes(demo) ? `${basePath}/assets/${demo}-${name}.webp` : ''
}

export function gameLibrary(directory, host) {
  const store = openStore(directory)
  const jobs = new Map()
  const primaryText = host ? 'rpass-text' : 'mirrorium'
  const primaryImage = host ? 'rpass-image' : 'umapis'
  const basePath = host ? (host.basePath || '/galgame/').replace(/\/+$/, '') : ''
  function localKey(profile) {
    if (!profile || profile.key || host) return profile
    const preset = profile.id === primaryImage ? presets[1] : profile.id === primaryText ? presets[0] : null
    if (!preset || preset.base !== profile.base || preset.protocol !== profile.protocol || preset.kind !== profile.kind) return profile
    const env = `GAL_${profile.id.toUpperCase()}_KEY`
    let key = process.env[env]
    if (!key) try { key = readFileSync(process.env[`${env}_FILE`] || join(directory, `${profile.id}.key`), 'utf8').trim() }
    catch (error) { if (error.code !== 'ENOENT') throw new AppError(500, '无法读取预设的服务端密钥文件。') }
    return key ? { ...profile, key } : profile
  }
  const profiles = () => host ? ['text', 'image'].map(kind => ({ id: `rpass-${kind}`, kind, name: 'RPass',
    model: host[`${kind}Model`] || '', ready: Boolean(host[`${kind}Model`]), prices: { input: null, output: null, image: null } })) : store.profiles().map(item => publicConnection(localKey(item)))
  let restoring = false

  function seed() {
    store.transaction(() => {
      if (!store.initialized()) {
        if (!host) {
          store.saveProfile(connection({ ...presets[0], id: primaryText }))
          store.saveProfile(connection({ ...presets[1], id: primaryImage }))
        }
        store.saveSettings({ ...store.settings(), textId: primaryText, imageId: primaryImage })
        for (const story of demos()) store.saveStory(story)
      }
      for (const story of store.stories()) if (upgradeDemo(story)) store.saveStory(story)
      store.markInterrupted()
    })
  }

  function requireStory(id) {
    const story = store.story(id)
    if (!story) throw new AppError(404, '找不到这个故事。')
    return story
  }

  function requireNode(story, id = story.current) {
    const node = nodeOf(story, id)
    if (!node) throw new AppError(404, '找不到这个小节。')
    return node
  }

  function activeProfile(kind, limits) {
    if (host) {
      const profile = profiles().find(item => item.kind === kind)
      if (!profile.ready) throw new AppError(409, '此类生成尚未在 RAI 开通。')
      return profile
    }
    const profile = localKey(store.profile(kind === 'text' ? limits.textId : limits.imageId))
    if (!profile || !publicConnection(profile).ready) throw new AppError(409, `请先设置可用的${kind === 'text' ? '文本' : '生图'} API 和模型。`)
    return profile
  }

  function simpleStory(story) {
    const { id, title, genre, description, root, playedAt, updatedAt, demo } = story
    const first = nodeOf(story, root)
    const image = story.art.cover || (first && story.art.scenes?.[`scene:${first.scene.key}`])
    return { id, title, genre, description, playedAt, updatedAt, demo: Boolean(demo), generated: Boolean(root),
      cover: image ? `${basePath}/api/media/${image}/0` : demoAsset(story, 'cover', basePath) }
  }

  const jobInfo = job => job?.public ?? null
  const hasRead = node => Boolean(node.visitedAt || node.position > 0)
  const chapter = ({ id, title, via, revision }) => ({ id, title, via, ...(revision && { revision }) })
  function readerData(story) {
    const { nodes, ...data } = story
    const node = nodeOf(story, story.current)
    const path = node ? ancestry(story, node) : []
    const scene = node && story.art.scenes?.[`scene:${node.scene.key}`]
    return {
      ...data, characters: storyCharacters(story), stats: story.stats ?? [], autoArt: story.autoArt === true,
      art: { ...story.art, portraits: story.art.portraits ?? {} }, cover: simpleStory(story).cover,
      cast: castFor(story, path), node: node && readerNode(story, node, path), path: path.map(chapter),
      visited: Object.values(nodes).filter(hasRead).sort((left, right) => (right.visitedAt ?? '').localeCompare(left.visitedAt ?? '')).map(chapter),
      scene: scene ? `${basePath}/api/media/${scene}/0` : demoAsset(story, 'scene', basePath),
      bundles: story.art.assets.map(id => store.bundle(id)).filter(Boolean).reverse(), job: jobInfo(jobs.get(story.id)),
    }
  }

  function assertIdle(id) {
    if (jobs.get(id)?.public.status === 'pending') throw new AppError(409, '此故事正在生成，请等候或取消后再操作。')
  }

  function selectNode(story, node, position = node.position) {
    const now = stamp()
    story.current = node.id
    story.playedAt = now
    story.updatedAt = now
    node.visitedAt = now
    node.position = panelPosition(node, position)
    store.saveStory(story)
  }

  function startJob(story, profile, label, estimate, limits, execute) {
    assertIdle(story.id)
    const call = store.reserve(profile, label, estimate, limits)
    const task = { id: call.id, kind: profile.kind, label, status: 'pending', startedAt: call.stamp }
    const controller = new AbortController()
    jobs.set(story.id, { public: task, controller })
    void (async () => {
      let actual = null
      let priced = { cost: null, source: 'configured' }
      try {
        const book = (usage, imageReturned) => {
          actual = usage
          priced = calculateCost(profile, usage, imageReturned)
        }
        const commit = await execute(controller.signal, book)
        if (controller.signal.aborted) throw new AppError(409, '生成已取消。可在用量页查看此调用。')
        store.transaction(() => {
          commit(requireStory(story.id))
          store.finish(call, 'complete', actual, priced.cost, priced.source)
        })
        task.status = 'complete'
      } catch (error) {
        const rejected = error.rejected || (host && [400, 401, 402, 403, 429].includes(error.statusCode))
        const status = actual !== null || priced.cost !== null ? 'invalid' : rejected ? 'rejected' : 'uncertain'
        store.finish(call, status, actual, priced.cost, priced.source)
        task.status = controller.signal.aborted ? 'canceled' : 'failed'
        task.error = error instanceof AppError ? error.message : (host && hostErrors[error.statusCode]) || '生成时遇到错误，已保留原来的进度。'
        if (!(error instanceof AppError)) console.error('Generation failed:', error.code || error.name)
      }
      task.finishedAt = stamp()
    })()
    return task
  }

  const findRevision = (story, id, key) => Object.values(story.nodes).find(node => node.revision?.of === id && node.revision.key === key)

  function selectRevision(story, source, replacement) {
    if (story.current !== source.id) return
    story.current = replacement.id
    if (hasRead(source)) replacement.visitedAt ??= stamp()
  }

  function startText(story, input, context) {
    const revising = input.mode === 'revise'
    const upcoming = input.mode === 'upcoming'
    const versioning = revising || upcoming
    if (versioning && typeof input.node !== 'string') throw new AppError(400, '请指定当前阅读的小节。')
    const opening = !story.root && !versioning
    const node = opening ? null : requireNode(story, input.node)
    if (upcoming && !node.next) throw new AppError(409, '此小节没有可改写的自由续页。')
    const base = upcoming ? requireNode(story, node.next) : node
    const note = string(input.note, 800)
    const settingsKey = draftKey(story, note)
    const key = upcoming ? digest(`upcoming:${settingsKey}`).slice(0, 32) : settingsKey
    const mode = opening ? 'opening' : revising ? 'revise' : upcoming ? 'upcoming' : 'branch'
    const requestKey = JSON.stringify([mode, node?.id, key])
    const pending = jobs.get(story.id)
    if (pending?.public.status === 'pending' && pending.requestKey === requestKey) return pending.public
    assertIdle(story.id)
    if (versioning) {
      const replacement = findRevision(story, base.id, key)
      if (revising && story.current === replacement?.id) return { reused: true }
      if (story.current !== node.id) throw new AppError(409, '当前阅读的小节已切换，请返回后再试。')
      if (replacement) {
        if (upcoming) {
          if (node.preferredNext === replacement.id) return { reused: true }
          node.preferredNext = replacement.id
        } else selectRevision(story, node, replacement)
        story.updatedAt = stamp()
        store.saveStory(story)
        return { reused: true }
      }
    } else if (node) {
      if (node.next) return { reused: true }
      if (node.ending) throw new AppError(409, '此路线已到结局。可以回到上一个小节选择其他路线。')
      if (Object.hasOwn(node.drafts, key)) {
        if (node.activeDraft !== key) {
          node.activeDraft = key
          story.updatedAt = stamp()
          store.saveStory(story)
        }
        return { reused: true }
      }
    }
    const limits = store.settings()
    const profile = activeProfile('text', limits)
    const linear = opening || (revising && Boolean(node.next))
    const slots = linear ? [0, 1] : versioning ? [0] : [0, 1, 2]
    const prompt = promptFor(story, node, slots, note, mode)
    const maxOutput = limits.maxOutput
    const label = opening ? '生成开场两节' : `${node.title} · ${revising ? '改写当前小节' : upcoming ? '改写下一小节' : note ? '修订三条分支' : '预写三条分支'}`
    const task = startJob(story, profile, label,
      estimateCost(profile, prompt, maxOutput), limits, async (signal, book) => {
        const result = host ? await host.generateText(context, { prefix: prompt.prefix, tail: prompt.tail, cacheKey: prompt.cacheId, maxOutput, signal }) : await generateText(profile, prompt, maxOutput, signal)
        book(host ? rpassUsage(result) : result.usage ?? null)
        if (result.error) throw new AppError(502, result.error)
        const sections = parseSections(result.text, slots, { linear, story, node, mode })
        return latest => {
          const source = base && requireNode(latest, base.id)
          if ((opening && latest.root) || (versioning && findRevision(latest, source.id, key)) ||
              (mode === 'branch' && Object.hasOwn(source.drafts, key))) return
          const ids = slots.map(() => randomUUID())
          for (const { slot, ...section } of sections) {
            const id = ids[slot]
            const parent = linear && slot === 1 ? ids[0] : versioning ? source.parent : source?.id ?? ''
            const via = mode === 'branch' ? source.choices[slot] : versioning && slot === 0 ? source.via : ''
            latest.nodes[id] = { ...section, id, parent, via, next: linear && slot === 0 ? ids[1] : '', position: 0, visitedAt: null,
              ...(versioning && slot === 0 && { revision: { of: source.id, key, note } }) }
          }
          if (opening) {
            latest.root = ids[0]
            latest.current = ids[0]
          } else if (upcoming) {
            requireNode(latest, node.id).preferredNext = ids[0]
          } else if (revising) {
            selectRevision(latest, source, latest.nodes[ids[0]])
          } else {
            source.drafts[key] = { note, ids }
            source.activeDraft = key
          }
          latest.updatedAt = stamp()
          store.saveStory(latest)
        }
      })
    jobs.get(story.id).requestKey = requestKey
    return task
  }

  function artCast(story, input) {
    return castFor(story, ancestry(story, nodeOf(story, input.node || story.current)))
  }

  function artSettings(story, bundle, input, cast = artCast(story, input)) {
    const illustrated = { ...story, cast, characters: cast }
    applyArt(illustrated, bundle, input)
    story.art = illustrated.art
    story.updatedAt = stamp()
    store.saveStory(story)
  }

  function startImage(story, input, context) {
    assertIdle(story.id)
    const limits = store.settings()
    const cast = artCast(story, input)
    const art = artRequest({ ...story, cast, characters: cast }, input, host ? host.transparentSprites === true : nativeSpriteAlpha(store.profile(limits.imageId)))
    if (input.refresh !== true && !string(input.note, 800)) {
      const already = art.shape === 'cover' ? story.art.cover : art.shape === 'scene' && story.art.scenes[art.target]
      if (already) return { reused: true }
    }
    const profile = activeProfile('image', limits)
    const signature = digest(JSON.stringify([profile.base, profile.model, profile.quality, profile.size, profile.protocol, art.prompt]))
    const exists = input.refresh !== true && story.art.assets.map(id => store.bundle(id)).find(bundle => bundle?.signature === signature)
    if (exists) {
      artSettings(story, exists, input, cast)
      return { reused: true }
    }
    return startJob(story, profile, art.label, estimateCost(profile), limits, async (signal, book) => {
      const result = host ? await host.generateImage(context, { prompt: art.prompt, shape: art.shape, transparent: art.transparent === true, signal }) : await generateImage(profile, art, signal)
      book(host ? rpassUsage(result) : result.usage ?? null, Boolean(result.bytes))
      if (result.error) throw new AppError(502, result.error)
      const images = await prepareImages(result.bytes, art.shape, art.transparent)
      const { prompt, ...meta } = art
      const bundle = { ...meta, id: randomUUID(), signature, createdAt: stamp() }
      return latest => {
        store.saveBundle(bundle, images)
        latest.art.assets.push(bundle.id)
        artSettings(latest, bundle, input, cast)
      }
    })
  }

  function libraryState() {
    return { stories: store.stories().map(simpleStory), settings: store.settings(), profiles: profiles(), ...(host ? { hosted: true, presets: [], imageModels: [] } : { presets, imageModels }) }
  }

  function respondBackup(response, story) {
    const backup = makeBackup(store, story)
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="zheye-${story ? story.id : 'library'}-${stamp().slice(0, 10)}.json"` })
    response.end(backup)
  }

  async function handle(request, response, url, context) {
      const path = url.pathname
      const method = request.method
      if (!path.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') throw new AppError(405, '不支持此操作。')
        return await staticFile(request, response, path)
      }
      if (method !== 'GET' && restoring) throw new AppError(423, '正在恢复备份，请稍候。')
      if (host && (path === '/api/models' || path.startsWith('/api/profiles') || path === '/api/catalog' ||
          (method !== 'GET' && path.startsWith('/api/usage/')))) throw new AppError(403, 'RPass 管理此账户的模型和额度。')
      if (path === '/api/state' && method === 'GET') return send(response, libraryState())
      if (path === '/api/usage' && method === 'GET') {
        const day = url.searchParams.get('day')
        return send(response, store.usage(/^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined))
      }
      if (path === '/api/catalog' && method === 'GET') return send(response, await recentModels(url.searchParams))
      if (path === '/api/models' && method === 'POST') {
        const input = await bodyOf(request)
        const profile = connection(input, input.id ? store.profile(input.id) : null)
        return send(response, { base: profile.base, models: await enrich(await listModels(localKey(profile)), profile.base) })
      }
      if (path === '/api/backup' && method === 'GET') return respondBackup(response)
      if (path === '/api/backup' && method === 'POST') {
        if (host && url.searchParams.get('settings') === '1') throw new AppError(403, 'RPass 模式只恢复游戏和素材，不导入 API 或预算设置。')
        if ([...jobs.values()].some(job => job.public.status === 'pending')) throw new AppError(409, '请等待正在生成的故事完成，再恢复备份。')
        restoring = true
        try {
          const input = await bodyOf(request, backupLimit)
          const mode = url.searchParams.get('mode')
          const count = await restoreBackup(store, input, mode, url.searchParams.get('settings') === '1')
          if (mode === 'replace') for (const story of input.stories) jobs.delete(story.id)
          return send(response, { count })
        } finally { restoring = false }
      }
      if (path === '/api/settings' && method === 'PUT') {
        const settings = settingsFrom(await bodyOf(request))
        if (host && (settings.textId !== primaryText || settings.imageId !== primaryImage || settings.dailyMoney !== null)) throw new AppError(400, 'RPass 模式仅能调整游戏调用次数与输出上限。')
        if (!host) for (const kind of ['text', 'image']) {
          const id = settings[`${kind}Id`]
          if (id && (!isId(id) || store.profile(id)?.kind !== kind)) throw new AppError(400, '指定的 API 不存在。')
        }
        store.saveSettings(settings)
        return send(response, libraryState())
      }
      if (path === '/api/profiles' && method === 'POST') {
        const input = await bodyOf(request)
        const previous = isId(input.id) ? store.profile(input.id) : null
        const profile = connection({ ...input, id: previous?.id ?? randomUUID() }, previous)
        if (previous && previous.kind !== profile.kind) throw new AppError(400, '请为不同用途添加一个新的 API。')
        store.transaction(() => {
          store.saveProfile(profile)
          const settings = store.settings()
          if (input.active || !settings[`${profile.kind}Id`]) store.saveSettings({ ...settings, [`${profile.kind}Id`]: profile.id })
        })
        return send(response, { profile: publicConnection(localKey(profile)), state: libraryState() })
      }
      const profile = /^\/api\/profiles\/([a-z\d_-]+)$/.exec(path)
      if (profile && method === 'DELETE') {
        const id = profile[1]
        store.transaction(() => {
          store.deleteProfile(id)
          const settings = store.settings()
          for (const kind of ['textId', 'imageId']) if (settings[kind] === id) settings[kind] = ''
          store.saveSettings(settings)
        })
        return send(response, libraryState())
      }
      const cost = /^\/api\/usage\/([a-z\d_-]+)$/.exec(path)
      if (cost && method === 'PUT') {
        store.reconcile(cost[1], (await bodyOf(request)).cost)
        return send(response, { ok: true })
      }
      const media = /^\/api\/media\/([a-z\d_-]+)\/([0-9])$/.exec(path)
      if (media && method === 'GET') {
        const bytes = store.image(media[1], Number(media[2]))
        if (!bytes) throw new AppError(404, '此素材已不存在。')
        if (url.searchParams.get('download') === '1') response.setHeader('Content-Disposition', `attachment; filename="${media[1]}-${media[2]}.webp"`)
        response.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': host ? 'private, no-store' : 'private, max-age=86400' })
        return response.end(bytes)
      }
      if (path === '/api/stories' && method === 'POST') {
        const input = await bodyOf(request)
        if (restoring) throw new AppError(423, '正在恢复备份，请稍候。')
        if (!profiles().some(profile => profile.id === store.settings().textId && profile.ready)) {
          throw new AppError(409, '请先连接文本 API，再开始新故事。')
        }
        const story = makeStory(storyDetails(input))
        store.saveStory(story)
        return send(response, readerData(story), 201)
      }
      const storyRoute = /^\/api\/stories\/([a-z\d_-]+)(?:\/([a-z]+))?$/.exec(path)
      if (storyRoute) {
        const [, id, action] = storyRoute
        if (method === 'GET') {
          const story = requireStory(id)
          if (action === 'backup') return respondBackup(response, story)
          if (!action) return send(response, readerData(story))
        }
        const input = await bodyOf(request)
        if (restoring) throw new AppError(423, '正在恢复备份，请稍候。')
        const story = requireStory(id)
        if (method === 'PUT' && !action) {
          assertIdle(id)
          store.saveStory({ ...story, ...storyDetails(input), updatedAt: stamp() })
          return send(response, readerData(requireStory(id)))
        }
        if (method === 'DELETE' && !action) {
          assertIdle(id)
          store.transaction(() => {
            store.deleteStory(id)
            const used = new Set(store.stories().flatMap(item => item.art.assets))
            for (const asset of story.art.assets) if (!used.has(asset)) store.deleteBundle(asset)
          })
          jobs.delete(id)
          return send(response, { ok: true })
        }
        if (method === 'POST') {
          if (action === 'generate') return send(response, startText(story, input, context), 202)
          if (action === 'image') return send(response, startImage(story, input, context), 202)
          if (action === 'cancel') {
            const job = jobs.get(id)
            if (job?.public.status === 'pending' && job.public.id === input.id) job.controller.abort()
            return send(response, jobInfo(job))
          }
          if (action === 'art') {
            const bundle = story.art.assets.includes(input.id) && store.bundle(input.id)
            if (!bundle) throw new AppError(404, '找不到此故事的素材。')
            artSettings(story, bundle, input)
            return send(response, readerData(story))
          }
          if (action === 'move') {
            const current = requireNode(story)
            const move = input.action
            let node = current
            if (move === 'jump') {
              if (!isId(input.node)) throw new AppError(400, '请选择要返回的小节。')
              node = requireNode(story, input.node)
              if (!hasRead(node) && !ancestry(story, current).includes(node)) throw new AppError(409, '这条路线尚未阅读。')
            } else {
              if (!['panel', 'draft', 'next', 'child'].includes(move)) throw new AppError(400, '不支持此阅读操作。')
              if (current.id !== input.node) throw new AppError(409, '当前小节已在其他页面切换。')
              if (move === 'next') {
                const next = nextNodeId(current)
                if (!next) throw new AppError(409, '此小节没有自由续页。')
                node = requireNode(story, next)
              }
              if (move === 'child') {
                if (!Number.isInteger(input.index) || input.index < 0 || input.index > 2) throw new AppError(400, '请选择有效的分支。')
                if (input.draft !== undefined && input.draft !== current.activeDraft) throw new AppError(409, '当前分支版本已变化。')
                const target = current.drafts[current.activeDraft]?.ids[input.index]
                if (!target) throw new AppError(409, '请先生成本节的分支。')
                node = requireNode(story, target)
              }
              if (move === 'draft') {
                if (!isId(input.draft) || !Object.hasOwn(current.drafts, input.draft)) throw new AppError(409, '找不到此分支版本。')
                current.activeDraft = input.draft
              }
              if (move === 'panel' && input.position !== undefined && !Number.isInteger(input.position)) throw new AppError(400, '请指定有效的对白位置。')
            }
            if (move === 'draft') {
              story.updatedAt = stamp()
              store.saveStory(story)
            } else {
              if (move === 'next' || move === 'child') current.visitedAt ??= stamp()
              selectNode(story, node, move === 'panel' ? input.position : undefined)
            }
            if ((move === 'next' || move === 'child') && !node.ending && !node.next && !node.activeDraft &&
                store.settings().prewrite && jobs.get(id)?.public.status !== 'pending') {
              try { startText(story, { node: node.id }, context) }
              catch (error) {
                if (!(error instanceof AppError)) throw error
                const now = stamp()
                jobs.set(id, { public: { id: randomUUID(), kind: 'text', label: `${node.title} · 预写三条分支`,
                  status: 'failed', startedAt: now, finishedAt: now, error: error.message } })
              }
            }
            return send(response, readerData(story))
          }
        }
      }
      throw new AppError(404, '此操作不存在。')
  }

  try { seed() } catch (error) { store.close(); throw error }
  return { handle, close: store.close, busy: () => restoring || [...jobs.values()].some(job => job.public.status === 'pending') }
}

export function gameHeaders(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Referrer-Policy', 'no-referrer')
  response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'")
}

export function gameError(response, error) {
  if (!response.headersSent) send(response, { error: error instanceof AppError ? error.message : '应用处理请求时出错。' }, error instanceof AppError ? error.status : 500)
  if (!(error instanceof AppError)) console.error('Request failed:', error.code || error.name)
}

export async function startGame({ directory = process.env.GAL_DATA_DIR || join(project, '.data'), port = Number(process.env.GAL_PORT || 4173) } = {}) {
  let library
  const server = createServer(async (request, response) => {
    gameHeaders(response)
    try {
      const origin = new URL(`http://${request.headers.host || '/'}`)
      if (!hostNames.has(origin.hostname) || Number(origin.port) !== server.address().port) throw new AppError(403, '此服务仅在本机访问。')
      const url = new URL(request.url, origin)
      if (url.origin !== origin.origin || request.headers['sec-fetch-site'] === 'cross-site' ||
          (request.headers.origin && request.headers.origin !== origin.origin)) throw new AppError(403, '请求来源与本机应用不一致。')
      await library.handle(request, response, url)
    } catch (error) {
      gameError(response, error)
    }
  })

  try {
    await new Promise((done, fail) => server.listen(port, '127.0.0.1', done).once('error', fail))
    library = gameLibrary(directory)
  } catch (error) {
    server.close()
    library?.close()
    throw error
  }
  return { server, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(done => server.close(() => { library.close(); done() })) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const app = await startGame()
  console.log(`折页 ${app.url}`)
}
