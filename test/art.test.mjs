import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { prepareImages } from '../lib/assets.mjs'
import { generateImage, nativeSpriteAlpha } from '../lib/providers.mjs'
import { applyArt, artRequest } from '../lib/visuals.mjs'
import { missingStageArt, spriteFor } from '../public/game-art.js'

test('one nine-character sheet and scene satisfy stage art, named sheets select expressions or outfits per line', () => {
  const cast = Array.from({ length: 9 }, (_, index) => ({ name: `演员${index}`, side: index === 0 ? 'player' : 'other' }))
  const node = { id: 'room', title: '相遇', scene: { key: 'room', prompt: '旧车站' }, panels: [{ speaker: cast[1].name, cast: cast.slice(0, 3) }] }
  const story = { title: '雨', characters: cast.slice(0, 1), cast, art: { portraits: {}, scenes: {} }, bundles: [], node, nodes: { room: node } }
  assert.deepEqual(missingStageArt(story).map(task => task.character || task.shape), ['scene', '演员0', '演员1', '演员2'])
  const book = { ...story, characters: cast }
  const collective = { ...artRequest(book, { shape: 'sheet', template: 'cast' }), id: 'company' }
  assert.deepEqual(collective.labels, cast.map(person => person.name))
  applyArt(book, collective, {}); story.bundles.push(collective)
  assert.equal(spriteFor(story, { name: '演员5', expression: '微笑' }), '/api/media/company/6')
  story.scene = '/api/media/background/0'
  assert.deepEqual(missingStageArt(story), [])
  for (const template of ['expressions', 'outfits']) {
    const bundle = { ...artRequest(book, { shape: 'sheet', template, character: '演员3' }), id: template }
    story.bundles.unshift(bundle); applyArt(book, bundle, { character: '演员3' })
  }
  assert.equal(spriteFor(story, { name: '演员3', expression: '微笑' }), '/api/media/expressions/2')
  assert.equal(spriteFor(story, { name: '演员3', appearance: '冬装', expression: '微笑' }), '/api/media/outfits/6')
  applyArt(book, story.bundles[0], { character: '演员3', tile: 8 })
  assert.equal(spriteFor(story, { name: '演员3' }), '/api/media/outfits/8')
})

test('crop nine independent tiles; only remove edge-connected chroma background', async () => {
  const side = 360
  const pixels = Buffer.alloc(side * side * 3)
  for (let row = 0; row < side; row++) for (let col = 0; col < side; col++) {
    const offset = (row * side + col) * 3
    const localX = col % 120, localY = row % 120
    const figure = localX > 20 && localX < 100 && localY > 15 && localY < 105
    const badge = Math.abs(localX - 60) < 10 && Math.abs(localY - 60) < 10
    pixels[offset] = figure && !badge ? 220 : 0
    pixels[offset + 1] = figure && !badge ? 40 : 255
  }
  const sheet = await sharp(pixels, { raw: { width: side, height: side, channels: 3 } }).png().toBuffer()
  const tiles = await prepareImages(sheet, 'sheet')
  assert.equal(tiles.length, 10)
  for (const tile of tiles.slice(1)) {
    const { data, info } = await sharp(tile).raw().toBuffer({ resolveWithObject: true })
    assert.equal(info.width, 120); assert.equal(info.height, 120)
    assert.equal(data[3], 0)
    assert.equal(data[(60 * 120 + 60) * 4 + 3], 255)
  }
})

test('image 2.6 sends transparent PNG only for sprite sheets on the confirmed endpoint', async t => {
  const post = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    post.push({ url, ...JSON.parse(options.body) })
    return Response.json({ data: [{ b64_json: 'AQ==' }] })
  })
  const profile = { base: 'https://de-sub.umapis.com/v1', protocol: 'images', key: 'test', model: 'gpt-image-2.6-flare' }
  const story = { characters: [{ name: '青', look: '绿色长发' }], nodes: { room: { scene: { key: 'room', prompt: '温室' } } } }
  for (const model of ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2.6']) {
    const active = { ...profile, model }
    const art = artRequest(story, { shape: 'sheet' }, nativeSpriteAlpha(active))
    await generateImage(active, art)
    assert.equal(post.at(-1).url, 'https://de-sub.umapis.com/v1/images/generations')
    assert.equal(post.at(-1).background, 'transparent'); assert.equal(post.at(-1).output_format, 'png')
    assert.match(post.at(-1).prompt, /背景完全透明/); assert.doesNotMatch(post.at(-1).prompt, /#00ff00/)
  }
  for (const shape of ['cover', 'scene']) {
    await generateImage(profile, artRequest(story, { shape, node: 'room' }, true))
    assert.equal(post.at(-1).background, undefined); assert.equal(post.at(-1).output_format, undefined)
  }
  const custom = { ...profile, base: 'https://example.org/v1' }
  await generateImage(custom, artRequest(story, { shape: 'sheet' }, nativeSpriteAlpha(custom)))
  assert.equal(post.at(-1).background, undefined); assert.match(post.at(-1).prompt, /#00ff00/)
})

test('native alpha survives nine crops, even a solid green edge and translucent hair', async () => {
  const side = 300, rgba = Buffer.alloc(side * side * 4)
  for (let row = 0; row < side; row++) for (let col = 0; col < side; col++) {
    const offset = (row * side + col) * 4
    rgba[offset + 1] = 255
    rgba[offset + 3] = col < 100 && row < 100 ? 255 : [0, 97, 255][col % 3]
  }
  const sheet = await sharp(rgba, { raw: { width: side, height: side, channels: 4 } }).png().toBuffer()
  const [master, ...tiles] = await prepareImages(sheet, 'sheet', true)
  assert.equal((await sharp(master).metadata()).hasAlpha, true)
  for (const [index, tile] of tiles.entries()) {
    const result = await sharp(tile).ensureAlpha().raw().toBuffer()
    for (const col of [0, 1, 2, 99]) assert.equal(result[col * 4 + 3], rgba[((Math.floor(index / 3) * 100 * side) + index % 3 * 100 + col) * 4 + 3])
  }
  const opaque = await sharp(sheet).removeAlpha().png().toBuffer()
  await assert.rejects(prepareImages(opaque, 'sheet', true), /完全不透明/)
})
