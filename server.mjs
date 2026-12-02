import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AppError, connection, generateImage, generateText, imageModels, listModels, presets, publicConnection, string } from './lib/providers.mjs'
import { calculateCost, estimateCost, openStore, settingsFrom } from './lib/store.mjs'
import { ancestry, artRequest, digest, makeStory, nodeOf, parseSections, promptFor, storyDetails } from './lib/story.mjs'
import { enrich, recentModels } from './lib/catalog.mjs'
import { prepareImages } from './lib/assets.mjs'
import { demos } from './lib/demos.mjs'
import { backupLimit, isId, makeBackup, restoreBackup } from './lib/backup.mjs'

const project = import.meta.dirname
const hostNames = new Set(['127.0.0.1', 'localhost', '[::1]'])
const types = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  webp: 'image/webp', png: 'image/png', svg: 'image/svg+xml', woff2: 'font/woff2' }
const sourceFiles = new Map([['/', 'index.html'], ['/app.js', 'app.js'], ['/settings.js', 'settings.js'],
  ['/settings.css', 'settings.css'], ['/style.css', 'style.css']])
const vendorFiles = new Map([['/vendor/materialize.min.css', 'css/materialize.min.css'],
  ['/vendor/materialize.min.js', 'js/materialize.min.js']])
const stamp = () => new Date().toISOString()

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

