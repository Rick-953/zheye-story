import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'
import { test } from 'node:test'
import { restoreBackup, makeBackup } from '../lib/backup.mjs'
import { readUsage } from '../lib/providers.mjs'
import { digest, makeStory, promptFor, storyDetails } from '../lib/story.mjs'
import { calculateCost, estimateCost, openStore, settingsFrom } from '../lib/store.mjs'
import { startGame } from '../server.mjs'
import { createHostedGame } from '../hosted.mjs'

async function temporaryDirectory() {
  return mkdtemp(join(tmpdir(), 'story-test-'))
}

function removeTemporaryDirectory(t, directory) {
  t.after(() => rm(directory, { recursive: true, force: true }))
}

function priceProfile() {
  return { id: 'text-test', kind: 'text', name: 'Test', model: 'model', prices: {
    input: 1, output: 1, cacheRead: 0.1, cacheWrite: 2, image: null,
  } }
}

function requests(app) {
  return async (path, body, method = body === undefined ? 'GET' : 'POST', status = 200) => {
    const response = await fetch(`${app.url}${path}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) })
    const value = await response.json()
    assert.equal(response.status, status, value.error)
    return value
  }
}

async function mockGame(t) {
  const calls = []
  const replies = []
  const provider = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    calls.push({ path: request.url, input: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
    const reply = await replies.shift()
    response.writeHead(reply ? 200 : 400, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(reply ?? {}))
  })
  await new Promise((resolve, reject) => provider.listen(0, '127.0.0.1', resolve).once('error', reject))
  t.after(() => new Promise(resolve => provider.close(resolve)))
  const directory = await temporaryDirectory()
  const app = await startGame({ directory, port: 0 })
  t.after(() => app.close())
  removeTemporaryDirectory(t, directory)
  const send = requests(app)
  const base = `http://127.0.0.1:${provider.address().port}/v1`
  await send('/api/profiles', { kind: 'text', protocol: 'chat', base, model: 'local-text', active: true })
  return { send, calls, replies, base }
}

function textReply(sections) {
  return { choices: [{ message: { content: JSON.stringify({ sections }) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }
}

const options = ['继续前进', '询问来客', '暂时离开']
const panel = (text, stats = {}, cast = [], speaker = '') => ({ speaker, text, cast, stats })
const section = (slot, title, extra) => ({ slot, title, panels: [panel(`${title} · 开始。`), panel(`${title} · 继续。`)],
  memory: `${title} · 累计笔记。`, scene: { key: 'room', prompt: '安静的房间。' }, cast: [], choices: options, ending: false, ...extra })
const opening = (first, second) => [section(0, '抵达', { choices: [], ...first }), section(1, '来信', second)]
const siblings = (label, extras = []) => options.map((_, slot) => section(slot, `${label}-${slot}`, extras[slot]))
const stranger = { name: '阮青', info: '替雨夜送信的邮差', personality: '话少', look: '浅灰发，靛色雨衣' }
const cue = { name: stranger.name, expression: '平静', appearance: '雨天' }

async function waitForJob(send, path, status = 'complete') {
  for (let attempt = 0; attempt < 200; attempt++) {
    const reader = await send(path)
    if (reader.job?.status !== 'pending') {
      assert.equal(reader.job?.status, status, reader.job?.error)
      return reader
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('The local generation job did not finish.')
}

async function newStory(send, input = {}) {
  const story = await send('/api/stories', { title: '雨夜', premise: '停电的小站只能在雨夜收到信。', ...input }, 'POST', 201)
  return `/api/stories/${story.id}`
}

async function generate(game, path, sections, input = {}, status) {
  game.replies.push(textReply(sections))
  await game.send(`${path}/generate`, input, 'POST', 202)
  return waitForJob(game.send, path, status)
}

test('unknown costs cannot pass a money cap and unresolved reservations remain held', async t => {
  const directory = await temporaryDirectory(t)
  const store = openStore(directory)
  t.after(() => store.close())
  removeTemporaryDirectory(t, directory)
  const limits = { dailyText: 10, dailyImage: 10, dailyMoney: 0.05 }
  const profile = priceProfile()

  assert.equal(estimateCost({ ...profile, prices: { input: null, output: null } }, { prefix: '', tail: '' }, 512), null)
  assert.throws(() => settingsFrom({ dailyText: true, dailyImage: 1, maxOutput: 512 }), { status: 400 })
  assert.throws(() => settingsFrom({ dailyText: 1, dailyImage: 1, maxOutput: 512, dailyMoney: true }), { status: 400 })
  assert.throws(() => store.reserve(profile, 'unknown', null, limits), { status: 409 })
  assert.equal(store.usage().entries.length, 0)

  const call = store.reserve(profile, 'opening', 0.04, limits)
  store.finish(call, 'uncertain', null, null, 'configured')
  assert.equal(store.usage().totals.reserved, 0.04)
  assert.throws(() => store.reconcile(call.id, true), { status: 400 })
  assert.throws(() => store.reserve(profile, 'second', 0.02, limits), { status: 429 })
})

test('concurrent processes cannot reserve beyond the shared daily budget', async t => {
  const directory = await temporaryDirectory(t)
  const store = openStore(directory)
  store.close()
  const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)
  const limits = { dailyText: 10, dailyImage: 10, dailyMoney: 0.05 }
  const workerPath = new URL('../fixtures/reserve-worker.mjs', import.meta.url)
  const workers = Array.from({ length: 2 }, () => new Worker(workerPath, { workerData: { directory, barrier, limits } }))
  t.after(() => Promise.all(workers.map(worker => worker.terminate())))
  removeTemporaryDirectory(t, directory)
  const results = workers.map(worker => {
    let ready
    let result
    let rejectReady, rejectResult
    const started = new Promise((resolve, reject) => { ready = resolve; rejectReady = reject })
    const finished = new Promise((resolve, reject) => {
      result = resolve
      rejectResult = reject
    })
    worker.on('error', error => { rejectReady(error); rejectResult(error) })
    worker.on('exit', code => {
      if (code !== 0) {
        const error = new Error(`Reservation worker exited with ${code}`)
        rejectReady(error)
        rejectResult(error)
      }
    })
    worker.on('message', message => {
      if (message.ready) ready()
      else result(message)
    })
    return { started, finished }
  })
  await Promise.all(results.map(worker => worker.started))
  Atomics.store(new Int32Array(barrier), 0, 1)
  Atomics.notify(new Int32Array(barrier), 0)
  const outcomes = await Promise.all(results.map(worker => worker.finished))
  assert.equal(outcomes.filter(result => result.reserved).length, 1)
  assert.deepEqual(outcomes.filter(result => !result.reserved).map(result => result.status), [429])
})

test('cache reporting distinguishes zero hits from missing cache data', async t => {
  const directory = await temporaryDirectory(t)
  const store = openStore(directory)
  t.after(() => store.close())
  removeTemporaryDirectory(t, directory)
  const profile = { ...priceProfile(), base: 'https://api.openai.com/v1' }
  const reportedZero = readUsage({ usage: { input_tokens: 100, output_tokens: 5,
    input_tokens_details: { cached_tokens: 0 } } }, profile)
  const omitted = readUsage({ usage: { input_tokens: 100, output_tokens: 5 } }, profile)
  const malformed = readUsage({ usage: { input_tokens: 100, output_tokens: 5,
    input_tokens_details: { cached_tokens: '100' } } }, profile)
  assert.equal(reportedZero.cached, 0)
  assert.equal(omitted.cached, null)
  assert.equal(malformed.cached, null)
  assert.equal(calculateCost(profile, reportedZero).cost, 0.000105)
  assert.equal(calculateCost(profile, omitted).cost, 0.000205)
  for (const usage of [reportedZero, omitted, malformed]) {
    const call = store.reserve(profile, 'cache', 1, { dailyText: 10, dailyImage: 10, dailyMoney: null })
    const priced = calculateCost(profile, usage)
    store.finish(call, 'complete', usage, priced.cost, priced.source)
  }
  assert.deepEqual({ cached: store.usage().totals.cached, input: store.usage().totals.cacheInput,
    reports: store.usage().totals.cacheReports }, { cached: 0, input: 100, reports: 1 })
})

test('story prompts retain the selected branch and stable long-term cache prefix', () => {
  const story = makeStory(storyDetails({ title: '测试', premise: '设定' }))
  const first = { id: 'chapter-0', title: '章节 0', parent: '', via: '', memory: 'memory-0',
    panels: [{ speaker: '', text: 'opening' }], choices: ['前进', '支线', '留守'], scene: { key: 'room', prompt: 'room' } }
  story.root = first.id
  story.nodes[first.id] = first
  let parent = first
  for (let index = 1; index <= 8; index++) {
    const child = { id: `chapter-${index}`, title: `章节 ${index}`, parent: parent.id, via: '前进',
      memory: `memory-${index}`, panels: [{ speaker: '', text: `panel-${index}` }], choices: ['前进', '支线', '留守'],
      scene: { key: 'room', prompt: 'room' } }
    parent.drafts = { selected: { ids: [child.id, `side-${index}`, `rest-${index}`] } }
    parent.activeDraft = 'selected'
    story.nodes[child.id] = child
    story.nodes[`side-${index}`] = { ...child, id: `side-${index}`, title: `未选支线 ${index}`, via: '支线' }
    story.nodes[`rest-${index}`] = { ...child, id: `rest-${index}`, title: `未选留守 ${index}`, via: '留守' }
    parent = child
  }
  const firstPrompt = promptFor(story, parent, [0, 1, 2], '')
  const revisedPrompt = promptFor(story, parent, [0, 1, 2], '暂缓揭晓')
  const earlierPrompt = promptFor({ ...story, autoArt: true }, story.nodes['chapter-3'], [0, 1, 2], '')
  const prompt = `${firstPrompt.prefix}\n${firstPrompt.tail}`
  assert.match(prompt, /memory-7/)
  assert.match(prompt, /panel-8/)
  assert.doesNotMatch(prompt, /未选支线|未选留守/)
  assert.equal(firstPrompt.cacheId, revisedPrompt.cacheId)
  assert.equal(firstPrompt.cacheId, earlierPrompt.cacheId)
  assert.equal(digest(firstPrompt.prefix), digest(revisedPrompt.prefix))
})

test('backup round-trips portraits and rejects conflicting asset IDs atomically', async t => {
  const sourceDirectory = await temporaryDirectory()
  const source = openStore(sourceDirectory)
  const destinationDirectory = await temporaryDirectory(t)
  const destination = openStore(destinationDirectory)
  t.after(() => source.close())
  t.after(() => destination.close())
  removeTemporaryDirectory(t, sourceDirectory)
  removeTemporaryDirectory(t, destinationDirectory)
  const story = makeStory(storyDetails({ title: '立绘测试', premise: '设定', characters: [{ name: '旅人' }] }))
  const image = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#8855aa' } }).webp().toBuffer()
  const master = await sharp({ create: { width: 1536, height: 1536, channels: 3, background: '#8855aa' } }).webp().toBuffer()
  const bundle = { id: 'sheet-asset', shape: 'sheet', target: '', label: '旅人', signature: 'sig',
    createdAt: new Date().toISOString(), labels: Array(9).fill('平静') }
  source.saveBundle(bundle, [master, ...Array(9).fill(image)])
  story.art.assets = [bundle.id]
  story.art.portraits['person:旅人'] = { id: bundle.id, tile: 5 }
  source.saveStory(story)
  const backup = JSON.parse(makeBackup(source, story))

  await restoreBackup(destination, backup, 'copy', false)
  assert.deepEqual(destination.story(story.id).art.portraits, { 'person:旅人': { id: bundle.id, tile: 5 } })
  assert.ok(Buffer.from(destination.images(bundle.id)[0]).equals(master))
  const conflictingDirectory = await temporaryDirectory()
  const conflicting = openStore(conflictingDirectory)
  t.after(() => conflicting.close())
  removeTemporaryDirectory(t, conflictingDirectory)
  conflicting.saveBundle(bundle, Array(10).fill(Buffer.from('different')))
  await assert.rejects(restoreBackup(conflicting, backup, 'copy', false), { status: 400 })
  assert.equal(conflicting.story(story.id), null)
})

test('server exposes settings and Materialize paths and never exports API keys', async t => {
  const directory = await temporaryDirectory(t)
  const app = await startGame({ directory, port: 0 })
  t.after(() => app.close())
  removeTemporaryDirectory(t, directory)
  const request = (path, options) => fetch(`${app.url}${path}`, options)
  for (const path of ['/settings.js', '/settings.css', '/title.js', '/title.css', '/reader.js', '/reader.css', '/game-art.js',
    '/vendor/materialize.min.css', '/vendor/materialize.min.js']) {
    const response = await request(path)
    assert.equal(response.status, 200, `${path} must be served.`)
    assert.match(response.headers.get('content-type'), /(?:javascript|css)/)
    assert.ok((await response.arrayBuffer()).byteLength > 100)
  }
  const response = await request('/api/profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Private', kind: 'text', protocol: 'chat', base: 'https://api.example.test/v1',
      model: 'model', key: 'never-export-this-key', active: true }) })
  assert.equal(response.status, 200)
  assert.equal(JSON.stringify(await response.json()).includes('never-export-this-key'), false)
  const backup = await request('/api/backup')
  assert.equal(backup.status, 200)
  assert.equal((await backup.text()).includes('never-export-this-key'), false)
})

test('local preset key files stay server-side and do not follow an edited base URL', async t => {
  const directory = await temporaryDirectory()
  const sampleKey = 'only-in-private-fixture-file'
  await writeFile(join(directory, 'umapis.key'), sampleKey, { mode: 0o600 })
  const game = await startGame({ directory, port: 0 })
  t.after(() => game.close()); removeTemporaryDirectory(t, directory)
  const send = requests(game)
  const state = await send('/api/state')
  const image = state.profiles.find(profile => profile.id === 'umapis')
  assert.ok(image.ready && image.hasKey)
  assert.ok(!JSON.stringify(state).includes(sampleKey))
  assert.ok(!JSON.stringify(await send('/api/backup')).includes(sampleKey))
  const db = openStore(directory)
  try { assert.equal(db.profile('umapis').key, '') } finally { db.close() }
  const changed = await send('/api/profiles', { ...image, base: 'https://example.org/v1' })
  assert.equal(changed.profile.ready, false); assert.equal(changed.profile.hasKey, false)
})

test('the opening is one call for two consecutive sections and only reader entry starts play', async t => {
  const { send, calls, replies } = await mockGame(t)
  const path = await newStory(send, { characters: [], stats: [{ name: '信任', max: 5, value: 1 }], autoArt: true })
  const response = Promise.withResolvers()
  replies.push(response.promise)
  try {
    const started = await send(`${path}/generate`, {}, 'POST', 202)
    const duplicate = await send(`${path}/generate`, {}, 'POST', 202)
    assert.equal(duplicate.id, started.id)
    assert.equal((await send(path)).node, null)
  } finally {
    response.resolve(textReply(opening({ cast: [stranger], panels: [panel('递出信。', { 信任: 2 }, [cue], stranger.name), panel('接住。')] },
      { panels: [panel('信封已经湿了。', {}, [cue], stranger.name), panel('看清落款。', { 信任: 3 })] }).reverse()))
  }
  const reader = await waitForJob(send, path)
  const first = reader.node.id
  const second = reader.node.next
  assert.equal(calls.length, 1)
  assert.match(calls[0].input.messages[1].content, /连续的两小节/)
  assert.equal(first, reader.root)
  assert.ok(second && second !== first)
  assert.deepEqual(reader.node.choices, [])
  assert.equal(reader.node.ending, false)
  assert.equal(reader.playedAt, null)
  assert.deepEqual(reader.visited, [])
  assert.equal((await send('/api/state')).stories.find(story => story.id === reader.id).playedAt, null)
  assert.equal(reader.autoArt, true)
  assert.deepEqual(reader.characters.map(({ name, side }) => [name, side]), [['我', 'player']])
  assert.deepEqual(reader.cast[1], { ...stranger, side: 'other' })
  assert.deepEqual(reader.node.panels[0], panel('递出信。', { 信任: 2 }, [cue], stranger.name))
  assert.deepEqual(await send(`${path}/generate`, {}, 'POST', 202), { reused: true })
  await send(`${path}/move`, { action: 'jump', node: second }, 'POST', 409)
  const entered = await send(`${path}/move`, { action: 'panel', node: first, position: 0 })
  assert.ok(entered.playedAt)
  assert.deepEqual(entered.visited.map(node => node.id), [first])
  const continued = await send(`${path}/move`, { action: 'next', node: first })
  assert.equal(continued.node.id, second)
  assert.equal(continued.node.parent, first)
  assert.equal(continued.node.via, '')
  assert.deepEqual(continued.path.map(node => node.id), [first, second])
  assert.deepEqual(continued.node.panels.map(item => item.stats), [{ 信任: 2 }, { 信任: 3 }])
  assert.deepEqual(continued.node.choices, options)
  assert.equal(calls.length, 1)
})

test('upcoming feedback selects one alternative continuation without leaving the current section', async t => {
  const game = await mockGame(t)
  const { send, calls } = game
  const path = await newStory(send, { stats: [{ name: '信任', max: 5, value: 1 }] })
  const intro = await generate(game, path, opening({ panels: [panel('抵达。', { 信任: 2 }), panel('等候。')] },
    { cast: [stranger], panels: [panel('原稿事件。', { 信任: 5 }, [cue]), panel('已经送到。')] }))
  const first = intro.root
  const original = intro.node.next
  await send(`${path}/move`, { action: 'next', node: first })
  await send(`${path}/move`, { action: 'panel', node: original, position: 1 })
  const request = { mode: 'upcoming', node: first, note: '改成窗外有人敲玻璃。' }
  await send(`${path}/generate`, request, 'POST', 409)
  await send(`${path}/move`, { action: 'jump', node: first })
  const entered = await send(`${path}/move`, { action: 'panel', node: first, position: 1 })
  const preferred = await generate(game, path, [section(0, '敲窗')], request)
  const replacement = preferred.node.next
  assert.equal(calls.length, 2)
  assert.equal(preferred.current, first)
  assert.equal(preferred.playedAt, entered.playedAt)
  assert.equal(preferred.node.position, 1)
  assert.notEqual(replacement, original)
  assert.deepEqual(preferred.node.panels, entered.node.panels)
  assert.ok(!preferred.visited.some(node => node.id === replacement))
  const prompt = calls[1].input.messages[1].content
  assert.match(prompt, /抵达 · 累计笔记/)
  assert.ok(prompt.includes(request.note))
  assert.doesNotMatch(prompt, /来信 · 累计笔记|原稿事件|阮青/)

  const newRoute = await send(`${path}/move`, { action: 'next', node: first })
  assert.equal(newRoute.current, replacement)
  assert.equal(newRoute.node.revision.of, original)
  assert.deepEqual(newRoute.path.map(node => node.id), [first, replacement])
  assert.deepEqual(newRoute.node.panels[0].stats, { 信任: 2 })
  const originalSave = await send(`${path}/move`, { action: 'jump', node: original })
  assert.equal(originalSave.node.position, 1)
  assert.deepEqual(originalSave.node.panels[1].stats, { 信任: 5 })
  await send(`${path}/move`, { action: 'jump', node: first })
  const another = await generate(game, path, [section(0, '风停了', { ending: true, choices: [] })], { ...request, note: '先让风停下。' })
  assert.notEqual(another.node.next, replacement)
  assert.deepEqual(await send(`${path}/generate`, request, 'POST', 202), { reused: true })
  assert.equal((await send(path)).node.next, replacement)
  assert.equal(calls.length, 3)

  const backup = await send(`${path}/backup`)
  assert.equal(backup.stories[0].nodes[first].next, original)
  assert.equal(backup.stories[0].nodes[first].preferredNext, replacement)
  const malformed = structuredClone(backup)
  malformed.stories[0].nodes[first].preferredNext = first
  await send('/api/backup?mode=replace', malformed, 'POST', 400)
  assert.equal((await send(path)).node.next, replacement)
  await send('/api/backup?mode=replace', backup)
  assert.equal((await send(path)).node.next, replacement)
  assert.deepEqual(await send(`${path}/generate`, request, 'POST', 202), { reused: true })
  assert.equal((await send(`${path}/move`, { action: 'next', node: first })).current, replacement)
  assert.equal((await send(`${path}/move`, { action: 'jump', node: original })).node.position, 1)
  assert.equal(calls.length, 3)
})

test('three sibling drafts are isolated, reusable, and never replace a played save', async t => {
  const game = await mockGame(t)
  const { send, calls, replies } = game
  const path = await newStory(send, { stats: [{ name: '信任', max: 5, value: 1 }] })
  const intro = await generate(game, path, opening({ panels: [panel('抵达。', { 信任: 2 }), panel('等候。')] }))
  const parent = (await send(`${path}/move`, { action: 'next', node: intro.root })).current
  const first = await generate(game, path, siblings('初稿', [{ cast: [stranger], panels: [panel('先去门口。', { 信任: 4 }, [cue]), panel('取走邮件。')] }]))
  const original = first.node.activeDraft
  const originalIds = first.node.drafts[original].ids
  assert.equal(calls.length, 2)
  assert.equal(new Set(originalIds).size, 3)
  const selected = await send(`${path}/move`, { action: 'child', node: parent, index: 0, draft: original })
  assert.equal(selected.current, originalIds[0])
  assert.deepEqual(selected.node.panels[1].stats, { 信任: 4 })
  assert.ok(selected.cast.some(person => person.name === stranger.name))
  await send(`${path}/move`, { action: 'panel', node: selected.current, position: 1 })
  await send(`${path}/move`, { action: 'jump', node: parent })

  const note = '让节奏更舒缓。'
  const altered = await generate(game, path, siblings('有备注'), { node: parent, note })
  assert.equal(Object.keys(altered.node.drafts).length, 2)
  assert.deepEqual(altered.node.drafts[original].ids, originalIds)
  assert.notDeepEqual(altered.node.drafts[altered.node.activeDraft].ids, originalIds)
  await send(`${path}/move`, { action: 'child', node: parent, index: 1, draft: original }, 'POST', 409)
  await send(path, { ...altered, autoArt: true }, 'PUT')
  assert.deepEqual(await send(`${path}/generate`, { node: parent, note }, 'POST', 202), { reused: true })
  assert.deepEqual(await send(`${path}/generate`, { node: parent }, 'POST', 202), { reused: true })
  assert.equal((await send(path)).node.activeDraft, original)
  assert.equal(calls.length, 3)
  assert.equal(calls[1].input.messages[0].content, calls[2].input.messages[0].content)
  const oldSave = await send(`${path}/move`, { action: 'jump', node: originalIds[0] })
  assert.equal(oldSave.node.position, 1)

  const { settings } = await send('/api/state')
  await send('/api/settings', { ...settings, prewrite: true }, 'PUT')
  await send(`${path}/move`, { action: 'jump', node: parent })
  replies.push(textReply(siblings('预写')))
  const other = await send(`${path}/move`, { action: 'child', node: parent, index: 1, draft: original })
  assert.equal(other.job.status, 'pending')
  assert.deepEqual(other.node.panels[0].stats, { 信任: 2 })
  assert.ok(!other.cast.some(person => person.name === stranger.name))
  await waitForJob(send, path)
  const prewrite = calls[3].input.messages
  assert.equal(prewrite[0].content, calls[0].input.messages[0].content)
  assert.match(prewrite[1].content, /抵达 · 累计笔记.*来信 · 累计笔记.*初稿-1 · 累计笔记/s)
  assert.doesNotMatch(prewrite[1].content, /初稿-0|初稿-2|有备注|阮青/)

  await send('/api/settings', { ...settings, dailyText: 4, prewrite: true }, 'PUT')
  await send(`${path}/move`, { action: 'jump', node: parent })
  const reused = await send(`${path}/move`, { action: 'child', node: parent, index: 1 })
  assert.equal(reused.job.status, 'complete')
  assert.equal(reused.node.id, other.node.id)
  await send(`${path}/move`, { action: 'jump', node: parent })
  const capped = await send(`${path}/move`, { action: 'child', node: parent, index: 2 })
  assert.equal(capped.node.via, options[2])
  assert.equal(capped.job.status, 'failed')
  assert.match(capped.job.error, /达到今日文本次数上限/)
  assert.equal((await send('/api/usage')).totals.text, 4)
  assert.equal(calls.length, 4)
})

test('invalid model batches leave all sections untouched', async t => {
  const game = await mockGame(t)
  const { send } = game
  const path = await newStory(send, { stats: [{ name: '信任', max: 5, value: 0 }] })
  const alternatives = await generate(game, path, opening({ choices: options }), {}, 'failed')
  assert.equal(alternatives.node, null)
  assert.equal(alternatives.root, '')
  const intro = await generate(game, path, opening())
  const parent = (await send(`${path}/move`, { action: 'next', node: intro.root })).current
  const badSibling = siblings('坏角色', [{ cast: [stranger] }, { panels: [panel('在另一路出现。', {}, [cue]), panel('结果。')] }])
  const badStats = siblings('坏数值', [{ panels: [panel('越界。', { 信任: 6 }), panel('结果。')] }])
  const badSlots = siblings('坏编号')
  badSlots[2].slot = 1
  for (const invalid of [badSibling, badStats, badSlots]) {
    const reader = await generate(game, path, invalid, { node: parent }, 'failed')
    assert.equal(reader.current, parent)
    assert.deepEqual(reader.node.drafts, {})
    assert.equal(reader.node.activeDraft, '')
  }
  const backup = await send(`${path}/backup`)
  assert.equal(Object.keys(backup.stories[0].nodes).length, 2)
})

test('revisions use new IDs without rewriting the original continuation, descendants, or saves', async t => {
  const game = await mockGame(t)
  const { send, calls } = game
  const path = await newStory(send)
  const intro = await generate(game, path, opening())
  await send(`${path}/move`, { action: 'panel', node: intro.root, position: 0 })
  const firstRevision = await generate(game, path, opening({ title: '新的抵达' }, { title: '新的来信' }),
    { mode: 'revise', node: intro.root, note: '换个视角。' })
  assert.equal(firstRevision.root, intro.root)
  assert.notEqual(firstRevision.current, intro.root)
  assert.notEqual(firstRevision.node.next, intro.node.next)
  assert.equal(firstRevision.node.revision.of, intro.root)
  assert.equal(firstRevision.node.position, 0)
  const newNext = await send(`${path}/move`, { action: 'next', node: firstRevision.current })
  assert.equal(newNext.node.title, '新的来信')
  assert.deepEqual(newNext.path.map(node => node.id), [firstRevision.current, firstRevision.node.next])
  assert.ok(newNext.visited.some(node => node.id === intro.root))

  await send(`${path}/move`, { action: 'jump', node: intro.root })
  const parent = (await send(`${path}/move`, { action: 'next', node: intro.root })).current
  assert.equal(parent, intro.node.next)
  const original = await generate(game, path, siblings('旧路线'), { node: parent })
  const played = await send(`${path}/move`, { action: 'child', node: parent, index: 1 })
  await send(`${path}/move`, { action: 'panel', node: played.current, position: 1 })
  await send(`${path}/generate`, { mode: 'revise', node: parent, note: '不在这里。' }, 'POST', 409)
  await send(`${path}/move`, { action: 'jump', node: parent })
  await send(`${path}/move`, { action: 'panel', node: parent, position: 1 })
  const change = { mode: 'revise', node: parent, note: '在此落幕。' }
  const revised = await generate(game, path, [section(0, '落幕', { ending: true, choices: [] })], change)
  assert.notEqual(revised.current, parent)
  assert.equal(revised.node.parent, intro.root)
  assert.equal(revised.node.via, original.node.via)
  assert.deepEqual(revised.node.drafts, {})
  assert.deepEqual(revised.path.map(node => node.id), [intro.root, revised.current])
  assert.equal(revised.node.revision.of, parent)
  assert.equal(revised.node.revision.note, change.note)
  assert.doesNotMatch(calls[3].input.messages[1].content, /新的来信|旧路线/)
  assert.deepEqual(await send(`${path}/generate`, change, 'POST', 202), { reused: true })
  const retained = await send(`${path}/move`, { action: 'jump', node: parent })
  assert.equal(retained.node.position, 1)
  assert.deepEqual(retained.node.drafts, original.node.drafts)
  assert.deepEqual(await send(`${path}/generate`, change, 'POST', 202), { reused: true })
  assert.equal((await send(path)).current, revised.current)
  await send(`${path}/move`, { action: 'panel', node: revised.current, position: 1 })

  const backup = await send(`${path}/backup`)
  const broken = structuredClone(backup)
  broken.stories[0].nodes[revised.current].revision.of = revised.current
  await send('/api/backup?mode=replace', broken, 'POST', 400)
  assert.equal((await send(path)).node.position, 1)
  await send('/api/backup?mode=replace', backup)
  assert.equal((await send(path)).current, revised.current)
  assert.equal((await send(path)).node.position, 1)
  const oldSave = await send(`${path}/move`, { action: 'jump', node: played.current })
  assert.equal(oldSave.node.position, 1)
  assert.deepEqual(oldSave.path.map(node => node.id), [intro.root, parent, played.current])
  const newBranch = await generate(game, path, [section(0, '另一种回答')], { mode: 'revise', node: oldSave.current })
  assert.equal(newBranch.node.via, options[1])
  assert.deepEqual(newBranch.path.map(node => node.id), [intro.root, parent, newBranch.current])
  assert.equal(calls.length, 5)
})

test('legacy user and demo saves retain their settings and positions on read and restore', async t => {
  const directory = await temporaryDirectory()
  const store = openStore(directory)
  t.after(() => store.close())
  const details = { title: '旧存档', description: '', premise: '小镇。', genre: '其他', preference: '', system: '', style: '',
    characters: [{ name: '许遥', info: '自定义身份', personality: '有主见', look: '编辑过的外貌' }] }
  const user = makeStory(details)
  const time = user.createdAt
  const routeIds = ['route-0', 'route-1', 'route-2']
  const key = digest(JSON.stringify(['', details])).slice(0, 32)
  const nodes = structuredClone(Object.fromEntries([section(0, '旧开场'), ...siblings('旧分支', options.map(() => ({ ending: true, choices: [] })))].map(({ slot, cast, ...node }, index) => {
    const id = index ? routeIds[index - 1] : 'opening'
    return [id, { ...node, id, parent: index ? 'opening' : '', via: index ? options[index - 1] : '',
      panels: node.panels.map(({ speaker, text }) => ({ speaker, text })), position: index === 2 ? 1 : 0,
      visitedAt: index <= 2 && index !== 1 ? time : null, activeDraft: index ? '' : key,
      drafts: index ? {} : { [key]: { note: '', ids: routeIds } } }]
  })))
  Object.assign(user, { root: 'opening', current: 'route-1', playedAt: time, nodes })
  const oldDemo = { ...structuredClone(user), id: 'legacy-demo-copy', demo: 'demo-coast' }
  store.saveSettings(store.settings())
  store.saveStory(user)
  store.saveStory(oldDemo)
  const backup = JSON.parse(makeBackup(store))
  const app = await startGame({ directory, port: 0 })
  t.after(() => app.close())
  removeTemporaryDirectory(t, directory)
  const send = requests(app)
  const userPath = `/api/stories/${user.id}`
  const reader = await send(userPath)
  assert.equal(reader.node.id, 'route-1')
  assert.equal(reader.node.position, 1)
  assert.equal(reader.playedAt, time)
  assert.deepEqual(reader.characters.map(({ name, side }) => [name, side]), [['我', 'player'], ['许遥', 'other']])
  assert.deepEqual(reader.stats, [])
  assert.deepEqual(reader.node.cast, [])
  assert.deepEqual(reader.node.panels[1], panel('旧分支-1 · 继续。'))
  assert.deepEqual(store.story(user.id), user)
  await send(`${userPath}/move`, { action: 'panel', node: 'route-1', position: 1 })
  assert.deepEqual(store.story(user.id).characters, details.characters)
  assert.equal(store.story(user.id).stats, undefined)
  await send(`${userPath}/move`, { action: 'jump', node: 'route-2' }, 'POST', 409)
  await send(`${userPath}/move`, { action: 'jump', node: 'opening' })
  assert.deepEqual(await send(`${userPath}/generate`, { node: 'opening' }, 'POST', 202), { reused: true })

  const demoPath = `/api/stories/${oldDemo.id}`
  const demo = await send(demoPath)
  assert.deepEqual(demo.path.map(node => node.id), ['arrival', 'opening', 'route-1'])
  assert.equal(demo.node.position, 1)
  assert.ok(demo.node.panels[0].cast.length)
  assert.equal(demo.characters.find(person => person.name === '许遥').look, details.characters[0].look)
  assert.match(demo.scene, /demo-coast-scene\.webp$/)
  const arrival = await send(`${demoPath}/move`, { action: 'jump', node: 'arrival' })
  assert.equal(arrival.node.next, 'opening')
  assert.equal((await send(`${demoPath}/move`, { action: 'next', node: 'arrival' })).node.parent, 'arrival')
  assert.deepEqual(await send('/api/backup?mode=replace', backup), { count: 2 })
  assert.equal((await send(userPath)).node.position, 1)
  const restoredDemo = await send(demoPath)
  assert.equal(restoredDemo.node.id, 'route-1')
  assert.equal(restoredDemo.node.position, 1)
  assert.equal(restoredDemo.root, 'arrival')

  await send('/api/backup?mode=copy', await send(`${demoPath}/backup`))
  const copied = (await send('/api/state')).stories.find(story => ![user.id, oldDemo.id].includes(story.id))
  const copiedDemo = await send(`/api/stories/${copied.id}`)
  assert.equal(copiedDemo.demo, 'demo-coast')
  assert.equal(copiedDemo.node.position, 1)
  assert.equal(copiedDemo.root, 'arrival')
})

test('image completion assigns portraits for introduced characters and uses root scenery as cover', async t => {
  const game = await mockGame(t)
  const { send, base, replies, calls } = game
  const path = await newStory(send, { characters: [] })
  const reader = await generate(game, path, opening({ cast: [stranger], panels: [panel('请收信。', {}, [cue], stranger.name), panel('接过来。')] }))
  await send('/api/profiles', { kind: 'image', protocol: 'images', base, model: 'local-image', active: true })
  const bytes = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#2255aa' } }).png().toBuffer()
  const reply = { data: [{ b64_json: bytes.toString('base64') }] }
  const request = { shape: 'sheet', character: stranger.name, template: 'expressions', node: reader.root }
  replies.push(reply)
  await send(`${path}/image`, request, 'POST', 202)
  const illustrated = await waitForJob(send, path)
  const [sheet] = illustrated.bundles
  const portraitKey = `person:${stranger.name}`
  assert.equal(calls[1].path, '/v1/images/generations')
  assert.ok(calls[1].input.prompt.includes(stranger.look))
  assert.equal(sheet.label, stranger.name)
  assert.equal(sheet.labels[1], '微笑')
  assert.deepEqual(illustrated.art.portraits[portraitKey], { id: sheet.id, tile: 1 })
  assert.deepEqual(await send(`${path}/image`, request, 'POST', 202), { reused: true })
  const manual = await send(`${path}/art`, { ...request, id: sheet.id, tile: 2 })
  assert.deepEqual(manual.art.portraits[portraitKey], { id: sheet.id, tile: 2 })

  replies.push(reply)
  await send(`${path}/image`, { shape: 'scene', node: reader.root }, 'POST', 202)
  const scenery = await waitForJob(send, path)
  assert.match(scenery.scene, /^\/api\/media\/.*\/0$/)
  assert.equal(scenery.cover, scenery.scene)
  assert.equal((await send('/api/state')).stories.find(story => story.id === scenery.id).cover, scenery.scene)
  await send('/api/backup?mode=replace', await send(`${path}/backup`))
  assert.deepEqual((await send(path)).art.portraits[portraitKey], { id: sheet.id, tile: 2 })
  assert.equal(calls.length, 3)
})

test('RPass mount isolates account libraries, media, budgets and backups and uses only host generation', async t => {
  const directory = await temporaryDirectory()
  const calls = []
  const fixture = await sharp({ create: { width: 300, height: 300, channels: 4, background: '#77889988' } }).png().toBuffer()
  const hosted = createHostedGame({ directory, textModel: 'host-text', imageModel: 'host-image', transparentSprites: true,
    async generateText(context, request) {
      calls.push({ accountId: context.accountId, ...request })
      return { text: JSON.stringify({ sections: opening() }), model: 'host-text', usage: { input: 1200, output: 300, cached: 1024, written: 0 }, pointsDeducted: 3, remainingPoints: 27 }
    },
    async generateImage(context, request) { calls.push({ accountId: context.accountId, ...request }); return { bytes: fixture, pointsDeducted: 5, remainingPoints: 22 } },
  })
  const identities = new Map([['a', 'tenant-one'], ['b', 'tenant-two']])
  const server = createServer((request, response) => hosted.handle(request, response, { accountId: identities.get(request.headers.cookie) }))
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(async () => { await new Promise(done => server.close(done)); hosted.close(); await rm(directory, { force: true, recursive: true }) })
  const origin = `http://127.0.0.1:${server.address().port}`
  const call = (session, path, body, method = body === undefined ? 'GET' : 'POST', extra) => fetch(`${origin}/galgame${path}`, { method,
    headers: { ...(session && { cookie: session }), ...(body && { 'Content-Type': 'application/json' }), ...extra }, body: JSON.stringify(body) })
  const client = session => async (path, body, method, status = 200) => {
    const response = await call(session, path, body, method)
    const data = await response.json(); assert.equal(response.status, status, JSON.stringify(data)); return data
  }
  const alice = client('a'), bob = client('b')
  assert.equal((await call(null, '/api/state')).status, 401)
  const state = await alice('/api/state'); assert.equal(state.hosted, true)
  assert.ok(state.profiles.every(profile => profile.ready && !profile.base && !profile.key))
  assert.ok(state.stories.every(story => story.cover.startsWith('/galgame/assets/')))
  const path = await newStory(alice, { characters: [{ name: '青', side: 'player', look: '绿色头发' }] })
  await bob(path, undefined, 'GET', 404)
  await alice(`${path}/generate`, {}, 'POST', 202)
  const reader = await waitForJob(alice, path)
  assert.equal(calls[0].accountId, 'tenant-one'); assert.match(calls[0].prefix, /绿色头发/); assert.ok(calls[0].cacheKey)
  await alice(`${path}/image`, { shape: 'sheet', character: '青', node: reader.root }, 'POST', 202)
  const illustrated = await waitForJob(alice, path)
  const media = `/api/media/${illustrated.bundles[0].id}/1`
  assert.equal(calls[1].transparent, true); assert.equal(calls[1].accountId, 'tenant-one')
  assert.match((await call('a', media)).headers.get('cache-control'), /no-store/)
  assert.equal((await call('b', media)).status, 404)
  const { entries, totals } = await alice('/api/usage')
  assert.equal((await bob('/api/usage')).totals.text, 0); assert.equal(totals.cached, 1024)
  assert.equal(totals.points, 8); assert.equal(totals.pointReports, 2); assert.equal(entries[0].usage.remainingPoints, 22)
  const backup = await alice('/api/backup')
  assert.equal(JSON.stringify(backup).includes('tenant-one'), false)
  assert.equal((await bob('/api/backup')).stories.some(story => story.id === reader.id), false)
  for (const endpoint of ['/api/profiles', '/api/models', '/api/backup?settings=1']) await alice(endpoint, {}, 'POST', 403)
  assert.equal((await call('a', '/api/settings', state.settings, 'PUT', { origin: 'https://elsewhere.example' })).status, 403)
  await alice('/api/settings', { ...state.settings, dailyImage: 0 }, 'PUT')
  assert.notEqual((await bob('/api/state')).settings.dailyImage, 0)
  await alice(`${path}/image`, { shape: 'scene', node: reader.root }, 'POST', 429)
  assert.equal(calls.length, 2)
})
