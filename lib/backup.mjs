import sharp from 'sharp'
import { AppError, connection, string } from './providers.mjs'
import { makeStory, nodeOf, parseSections, storyDetails } from './story.mjs'
import { settingsFrom } from './store.mjs'

export const backupLimit = 128 * 1024 * 1024
export const isId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(value) && !Object.hasOwn(Object.prototype, value)
const invalid = () => new AppError(400, '备份内容不完整或损坏，未更改本地存档。')
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))

export function makeBackup(store, single) {
  const stories = single ? [single] : store.stories()
  const ids = new Set(stories.flatMap(story => story.art.assets))
  const media = []
  let imageBytes = 0
  for (const id of ids) {
    const bundle = store.bundle(id)
    if (!bundle) continue
    const images = store.images(id)
    imageBytes += images.reduce((total, image) => total + 4 * Math.ceil(image.byteLength / 3), 0)
    if (imageBytes > backupLimit) throw new AppError(413, '整库素材超过备份文件大小上限。可从各故事内分别导出。')
    media.push({ ...bundle, images: images.map(image => Buffer.from(image).toString('base64')) })
  }
  const external = single ? {} : { settings: store.settings(), profiles: store.profiles().map(({ key, ...profile }) => profile) }
  const result = JSON.stringify({ format: 'zheye', version: 1, createdAt: new Date().toISOString(), stories, media, ...external })
  if (Buffer.byteLength(result) > backupLimit) throw new AppError(413, '备份文件超过 128 MiB。可从各故事内分别导出。')
  return result
}

function importedStory(input) {
  if (!isId(input?.id) || !validDate(input.createdAt) || !validDate(input.updatedAt) || !input.nodes || !input.art || !Array.isArray(input.art.assets)) throw invalid()
  const story = { ...makeStory(storyDetails(input)), id: input.id, root: input.root, current: input.current,
    createdAt: input.createdAt, updatedAt: input.updatedAt, playedAt: validDate(input.playedAt) ? input.playedAt : null,
    demo: input.demo === true && ['demo-coast', 'demo-glass', 'demo-orbit'].includes(input.id) }
  for (const [id, raw] of Object.entries(input.nodes)) {
    if (!isId(id) || raw?.id !== id || (raw.parent !== '' && !isId(raw.parent))) throw invalid()
    let section
    try { [section] = parseSections(JSON.stringify({ sections: [{ ...raw, slot: 0 }] }), [0]) } catch { throw invalid() }
    story.nodes[id] = { ...section, id, parent: raw.parent, via: string(raw.via, 150),
      position: Number.isInteger(raw.position) ? Math.max(0, Math.min(section.panels.length - 1, raw.position)) : 0,
      visitedAt: validDate(raw.visitedAt) ? raw.visitedAt : null,
      activeDraft: raw.activeDraft || '', drafts: {},
    }
    for (const [key, draft] of Object.entries(raw.drafts ?? {})) {
      if (!isId(key) || !Array.isArray(draft?.ids) || draft.ids.length !== 3 || draft.ids.some(item => !isId(item))) throw invalid()
      story.nodes[id].drafts[key] = { note: string(draft.note, 800), ids: draft.ids }
    }
  }
  if (Object.keys(story.nodes).length) {
    if (!nodeOf(story, story.root) || nodeOf(story, story.root).parent || !nodeOf(story, story.current)) throw invalid()
  } else if (story.root !== '' || story.current !== '') throw invalid()
  const children = new Set()
  for (const node of Object.values(story.nodes)) {
    if (node.id !== story.root && !nodeOf(story, node.parent)) throw invalid()
    if (node.activeDraft && !Object.hasOwn(node.drafts, node.activeDraft)) throw invalid()
    for (const draft of Object.values(node.drafts)) {
      if (node.ending || draft.ids.some((id, index) => {
        const child = nodeOf(story, id)
        if (child?.parent !== node.id || child.via !== node.choices[index]) return true
        children.add(id)
        return false
      })) throw invalid()
    }
  }
  const reachable = new Set()
  const stack = story.root ? [story.root] : []
  while (stack.length) {
    const id = stack.pop()
    if (reachable.has(id)) throw invalid()
    reachable.add(id)
    for (const draft of Object.values(story.nodes[id].drafts)) for (const child of draft.ids) stack.push(child)
  }
  if (reachable.size !== Object.keys(story.nodes).length || children.size !== Math.max(0, reachable.size - 1)) throw invalid()
  const assets = [...new Set(input.art.assets)]
  if (assets.some(id => !isId(id)) || (input.art.cover && !assets.includes(input.art.cover))) throw invalid()
  const scenes = Object.entries(input.art.scenes ?? {})
  if (scenes.some(([key, id]) => !key.startsWith('scene:') || key.length > 76 || !assets.includes(id))) throw invalid()
  const portraits = Object.entries(input.art.portraits ?? {})
  if (portraits.some(([key, portrait]) => {
    const character = key.startsWith('person:') && story.characters.some(person => `person:${person.name}` === key)
    return !character || !assets.includes(portrait?.id) ||
      !Number.isInteger(portrait.tile) || portrait.tile < 1 || portrait.tile > 9
  })) throw invalid()
  story.art = { cover: input.art.cover || '', scenes: Object.fromEntries(scenes), portraits: Object.fromEntries(portraits), assets }
  return story
}

