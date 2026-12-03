import sharp from 'sharp'
import { AppError, connection, string } from './providers.mjs'
import { isRecord, makeStory, nodeOf, panelPosition, sectionDetails, storyDetails } from './story.mjs'
import { upgradeDemo } from './demos.mjs'
import { settingsFrom } from './store.mjs'

export const backupLimit = 128 * 1024 * 1024
export const isId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(value) && !Object.hasOwn(Object.prototype, value)
const invalid = () => new AppError(400, '备份内容不完整或损坏，未更改本地存档。')
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))
const demoIds = new Set(['demo-coast', 'demo-glass', 'demo-orbit'])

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
  if (!isId(input?.id) || !validDate(input.createdAt) || !validDate(input.updatedAt) || !isRecord(input.nodes) ||
      !isRecord(input.art) || !Array.isArray(input.art.assets)) throw invalid()
  const demo = input.demo === true ? demoIds.has(input.id) : demoIds.has(input.demo) && input.demo
  let details
  try { details = storyDetails(input, false) } catch { throw invalid() }
  const story = { ...makeStory(details), id: input.id, root: input.root, current: input.current,
    createdAt: input.createdAt, updatedAt: input.updatedAt, playedAt: validDate(input.playedAt) ? input.playedAt : null,
    demo }
  for (const [id, raw] of Object.entries(input.nodes)) {
    if (!isId(id) || !isRecord(raw) || raw.id !== id || (raw.parent !== '' && !isId(raw.parent)) ||
        (raw.next !== undefined && raw.next !== '' && !isId(raw.next)) ||
        (raw.preferredNext !== undefined && !isId(raw.preferredNext)) ||
        (raw.activeDraft !== undefined && raw.activeDraft !== '' && !isId(raw.activeDraft)) ||
        (raw.drafts !== undefined && !isRecord(raw.drafts))) throw invalid()
    let section
    try { section = sectionDetails(raw, { linear: Boolean(raw.next), legacy: true }) } catch { throw invalid() }
    story.nodes[id] = { ...section, id, parent: raw.parent, via: string(raw.via, 150), next: raw.next ?? '',
      position: panelPosition(section, raw.position),
      visitedAt: validDate(raw.visitedAt) ? raw.visitedAt : null,
      activeDraft: raw.activeDraft ?? '',
      ...(raw.preferredNext && { preferredNext: raw.preferredNext }),
    }
    if (raw.revision !== undefined) {
      const { of, key, note } = raw.revision ?? {}      if (!isRecord(raw.revision) || !isId(of) || !isId(key) || typeof note !== 'string') throw invalid()
      story.nodes[id].revision = { of, key, note: string(note, 800) }
    }
    for (const [key, draft] of Object.entries(raw.drafts ?? {})) {
      if (!isId(key) || !isRecord(draft) || !Array.isArray(draft.ids) || draft.ids.length !== 3 || draft.ids.some(item => !isId(item))) throw invalid()
      story.nodes[id].drafts[key] = { note: string(draft.note, 800), ids: draft.ids }
    }
  }
  const nodes = Object.values(story.nodes)
  if (nodes.length) {
    if (!nodeOf(story, story.root) || nodeOf(story, story.root).parent || !nodeOf(story, story.current)) throw invalid()
  } else if (story.root !== '' || story.current !== '') throw invalid()
  const edges = new Map(nodes.map(({ id }) => [id, []]))
  const revisions = new Set()
  const addChild = (source, id, via) => {
    const child = nodeOf(story, id)
    if (!child || child.parent !== source.id || child.via !== via || child.revision) throw invalid()
    edges.get(source.id).push(id)
  }
  for (const node of nodes) {
    if (node.activeDraft && !Object.hasOwn(node.drafts, node.activeDraft)) throw invalid()
    if (node.next) addChild(node, node.next, '')
    if (node.preferredNext) {
      const preferred = nodeOf(story, node.preferredNext)
      if (!node.next || !preferred || (preferred.id !== node.next && preferred.revision?.of !== node.next)) throw invalid()
    }
    for (const draft of Object.values(node.drafts)) {
      if (node.ending || node.next) throw invalid()
      draft.ids.forEach((id, index) => addChild(node, id, node.choices[index]))
    }
    if (node.revision) {
      const { of, key } = node.revision
      const source = nodeOf(story, of)
      const signature = `${of}:${key}`
      if (!source || source.parent !== node.parent || source.via !== node.via ||
          revisions.has(signature) || node.id === story.root) throw invalid()
      revisions.add(signature)
      edges.get(of).push(node.id)
    }
  }
  const reachable = new Set()
  const stack = story.root ? [story.root] : []
  while (stack.length) {
    const id = stack.pop()
    if (reachable.has(id)) throw invalid()
    reachable.add(id)
    for (const child of edges.get(id)) stack.push(child)
  }
  if (reachable.size !== nodes.length) throw invalid()
  const assets = [...new Set(input.art.assets)]
  if (assets.some(id => !isId(id)) || (input.art.cover && !assets.includes(input.art.cover)) ||
      (input.art.scenes !== undefined && !isRecord(input.art.scenes)) ||
      (input.art.portraits !== undefined && !isRecord(input.art.portraits))) throw invalid()
  const scenes = Object.entries(input.art.scenes ?? {})
  if (scenes.some(([key, id]) => !key.startsWith('scene:') || key.length > 76 || !assets.includes(id))) throw invalid()
  const portraits = Object.entries(input.art.portraits ?? {})
  if (portraits.some(([key, portrait]) => {
    const character = key.startsWith('person:') && key.length > 7 && key.length <= 57
    return !character || !assets.includes(portrait?.id) ||
      !Number.isInteger(portrait.tile) || portrait.tile < 1 || portrait.tile > 9
  })) throw invalid()
  story.art = { cover: input.art.cover || '', scenes: Object.fromEntries(scenes), portraits: Object.fromEntries(portraits), assets }
  upgradeDemo(story)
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
        const info = await sharp(bytes, { limitInputPixels: 1536 ** 2 }).metadata()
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
        if (story.demo === true) story.demo = story.id
        story.id = makeStory({}).id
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