async function staticFile(request, response, path) {
  const asset = /^\/assets\/[a-z\d-]+\.(?:webp|png|svg|woff2)$/.test(path)
  const icon = /^\/icons\/[a-z\d-]+\.svg$/.test(path)
  const source = sourceFiles.get(path)
  const vendor = vendorFiles.get(path)
  if (!asset && !icon && !source && !vendor) throw new AppError(404, '页面不存在。')
  const file = vendor ? join(project, 'node_modules', '@materializecss', 'materialize', 'dist', vendor) :
    icon ? join(project, 'node_modules', 'lucide-static', path.slice(1)) : join(project, 'public', source ?? path.slice(1))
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

function demoAsset(story, name) {
  const demo = story.demo === true ? story.id : story.demo
  return demo && ['demo-coast', 'demo-glass', 'demo-orbit'].includes(demo) ? `/assets/${demo}-${name}.webp` : ''
}

export async function startGame({ directory = process.env.GAL_DATA_DIR || join(project, '.data'), port = Number(process.env.GAL_PORT || 4173) } = {}) {
  const store = openStore(directory)
  const jobs = new Map()
  const primaryText = 'mirrorium'
  const primaryImage = 'umapis'
  let restoring = false

  function seed() {
    store.transaction(() => {
      if (!store.initialized()) {
        const starter = (preset, id, key = '') => connection({ ...preset, id, key })
        store.saveProfile(starter(presets[0], primaryText, process.env.GAL_MIRRORIUM_KEY))
        store.saveProfile(starter(presets[1], primaryImage, process.env.GAL_UMAPIS_KEY))
        store.saveSettings({ ...store.settings(), textId: primaryText, imageId: primaryImage })
        for (const story of demos()) store.saveStory(story)
      }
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
    const profile = store.profile(kind === 'text' ? limits.textId : limits.imageId)
    if (!profile || !publicConnection(profile).ready) throw new AppError(409, `请先设置可用的${kind === 'text' ? '文本' : '生图'} API 和模型。`)
    return profile
  }

  function simpleStory(story) {
    const { id, title, genre, description, root, playedAt, updatedAt, demo } = story
    return { id, title, genre, description, playedAt, updatedAt, demo: Boolean(demo), generated: Boolean(root),
      cover: story.art.cover ? `/api/media/${story.art.cover}/0` : demoAsset(story, 'cover') }
  }

  const jobInfo = job => job?.public ?? null
  function readerData(story) {
    const { nodes, ...data } = story
    const node = nodeOf(story, story.current)
    const path = node ? ancestry(story, node) : []
    return {
      ...data, cover: simpleStory(story).cover, node, path: path.map(item => ({ id: item.id, title: item.title, via: item.via })),
      visited: Object.values(nodes).filter(item => item.visitedAt).sort((left, right) => right.visitedAt.localeCompare(left.visitedAt))
        .map(item => ({ id: item.id, title: item.title, via: item.via })),
      scene: node && story.art.scenes[`scene:${node.scene.key}`] ? `/api/media/${story.art.scenes[`scene:${node.scene.key}`]}/0` : demoAsset(story, 'scene'),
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
    node.position = Math.max(0, Math.min(node.panels.length - 1, position || 0))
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
        const status = actual !== null || priced.cost !== null ? 'invalid' : error.rejected ? 'rejected' : 'uncertain'
        store.finish(call, status, actual, priced.cost, priced.source)
        task.status = controller.signal.aborted ? 'canceled' : 'failed'
        task.error = error instanceof AppError ? error.message : '生成时遇到错误，已保留原来的进度。'
        if (!(error instanceof AppError)) console.error('Generation failed:', error.message)
      }
      task.finishedAt = stamp()
    })()
    return task
  }

  function startText(story, input) {
    assertIdle(story.id)
    const opening = !story.root
    const node = opening ? null : requireNode(story, input.node)
    if (node?.ending) throw new AppError(409, '此路线已到结局。可以回到上一个小节选择其他路线。')
    const note = string(input.note, 800)
    const key = digest(JSON.stringify([note, storyDetails(story)])).slice(0, 32)
    if (node && Object.hasOwn(node.drafts, key)) {
      node.activeDraft = key
      store.saveStory(story)
      return { reused: true }
    }
    const limits = store.settings()
    const profile = activeProfile('text', limits)
    const slots = opening ? [0] : [0, 1, 2]
    const prompt = promptFor(story, node, slots, note)
    const maxOutput = opening ? Math.min(4096, limits.maxOutput) : limits.maxOutput
    return startJob(story, profile, opening ? '生成序章' : `${node.title} · ${note ? '修订三条分支' : '预写三条分支'}`,
      estimateCost(profile, prompt, maxOutput), limits, async (signal, book) => {
        const result = await generateText(profile, prompt, maxOutput, signal)
        book(result.usage)
        if (result.error) throw new AppError(502, result.error)
        const sections = parseSections(result.text, slots)
        return latest => {
          const ids = []
          for (const { slot, ...section } of sections) {
            const id = randomUUID()
            latest.nodes[id] = { ...section, id, parent: node?.id ?? '', via: node ? node.choices[slot] : '', position: 0, visitedAt: null }
            ids[slot] = id
          }
          latest.updatedAt = stamp()
          if (opening) {
            latest.root = ids[0]
            selectNode(latest, latest.nodes[ids[0]], 0)
          } else {
            const parent = requireNode(latest, node.id)
            parent.drafts[key] = { note, ids }
            parent.activeDraft = key
            store.saveStory(latest)
          }
        }
      })
  }

  function artSettings(story, bundle, input) {
    if (bundle.shape === 'cover') story.art.cover = bundle.id
    if (bundle.shape === 'scene') story.art.scenes[input.node ? `scene:${requireNode(story, input.node).scene.key}` : bundle.target] = bundle.id
    if (bundle.shape === 'sheet' && input.character) {
      const name = string(input.character, 50)
      if (!story.characters.some(person => person.name === name) || !Number.isInteger(input.tile) || input.tile < 1 || input.tile > 9) {
        throw new AppError(400, '请选择一个角色和一张裁切图。')
      }
      story.art.portraits ??= {}
      story.art.portraits[`person:${name}`] = { id: bundle.id, tile: input.tile }
    }
    story.updatedAt = stamp()
    store.saveStory(story)
  }

  function startImage(story, input) {
    assertIdle(story.id)
    const art = artRequest(story, input)
    if (input.refresh !== true && !string(input.note, 800)) {
      const already = art.shape === 'cover' ? story.art.cover : story.art.scenes[art.target]
      if (already) return { reused: true }
    }
    const limits = store.settings()
    const profile = activeProfile('image', limits)
    const signature = digest(JSON.stringify([profile.base, profile.model, profile.quality, profile.size, profile.protocol, art.prompt]))
    const exists = input.refresh !== true && story.art.assets.map(id => store.bundle(id)).find(bundle => bundle?.signature === signature)
    if (exists) {
      artSettings(story, exists, input)
      return { reused: true }
    }
    return startJob(story, profile, art.label, estimateCost(profile), limits, async (signal, book) => {
      const result = await generateImage(profile, art.prompt, art.shape, signal)
      book(result.usage, Boolean(result.bytes))
      if (result.error) throw new AppError(502, result.error)
      const images = await prepareImages(result.bytes, art.shape)
      const { prompt, ...meta } = art
      const bundle = { ...meta, id: randomUUID(), signature, createdAt: stamp() }
      return latest => {
        store.saveBundle(bundle, images)
        latest.art.assets.push(bundle.id)
        artSettings(latest, bundle, { node: input.node })
      }
    })
  }

  function libraryState() {
    return { stories: store.stories().map(simpleStory), settings: store.settings(), profiles: store.profiles().map(publicConnection), presets, imageModels }
  }

  function respondBackup(response, story) {
    const backup = makeBackup(store, story)
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="zheye-${story ? story.id : 'library'}-${stamp().slice(0, 10)}.json"` })
    response.end(backup)
  }

  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'")
    try {
      const origin = new URL(`http://${request.headers.host || '/'}`)
      if (!hostNames.has(origin.hostname) || Number(origin.port) !== server.address().port) throw new AppError(403, '此服务仅在本机访问。')
      const url = new URL(request.url, origin)
      const path = url.pathname
      if (url.origin !== origin.origin || request.headers['sec-fetch-site'] === 'cross-site' ||
          (request.headers.origin && request.headers.origin !== origin.origin)) throw new AppError(403, '请求来源与本机应用不一致。')
      const method = request.method
      if (!path.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') throw new AppError(405, '不支持此操作。')
        return await staticFile(request, response, path)
      }
      if (method !== 'GET' && restoring) throw new AppError(423, '正在恢复备份，请稍候。')
      if (path === '/api/state' && method === 'GET') return send(response, libraryState())
      if (path === '/api/usage' && method === 'GET') {
        const day = url.searchParams.get('day')
        return send(response, store.usage(/^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined))
      }
      if (path === '/api/catalog' && method === 'GET') return send(response, await recentModels(url.searchParams))
      if (path === '/api/models' && method === 'POST') {
        const input = await bodyOf(request)
        const profile = connection(input, input.id ? store.profile(input.id) : null)
        return send(response, { base: profile.base, models: await enrich(await listModels(profile), profile.base) })
      }
      if (path === '/api/backup' && method === 'GET') return respondBackup(response)
      if (path === '/api/backup' && method === 'POST') {
        if ([...jobs.values()].some(job => job.public.status === 'pending')) throw new AppError(409, '请等待正在生成的故事完成，再恢复备份。')
        restoring = true
        try {
          const input = await bodyOf(request, backupLimit)
          return send(response, { count: await restoreBackup(store, input, url.searchParams.get('mode'), url.searchParams.get('settings') === '1') })
        } finally { restoring = false }
      }
      if (path === '/api/settings' && method === 'PUT') {
        const settings = settingsFrom(await bodyOf(request))
        for (const kind of ['text', 'image']) {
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
        return send(response, { profile: publicConnection(profile), state: libraryState() })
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
        response.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=86400' })
        return response.end(bytes)
      }
      if (path === '/api/stories' && method === 'POST') {
        if (!store.profiles().some(profile => profile.id === store.settings().textId && publicConnection(profile).ready)) {
          throw new AppError(409, '请先连接文本 API，再开始新故事。')
        }
        const story = makeStory(storyDetails(await bodyOf(request)))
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
          if (action === 'generate') return send(response, startText(story, input), 202)
          if (action === 'image') return send(response, startImage(story, input), 202)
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
            let node = requireNode(story)
            if (input.action === 'jump') {
              node = requireNode(story, input.node)
              if (!node.visitedAt && node.id !== story.root) throw new AppError(409, '这条路线尚未阅读。')
            }
            if (input.action === 'child') {
              if (node.id !== input.node || !Number.isInteger(input.index) || input.index < 0 || input.index > 2) throw new AppError(409, '当前小节或分支已变化。')
              const target = node.drafts[node.activeDraft]?.ids[input.index]
              if (!target) throw new AppError(409, '请先生成本节的分支。')
              node = requireNode(story, target)
            }
            if (input.action === 'draft') {
              if (node.id !== input.node || !Object.hasOwn(node.drafts, input.draft)) throw new AppError(409, '找不到此分支版本。')
              node.activeDraft = input.draft
            }
            if (input.action === 'panel' && node.id !== input.node) throw new AppError(409, '当前小节已在其他页面切换。')
            if (input.action === 'child' && !node.ending && store.settings().prewrite && jobs.get(id)?.public.status !== 'pending') {
              try { startText(story, { node: node.id }) }
              catch (error) {
                if (!(error instanceof AppError)) throw error
                const now = stamp()
                jobs.set(id, { public: { id: randomUUID(), kind: 'text', label: `${node.title} · 预写三条分支`,
                  status: 'failed', startedAt: now, finishedAt: now, error: error.message } })
              }
            }
            selectNode(story, node, input.action === 'panel' && Number.isInteger(input.position) ? input.position : undefined)
            return send(response, readerData(story))
          }
        }
      }
      throw new AppError(404, '此操作不存在。')
    } catch (error) {
      if (!response.headersSent) send(response, { error: error instanceof AppError ? error.message : '应用处理请求时出错。' }, error.status || 500)
      if (!(error instanceof AppError)) console.error('Request failed:', error.code || error.name)
    }
  })

  try {
    await new Promise((done, fail) => server.listen(port, '127.0.0.1', done).once('error', fail))
    seed()
  } catch (error) {
    server.close()
    store.close()
    throw error
  }
  return { server, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(done => server.close(() => { store.close(); done() })) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const app = await startGame()
  console.log(`折页 ${app.url}`)
}
