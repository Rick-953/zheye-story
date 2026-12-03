import { createHash, randomUUID } from 'node:crypto'
import { AppError, string } from './providers.mjs'

export { artRequest } from './visuals.mjs'

const director = `你是中文互动视觉小说的编剧。按玩家偏好、设定和已经发生的事实推进故事。用行动、对白和感官细节表达情绪。每小节只推进一个事件。分支选项的意图和代价应不同，不泄露之后的小节。故事自然收束时可以结束。
只返回一个 JSON 对象，结构为 {"sections":[{"slot":0,"title":"小节标题","cast":[{"name":"新角色","info":"身份与经历","personality":"性格","look":"可用于插画的外观"}],"panels":[{"speaker":"人物名，旁白留空","text":"一句至数句","cast":[{"name":"当前出场的人物名","expression":"平静","appearance":"日常"}],"stats":{"数值名称":2}}],"memory":"累计连续性笔记","scene":{"key":"稳定的英文地点标识","prompt":"背景地点、时间、天气、构图与可见物，不含人物和文字"},"choices":["选择一","选择二","选择三"],"ending":false}]}。
每节写 3 至 5 张对白或叙述卡，每张约 40 至 75 个汉字，默认简体中文。分支小节给出三个不同选项，结局设 ending 为 true、choices 为 []。自由续页的小节设 ending 为 false、choices 为 []。每节约 120 字的 memory 更新本路线此前的累计笔记，保留未解线索、关系变化和关键事实。同一地点的光照和陈设未变化时沿用既有 scene.key。
小节的 cast 只登记本节出场但尚无档案的角色，依据设定或前情给出姓名、身份和外貌，无新档案时用 []。已登记人物保持姓名与设定。卡片的 cast 只写当下在场者，表情尽量使用 平静、微笑、大笑、忧伤、发怒、惊讶、困惑、害羞、疲惫，appearance 可省略。stats 是卡片结束时的绝对数值，只可使用已定义的数值名，范围 0 至对应 max，省略的值沿用本路线上一张卡片。无变化时用 {}。严格遵循任务指定的 slot。`

export const digest = value => createHash('sha256').update(value).digest('hex')
export const genres = ['现实', '恋爱', '悬疑', '奇幻', '科幻', '冒险', '其他']
export const isRecord = value => value != null && typeof value === 'object' && !Array.isArray(value)

function personDetails(person) {
  return { name: string(person?.name, 50), info: string(person?.info, 360), personality: string(person?.personality, 250),
    look: string(person?.look, 360), side: person?.side === 'player' ? 'player' : 'other' }
}

export function storyCharacters(story, addPlayer = true) {
  const characters = []
  for (const person of Array.isArray(story.characters) ? story.characters.slice(0, 13).map(personDetails) : []) {
    if (person.name && !characters.some(character => character.name === person.name)) characters.push(person)
  }
  if (addPlayer && !characters.some(person => person.side === 'player')) {
    const player = characters.find(person => person.name === '我')
    if (player) player.side = 'player'
    else {
      if (characters.length === 13) characters.pop()
      characters.unshift(personDetails({ name: '我', side: 'player' }))
    }
  }
  return characters
}

export function storyDetails(input, addPlayer = true) {
  const title = string(input.title, 80)
  const description = string(input.description, 280)
  const premise = string(input.premise, 3500)
  if (!title || !premise) throw new AppError(400, '请填写故事标题和世界设定。')
  const stats = []
  if (input.stats != null && !Array.isArray(input.stats)) throw new AppError(400, '请填写有效的故事数值。')
  for (const stat of input.stats ?? []) {
    const name = string(stat?.name, 50)
    if (!name || !Number.isFinite(stat.max) || stat.max <= 0 || !Number.isFinite(stat.value) || stat.value < 0 ||
        stat.value > stat.max || stats.some(item => item.name === name)) throw new AppError(400, '数值名称须唯一，初始值须介于 0 和上限之间。')
    stats.push({ name, max: stat.max, value: stat.value })
  }
  return {
    title, description, premise, genre: genres.includes(input.genre) ? input.genre : '其他',
    preference: string(input.preference, 1800), system: string(input.system, 3600), style: string(input.style, 300),
    characters: storyCharacters(input, addPlayer), stats, autoArt: input.autoArt === true,
  }
}

