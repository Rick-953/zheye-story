import { createHash, randomUUID } from 'node:crypto'
import { AppError, string } from './providers.mjs'

const director = `你是中文互动视觉小说的编剧。按玩家偏好、设定和已发生的事实推进故事。人物用行动、对白和具体感官细节表达情绪。每小节只推进一个事件，以具有后果的选择结束。三个选项的意图和代价应不同，不泄露随后小节的未揭示信息。故事自然收束时允许结局。
只返回一个 JSON 对象，不要 Markdown。结构为 {"sections":[{"slot":0,"title":"小节标题","panels":[{"speaker":"人物名，旁白留空","text":"一句至数句"}],"memory":"承接前文的累计连续性笔记（约120字，保留未解线索、关系变化和关键事实）","scene":{"key":"稳定的英文地点标识","prompt":"背景的地点、时间、天气、构图以及可见物，不含人物和文字"},"choices":["选择一","选择二","选择三"],"ending":false}]}。
每节写 3 至 5 张对白或叙述卡，每张约 40 至 75 个汉字，默认简体中文。结束小节设 ending 为 true，choices 为 []。每节只能描述自己那条路线，继承它的前情。地点光照和陈设未变化时沿用既有场景 key。slot 按当次任务指定，不得额外生成章节。`

export const digest = value => createHash('sha256').update(value).digest('hex')
export const genres = ['现实', '恋爱', '悬疑', '奇幻', '科幻', '冒险', '其他']

export function storyDetails(input) {
  const title = string(input.title, 80)
  const description = string(input.description, 280)
  const premise = string(input.premise, 3500)
  if (!title || !premise) throw new AppError(400, '请填写故事标题和世界设定。')
  return {
    title, description, premise, genre: genres.includes(input.genre) ? input.genre : '其他',
    preference: string(input.preference, 1800), system: string(input.system, 3600), style: string(input.style, 300),
    characters: Array.isArray(input.characters) ? input.characters.slice(0, 12).map(character => ({
      name: string(character?.name, 50), info: string(character?.info, 360),
      personality: string(character?.personality, 250), look: string(character?.look, 360),
    })).filter(character => character.name) : [],
  }
}

export function makeStory(details) {
  const stamp = new Date().toISOString()
  return { ...details, id: randomUUID(), root: '', current: '', nodes: {}, art: { cover: '', scenes: {}, portraits: {}, assets: [] },
    playedAt: null, createdAt: stamp, updatedAt: stamp }
}

export const nodeOf = (story, id) => typeof id === 'string' && Object.hasOwn(story.nodes, id) ? story.nodes[id] : null

export function ancestry(story, node) {
  const visited = new Set()
  const path = []
  while (node && !visited.has(node.id)) {
    path.unshift(node)
    visited.add(node.id)
    node = nodeOf(story, node.parent)
  }
  return path
}

export function promptFor(story, node, slots, note) {
  const { title, genre, description, premise, preference, characters, system } = story
  const path = node ? ancestry(story, node) : []
  const start = Math.max(0, Math.floor((path.length - 1) / 8) * 8)
  const anchor = start ? `\n\n归档进度\n${path[start - 1].memory}` : ''
  const prefix = `${director}\n\n玩家设定\n${JSON.stringify({ title, genre, description, premise, preference, characters })}\n\n附加写作要求\n${system}${anchor}`
  const history = '已走过的小节（每行一节，按顺序）\n' + path.slice(start).map(item => JSON.stringify({
    title: item.title, via: item.via, key: item.scene.key, memory: item.memory, panels: item.panels.map(panel => [panel.speaker, panel.text]),
  })).join('\n')
  const tail = [
    node ? `为这些选择各写紧接的一小节\n${JSON.stringify(slots.map(slot => ({ slot, choice: node.choices[slot] })))}` : '只写序章，slot 为 0。开场应可直接游玩。',
    note && `玩家对下一节的修改建议\n${note}`,
  ].filter(Boolean).join('\n\n')
  return { prefix, tail: `${history}\n\n${tail}`, cacheId: digest(`${story.id}\n${prefix}`).slice(0, 32) }
}

