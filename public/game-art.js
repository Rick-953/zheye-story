export const gameBasePath = typeof window === 'undefined' ? '' : new URL('.', import.meta.url).pathname.slice(0, -1)
const defaultExpression = text => /笑|喜悦|开心|smil|happy/i.test(text) ? 'smile' : /惊|疑|怒|忧|困惑|害怕|surpris|shock/i.test(text) ? 'surprise' : 'neutral'

function demoOf(story) {
  const id = story.demo === true ? story.id : story.demo
  return ['demo-coast', 'demo-glass', 'demo-orbit'].includes(id) ? id.slice(5) : ''
}

export function spriteFor(story, actor) {
  const name = actor.name
  const portrait = story.art?.portraits?.[`person:${name}`]
  if (portrait) {
    const active = story.bundles?.find(bundle => bundle.id === portrait.id)
    const sheets = [active, ...(story.bundles || []).filter(bundle => bundle.id !== portrait.id && bundle.label === name)]
    for (const cue of [actor.appearance, actor.expression].filter(Boolean)) {
      for (const sheet of sheets) {
        if (sheet?.shape !== 'sheet' || sheet.target === 'cast' || sheet.label !== name) continue
        const index = sheet.labels?.indexOf(cue) ?? -1
        if (index >= 0) return `${gameBasePath}/api/media/${sheet.id}/${index + 1}`
      }
    }
    return `${gameBasePath}/api/media/${portrait.id}/${portrait.tile}`
  }
  const demo = demoOf(story)
  if (!demo) return ''
  const roles = { '我': 'player', '许遥': 'other', '林葵': 'other', '苏岑': 'other', '老站长': 'conductor' }
  const role = roles[name]
  if (!role || role === 'conductor' && demo !== 'coast') return ''
  return `${gameBasePath}/assets/cast-${demo}-${role}-${defaultExpression(actor.expression || '')}.webp`
}

export function missingStageArt(story) {
  const node = story.node
  if (!node) return []
  const tasks = story.scene ? [] : [{ shape: 'scene', node: node.id }]
  const present = new Set(node.panels.flatMap(panel => [panel.speaker, ...(panel.cast || []).map(actor => actor.name)]))
  for (const actor of story.cast || story.characters) {
    if ((actor.side === 'player' || present.has(actor.name)) && !spriteFor(story, actor)) tasks.push({ shape: 'sheet', template: 'expressions', character: actor.name })
  }
  return tasks
}