export function makeStory(details) {
  const stamp = new Date().toISOString()
  return { ...structuredClone(details), id: randomUUID(), root: '', current: '', nodes: {}, art: { cover: '', scenes: {}, portraits: {}, assets: [] },
    playedAt: null, createdAt: stamp, updatedAt: stamp }
}

export const nodeOf = (story, id) => typeof id === 'string' && Object.hasOwn(story.nodes, id) ? story.nodes[id] : null
export const nextNodeId = node => node.preferredNext || node.next || ''
export const panelPosition = (node, position) => Number.isInteger(position) ? Math.max(0, Math.min(node.panels.length - 1, position)) : 0

export function ancestry(story, node) {
  const visited = new Set()
  const path = []
  while (node && !visited.has(node.id)) {
    path.push(node)
    visited.add(node.id)
    node = nodeOf(story, node.parent)
  }
  return path.reverse()
}

export function castFor(story, path) {
  const people = new Map(storyCharacters(story).map(person => [person.name, person]))
  for (const node of path) {
    for (const person of node.cast ?? []) if (!people.has(person.name)) people.set(person.name, person)
  }
  return [...people.values()]
}

function updateStats(values, definitions, updates = {}) {
  for (const { name, max } of definitions) if (Object.hasOwn(updates, name)) values[name] = Math.min(updates[name], max)
}

function statsFor(story, path) {
  const definitions = story.stats ?? []
  const values = Object.fromEntries(definitions.map(({ name, value }) => [name, value]))
  for (const node of path) for (const panel of node.panels) updateStats(values, definitions, panel.stats)
  return values
}

export function readerNode(story, node, path) {
  const definitions = story.stats ?? []
  const values = statsFor(story, path.slice(0, -1))
  const panels = node.panels.map(panel => {
    updateStats(values, definitions, panel.stats)
    return { ...panel, cast: panel.cast ?? [], stats: { ...values } }
  })
  return { ...node, cast: node.cast ?? [], next: nextNodeId(node), position: panelPosition(node, node.position), panels }
}

export function draftKey(story, note) {
  const { autoArt, characters, stats, ...details } = storyDetails(story)
  const legacyCast = !stats.length && characters.filter(person => person.side === 'player').length === 1 &&
    characters.some(person => person.name === '我' && person.side === 'player')
  if (legacyCast) {
    const cast = characters.filter(person => person.side !== 'player' || person.info || person.personality || person.look)
      .map(({ side, ...person }) => person)
    return digest(JSON.stringify([note, { ...details, characters: cast }])).slice(0, 32)
  }
  return digest(JSON.stringify([note, { ...details, characters, stats }])).slice(0, 32)
}

const script = item => ({ title: item.title, via: item.via, key: item.scene.key, memory: item.memory, panels: item.panels })

export function promptFor(story, node, slots, note, mode = node ? 'branch' : 'opening') {
  const { title, genre, description, premise, preference, system } = story
  const characters = storyCharacters(story)
  const stats = story.stats ?? []
  const revising = mode === 'revise'
  const path = ancestry(story, revising ? nodeOf(story, node.parent) : node)
  const start = Math.max(0, Math.floor((path.length - 1) / 8) * 8)
  const anchor = start ? `归档进度\n${path[start - 1].memory}` : ''
  const prefix = `${director}\n\n玩家设定\n${JSON.stringify({ title, genre, description, premise, preference, characters, stats })}\n\n附加写作要求\n${system}`
  const history = '已走过的小节（每行一节，按顺序）\n' + path.slice(start).map(item => JSON.stringify(script(item))).join('\n')
  const linear = 'slot 0 和 slot 1 是连续的两小节。slot 0 为自由续页，没有选择或结局。slot 1 紧接 slot 0 的剧情、角色、数值和累计笔记，以三个选择或结局结束。'
  const task = mode === 'opening' ? `写可直接游玩的开场。${linear}` : revising ?
    `这一小节是待改写的草稿。保留此前已经发生的剧情和进入本节的选择。\n${JSON.stringify({ ...script(node), cast: node.cast ?? [] })}\n${node.next ? linear : '用 slot 0 写完整的新版本。'}` :
    mode === 'upcoming' ? '用 slot 0 为当前小节写一份全新的紧接小节，保留当前小节及之前的剧情。新小节以三个选择或结局结束。' :
    `从同一段已走过的剧情出发，为这些选择各写紧接的一小节。各 slot 互相独立。\n${JSON.stringify(slots.map(slot => ({ slot, choice: node.choices[slot] })))}`
  const roster = castFor(story, path).filter(person => !characters.some(character => character.name === person.name))
  const tail = [anchor, history, `已登场的新增角色\n${JSON.stringify(roster)}`, `起始数值\n${JSON.stringify(statsFor(story, path))}`,
    task, note && `玩家的写作建议\n${note}`].filter(Boolean).join('\n\n')
  return { prefix, tail, cacheId: digest(`${story.id}\n${prefix}`).slice(0, 32) }
}