export async function restoreBackup(store, input, mode, restoreSettings) {
  if (input?.format !== 'zheye' || input.version !== 1 || !Array.isArray(input.stories) || !Array.isArray(input.media)) throw invalid()
  const stories = input.stories.map(importedStory)
  if (new Set(stories.map(story => story.id)).size !== stories.length) throw invalid()
  const used = new Set(stories.flatMap(story => story.art.assets))
  const media = new Map()
  for (const entry of input.media) {
    const { id, shape, images, labels } = entry ?? {}
    if (!isId(id) || !used.has(id) || media.has(id) || !['cover', 'scene', 'sheet'].includes(shape) ||
        !Array.isArray(images) || images.length !== (shape === 'sheet' ? 10 : 1) ||
        (shape === 'sheet' && (!Array.isArray(labels) || labels.length !== 9))) throw invalid()
    const binaries = []
    for (const encoded of images) {
      if (typeof encoded !== 'string' || encoded.length > 5 * 1024 * 1024 || !/^[a-z\d+/]+={0,2}$/i.test(encoded)) throw invalid()
      const bytes = Buffer.from(encoded, 'base64')
      try {
        const info = await sharp(bytes, { limitInputPixels: 2000000 }).metadata()
        if (info.format !== 'webp' || !info.width || !info.height || (info.pages ?? 1) !== 1) throw invalid()
      } catch { throw invalid() }
      binaries.push(bytes)
    }
    const bundle = { id, shape, target: string(entry.target, 80), label: string(entry.label, 120), signature: string(entry.signature, 64),
      createdAt: validDate(entry.createdAt) ? entry.createdAt : new Date().toISOString(), ...(shape === 'sheet' && { labels: labels.map(label => string(label, 60)) }) }
    media.set(id, { bundle, binaries })
  }
  if (used.size !== media.size) throw invalid()
  for (const story of stories) {
    if ((story.art.cover && media.get(story.art.cover).bundle.shape !== 'cover') ||
        Object.values(story.art.scenes).some(id => media.get(id).bundle.shape !== 'scene') ||
        Object.values(story.art.portraits).some(({ id }) => media.get(id).bundle.shape !== 'sheet')) throw invalid()
  }
  return store.transaction(() => {
    for (const { bundle, binaries } of media.values()) {
      const existing = store.bundle(bundle.id)
      if (!existing) continue
      const images = store.images(bundle.id)
      if (['shape', 'target', 'label', 'signature', 'createdAt'].some(key => existing[key] !== bundle[key]) ||
          JSON.stringify(existing.labels ?? null) !== JSON.stringify(bundle.labels ?? null) ||
          images.length !== binaries.length || images.some((image, index) => !Buffer.from(image).equals(binaries[index]))) throw invalid()
    }
    for (const { bundle, binaries } of media.values()) if (!store.bundle(bundle.id)) store.saveBundle(bundle, binaries)
    for (const story of stories) {
      if (mode !== 'replace' && store.story(story.id)) {
        const original = story.id
        story.id = makeStory({}).id
        story.demo = story.demo ? original : false
      }
      store.saveStory(story)
    }
    if (restoreSettings && Array.isArray(input.profiles)) {
      for (const profile of input.profiles) {
        if (!isId(profile?.id)) throw invalid()
        store.saveProfile(connection({ ...profile, key: '', clearKey: false }, store.profile(profile.id)))
      }
      if (input.settings) {
        const value = settingsFrom(input.settings)
        if (value.textId && store.profile(value.textId)?.kind !== 'text') value.textId = ''
        if (value.imageId && store.profile(value.imageId)?.kind !== 'image') value.imageId = ''
        store.saveSettings(value)
      }
    }
    return stories.length
  })
}
