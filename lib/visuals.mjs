import { AppError, string } from './providers.mjs'

const sets = {
  expressions: ['平静', '微笑', '大笑', '忧伤', '发怒', '惊讶', '困惑', '害羞', '疲惫'],
  poses: ['站立', '回头', '挥手', '侧身行走', '抱臂', '伸手', '坐下', '低头', '抬头望远'],
  outfits: ['日常', '通勤', '盛装', '居家', '雨天', '冬装', '夏装', '旅行', '睡衣'],
}

function describe(person) {
  return `${person.name}，${person.look || person.info || '外观符合故事设定'}，${person.personality || '自然神态'}，微微面向画面${person.side === 'player' ? '右' : '左'}侧`
}

export function artRequest(story, input, transparent = false) {
  const { shape } = input
  const note = string(input.note, 800)
  const style = story.style || '精致的日系 Galgame 动画插画，清晰线稿与自然光影'
  if (shape === 'cover') return { shape, target: 'cover', label: '故事封面', prompt:
    `视觉小说竖版封面，3:4，核心人物置于中央，兼顾横向裁切，无文字水印。${style}。${story.title}：${story.description || story.premise}。${story.characters.map(describe).join('；')}。${note}` }
  if (shape === 'scene') {
    const node = Object.hasOwn(story.nodes, input.node) && story.nodes[input.node]
    if (!node) throw new AppError(404, '请先生成当前小节。')
    return { shape, target: `scene:${node.scene.key}`, label: node.title, prompt:
      `为视觉小说绘制横屏 4:3 连续场景背景。${style}。${node.scene.prompt}。环境叙事，有前中远景；没有人物、立绘、对白、文字或边框。${note}` }
  }
  if (shape !== 'sheet') throw new AppError(400, '请选择素材类型。')
  const cast = input.template === 'cast'
  const character = input.character ? story.characters.find(person => person.name === input.character) : story.characters[0]
  if (cast && story.characters.length < 9) throw new AppError(400, '九人模板需要先设定九名角色。')
  if (!cast && !character) throw new AppError(400, '请先选择已设定的角色。')
  const template = Object.hasOwn(sets, input.template) ? input.template : 'expressions'
  const people = story.characters.slice(0, 9)
  const labels = cast ? people.map(person => person.name) : sets[template]
  const descriptions = cast ? people.map(describe) : labels.map(label => `${describe(character)}，${label}`)
  const background = transparent ? '背景完全透明，保留发梢、薄纱等半透明边缘，不要绘制棋盘格或任何底色' : '所有空白区域使用纯色 #00ff00 色键绿，衣物避开此色'
  return { shape, transparent, target: cast ? 'cast' : template, label: cast ? '九人立绘' : character.name, labels, prompt:
    `横纵各三格的正方形角色立绘图集，九格严格等宽等高，从左到右逐行排列。${style}。每格单人从头顶到腰下，尺寸统一，手臂与发梢留在格内。${cast ? '九个独立人物，各占一格。' : '九格必须是同一个人物，面貌发型保持一致。'}${background}；没有边框、格线、文字、地面或阴影。\n${descriptions.map((item, index) => `${index + 1}. ${item}`).join('\n')}\n${note}` }
}

export function applyArt(story, bundle, input) {
  if (bundle.shape === 'cover') story.art.cover = bundle.id
  if (bundle.shape === 'scene') {
    const scene = input.node && Object.hasOwn(story.nodes, input.node) && story.nodes[input.node].scene
    if (input.node && !scene) throw new AppError(404, '找不到这个小节。')
    story.art.scenes[scene ? `scene:${scene.key}` : bundle.target] = bundle.id
  }
  if (bundle.shape !== 'sheet') return
  const assign = (name, tile) => {
    if (!story.characters.some(person => person.name === name) || !Number.isInteger(tile) || tile < 1 || tile > 9) throw new AppError(400, '请选择角色和有效的裁切图。')
    story.art.portraits ??= {}
    story.art.portraits[`person:${name}`] = { id: bundle.id, tile }
  }
  if (input.tile != null) assign(input.character, input.tile)
  else if (bundle.target === 'cast') bundle.labels.forEach((name, index) => assign(name, index + 1))
  else assign(bundle.label, 1)
}