const failure = () => new AppError(502, '模型返回的剧情不完整。请检查小节、对白台本、角色、数值与选项。')

export function sectionDetails(section, { linear = false, legacy = false } = {}) {
  if (!isRecord(section)) throw failure()
  const title = string(section.title, 80)
  const memory = string(section.memory, 650)
  const scene = { key: string(section.scene?.key, 70).toLowerCase(), prompt: string(section.scene?.prompt, 750) }
  if (!title || !memory || !scene.key || !scene.prompt || !Array.isArray(section.panels) || section.panels.length < 2 ||
      section.panels.length > 8 || typeof section.ending !== 'boolean' || !Array.isArray(section.choices)) throw failure()
  const ending = section.ending
  const choices = section.choices.map(choice => string(choice, 150))
  if (linear || ending) {
    if (choices.length || (linear && ending)) throw failure()
  } else if (choices.length !== 3 || choices.includes('') || new Set(choices).size !== 3) throw failure()

  if (section.cast !== undefined && !Array.isArray(section.cast)) throw failure()
  const cast = (section.cast ?? []).map(person => personDetails({ ...person, side: 'other' }))
  if (cast.some(person => !person.name || (!legacy && (!person.info || !person.look))) ||
      new Set(cast.map(person => person.name)).size !== cast.length) throw failure()

  const panels = section.panels.map(panel => {
    const text = string(panel?.text, 600)
    const actors = legacy && panel?.cast === undefined ? [] : panel?.cast
    const stats = legacy && panel?.stats === undefined ? {} : panel?.stats
    if (!text || typeof panel.speaker !== 'string' || !Array.isArray(actors) || !isRecord(stats)) throw failure()
    const cast = actors.map(actor => {
      const name = string(actor?.name, 50)
      const expression = string(actor?.expression, 60)
      const appearance = string(actor?.appearance, 100)
      if (!name || !expression || (actor.appearance !== undefined && typeof actor.appearance !== 'string')) throw failure()
      return { name, expression, ...(appearance && { appearance }) }
    })
    if (new Set(cast.map(actor => actor.name)).size !== cast.length || Object.entries(stats).some(([name, value]) =>
      !name || name !== string(name, 50) || !Number.isFinite(value) || value < 0)) throw failure()
    return { speaker: string(panel.speaker, 60), text,
      ...((!legacy || panel.cast !== undefined) && { cast }), ...((!legacy || panel.stats !== undefined) && { stats }) }
  })
  return { title, memory, scene, panels, cast, ending, choices, drafts: {}, activeDraft: '' }
}

export function parseSections(text, slots, { linear = false, story, node, mode } = {}) {
  let data
  try { data = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')) } catch { throw failure() }
  if (!Array.isArray(data?.sections) || data.sections.length !== slots.length) throw failure()
  const sections = new Map(data.sections.map(section => [section?.slot, section]))
  if (slots.some(slot => !sections.has(slot))) throw failure()
  const path = story ? ancestry(story, mode === 'revise' ? nodeOf(story, node.parent) : node) : []
  const people = new Set(story ? castFor(story, path).map(person => person.name) : [])
  const limits = new Map(story?.stats?.map(({ name, max }) => [name, max]))
  return slots.map(slot => {
    const section = sectionDetails(sections.get(slot), { linear: linear && slot === slots[0] })
    const names = new Set(people)
    for (const person of section.cast) {
      if (story && names.has(person.name)) throw failure()
      names.add(person.name)
      if (linear) people.add(person.name)
    }
    if (story && section.panels.some(panel => (panel.speaker && !names.has(panel.speaker)) ||
      panel.cast.some(actor => !names.has(actor.name)) || Object.entries(panel.stats).some(([name, value]) =>
        !limits.has(name) || value > limits.get(name)))) throw failure()
    return { slot, ...section }
  })
}
