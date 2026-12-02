import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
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
  const prompt = `${firstPrompt.prefix}\n${firstPrompt.tail}`
  assert.match(prompt, /memory-7/)
  assert.match(prompt, /panel-8/)
  assert.doesNotMatch(prompt, /未选支线|未选留守/)
  assert.equal(firstPrompt.cacheId, revisedPrompt.cacheId)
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
  const bundle = { id: 'sheet-asset', shape: 'sheet', target: '', label: '旅人', signature: 'sig',
    createdAt: new Date().toISOString(), labels: Array(9).fill('平静') }
  source.saveBundle(bundle, Array(10).fill(image))
  story.art.assets = [bundle.id]
  story.art.portraits['person:旅人'] = { id: bundle.id, tile: 5 }
  source.saveStory(story)
  const backup = JSON.parse(makeBackup(source, story))

  await restoreBackup(destination, backup, 'copy', false)
  assert.deepEqual(destination.story(story.id).art.portraits, { 'person:旅人': { id: bundle.id, tile: 5 } })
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
  for (const path of ['/settings.js', '/settings.css', '/vendor/materialize.min.css', '/vendor/materialize.min.js']) {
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

test('branch prewriting follows the saved preference and reuses generated routes', async t => {
  let generations = 0
  const provider = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    generations++
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const isOpening = input.messages[1].content.includes('只写序章')
    const sections = (isOpening ? [0] : [0, 1, 2]).map(slot => ({
      slot, title: `章节 ${generations}-${slot}`, panels: [{ speaker: '', text: '开始。' }, { speaker: '', text: '继续。' }],
      memory: '保留已发生的事实。', scene: { key: 'room', prompt: '安静的房间。' },
      choices: ['继续前进', '询问来客', '暂时离开'], ending: false,
    }))
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ sections }) } },
      ], usage: { prompt_tokens: 100, completion_tokens: 50 } }))
  })
  await new Promise((resolve, reject) => provider.listen(0, '127.0.0.1', resolve).once('error', reject))
  t.after(() => new Promise(resolve => provider.close(resolve)))
  const directory = await temporaryDirectory(t)
  const app = await startGame({ directory, port: 0 })
  t.after(() => app.close())
  removeTemporaryDirectory(t, directory)
  const send = async (path, body, method = 'POST') => {
    const response = await fetch(`${app.url}${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined })
    const value = await response.json()
    assert.equal(response.ok, true, value.error)
    return value
  }
  const profile = await send('/api/profiles', { kind: 'text', protocol: 'chat',
    base: `http://127.0.0.1:${provider.address().port}/v1`, model: 'local-test', active: true })
  await send('/api/settings', { ...profile.state.settings, textId: profile.profile.id, prewrite: false }, 'PUT')
  const story = await send('/api/stories', { title: '预写测试', premise: '本地模拟服务。' })
  await send(`/api/stories/${story.id}/generate`, {})

  const waitForJob = async () => {
    let reader = await send(`/api/stories/${story.id}`, undefined, 'GET')
    for (let attempt = 0; attempt < 50 && reader.job?.status === 'pending'; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10))
      reader = await send(`/api/stories/${story.id}`, undefined, 'GET')
    }
    assert.equal(reader.job?.status, 'complete')
    return reader
  }
  let reader = await waitForJob()
  await send(`/api/stories/${story.id}/generate`, {})
  reader = await waitForJob()
  const originalDraftKey = reader.node.activeDraft
  const originalIds = reader.node.drafts[originalDraftKey].ids
  await send(`/api/stories/${story.id}/generate`, { note: '让节奏更舒缓。' })
  reader = await waitForJob()
  assert.equal(Object.keys(reader.node.drafts).length, 2)
  assert.deepEqual(reader.node.drafts[originalDraftKey].ids, originalIds)
  assert.notDeepEqual(reader.node.drafts[reader.node.activeDraft].ids, originalIds)
  await send(`/api/stories/${story.id}/move`, { action: 'child', node: reader.node.id, index: 0 })
  assert.equal(generations, 3)

  await send('/api/settings', { ...profile.state.settings, textId: profile.profile.id, prewrite: true }, 'PUT')
  await send(`/api/stories/${story.id}/move`, { action: 'jump', node: reader.node.id })
  reader = await send(`/api/stories/${story.id}/move`, { action: 'child', node: reader.node.id, index: 1 })
  assert.equal(reader.job?.status, 'pending')
  reader = await waitForJob()
  assert.equal(generations, 4)

  await send(`/api/stories/${story.id}/move`, { action: 'jump', node: reader.path[0].id })
  const reused = await send(`/api/stories/${story.id}/move`, { action: 'child', node: reader.path[0].id, index: 1 })
  assert.equal(reused.job?.status, 'complete')
  assert.equal(generations, 4)

  const state = await send('/api/state', undefined, 'GET')
  await send('/api/settings', { ...state.settings, dailyText: 4, prewrite: true }, 'PUT')
  await send(`/api/stories/${story.id}/move`, { action: 'jump', node: reader.path[0].id })
  const capped = await send(`/api/stories/${story.id}/move`, { action: 'child', node: reader.path[0].id, index: 2 })
  assert.equal(capped.node.via, '暂时离开')
  assert.equal(capped.job?.status, 'failed')
  assert.match(capped.job.error, /达到今日文本次数上限/)
  assert.equal((await send('/api/usage', undefined, 'GET')).totals.text, 4)
  assert.equal(generations, 4)
})