export function parseSections(text, slots) {
  const failure = () => new AppError(502, '模型返回的剧情不完整。需要每条路线的一小节、对白以及三项选择或结局。')
  let data
  try { data = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')) } catch { throw failure() }
  if (!Array.isArray(data?.sections) || data.sections.length !== slots.length) throw failure()
  const seen = new Set()
  return data.sections.map(section => {
    const slot = section?.slot
    if (!slots.includes(slot) || seen.has(slot)) throw failure()
    seen.add(slot)
    const title = string(section.title, 80)
    const memory = string(section.memory, 650)
    const scene = { key: string(section.scene?.key, 70).toLowerCase(), prompt: string(section.scene?.prompt, 750) }
    const panels = Array.isArray(section.panels) ? section.panels.slice(0, 8).map(panel => ({
      speaker: string(panel?.speaker, 60), text: string(panel?.text, 600),
    })).filter(panel => panel.text) : []
    const ending = section.ending === true
    const choices = ending ? [] : Array.isArray(section.choices) ? section.choices.map(choice => string(choice, 150)) : []
    if (!title || !memory || !scene.key || !scene.prompt || panels.length < 2 ||
        (!ending && (choices.length !== 3 || choices.includes('') || new Set(choices).size !== 3))) throw failure()
    return { slot, title, memory, scene, panels, ending, choices, drafts: {}, activeDraft: '' }
  })
}

const expressions = ['平静', '微笑', '大笑', '忧伤', '发怒', '惊讶', '困惑', '害羞', '疲惫']
const actions = ['站立', '回头', '挥手', '侧身行走', '抱臂', '伸手', '坐下', '低头', '抬头望远']
const outfits = ['日常', '通勤', '盛装', '居家', '雨天', '冬装', '夏装', '旅行', '睡衣']

export function artRequest(story, input) {
  const { shape } = input
  const note = string(input.note, 800)
  const style = story.style || '细腻的日系视觉小说插画，色彩克制、光照自然'
  if (shape === 'cover') return { shape, target: 'cover', label: '故事封面', prompt:
    `为视觉小说画一张竖版封面，3:4，关键元素在中央安全区，无文字、版式标签或水印。风格：${style}。故事《${story.title}》：${story.description || story.premise}。角色：${story.characters.map(visualCharacter).join('；')}。${note}` }
  if (shape === 'scene') {
    const node = nodeOf(story, input.node)
    if (!node) throw new AppError(404, '请先生成当前小节。')
    return { shape, target: `scene:${node.scene.key}`, label: node.title, prompt:
      `为视觉小说生成横版 4:3 场景背景。人物和可读文字都不要。中央区域和画面下部应留出对白空间，主要构图避开边缘。风格：${style}。场景：${node.scene.prompt}。${note}` }
  }
  if (shape !== 'sheet') throw new AppError(400, '请选择素材类型。')
  const cast = input.template === 'cast'
  const character = story.characters.find(item => item.name === input.character) ?? story.characters[0]
  if (cast && story.characters.length < 9) throw new AppError(400, '九角色模板需要在故事设定中先写九名角色。')
  if (!cast && !character) throw new AppError(400, '请先在故事设定中添加角色。')
  const labels = cast ? story.characters.slice(0, 9).map(item => item.name) : input.template === 'poses' ? actions : input.template === 'outfits' ? outfits : expressions
  const descriptions = cast ? story.characters.slice(0, 9).map(visualCharacter) : labels.map(label => `${visualCharacter(character)}，状态：${label}`)
  return { shape, target: '', label: cast ? '九角色' : character.name, labels, prompt:
    `生成一张正方形 3×3 立绘图集。整张画布恰好九个等大的正方形格子，顺序为从左到右、从上到下。每格一个居中半身像，构图比例统一，四周各留约 8% 空白，头发或身体不要越界。不要画网格线、格号、边框、文字或投影。若支持透明底请使用透明底，否则使用统一的纯色背景。风格：${style}。\n${descriptions.map((description, index) => `${index + 1}. ${description}`).join('\n')}\n${note}` }
}

function visualCharacter({ name, look, personality }) {
  return `${name}，${look || '外观符合人物设定'}，${personality || '自然的表情和体态'}`
}
