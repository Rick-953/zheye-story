import { AppError, limitedBytes, string } from './providers.mjs'

let registry, refreshed = 0, pending
const owners = {
  'api.openai.com': 'openai', 'api.anthropic.com': 'anthropic', 'generativelanguage.googleapis.com': 'google',
  'openrouter.ai': 'openrouter', 'api.deepseek.com': 'deepseek', 'dashscope.aliyuncs.com': 'alibaba-cn',
  'api.moonshot.cn': 'moonshotai-cn', 'api.siliconflow.cn': 'siliconflow-cn', 'api.groq.com': 'groq',
}

async function getRegistry() {
  if (registry && Date.now() - refreshed < 6 * 3600000) return registry
  if (!pending) pending = (async () => {
    const response = await fetch('https://models.dev/api.json', { redirect: 'error', signal: AbortSignal.timeout(12000) })
    if (!response.ok) throw new Error()
    const data = JSON.parse((await limitedBytes(response, 24 * 1024 * 1024)).toString('utf8'))
    registry = data
    refreshed = Date.now()
    return data
  })().catch(() => {
    if (registry) return registry
    throw new AppError(502, '暂时无法读取公开模型目录。仍可使用供应商返回的模型 ID。')
  }).finally(() => { pending = null })
  return pending
}

function metadata(model, owner, official) {
  return {
    id: model.id, name: model.name, provider: owner?.name, source: owner?.id, exact: official,
    input: model.modalities?.input, output: model.modalities?.output,
    context: model.limit?.context, maxOutput: model.limit?.output, released: model.release_date, updated: model.last_updated,
    reasoning: model.reasoning, structured: model.structured_output, tools: model.tool_call,
    efforts: model.reasoning_options?.flatMap(option => option.values ?? option.levels ?? []).map(value => value.id ?? value),
    price: model.cost && { input: model.cost.input, output: model.cost.output, cacheRead: model.cost.cache_read, cacheWrite: model.cost.cache_write },
  }
}

export async function enrich(models, base) {
  let data
  try { data = await getRegistry() } catch { return models }
  const owner = data[owners[new URL(base).hostname]]
  return models.map(model => {
    const exact = owner?.models?.[model.id]
    const match = exact ? { model: exact, owner } : ['openai', 'anthropic', 'google', 'deepseek'].map(id => data[id])
      .flatMap(item => item?.models?.[model.id] ? [{ model: item.models[model.id], owner: item }] : [])[0]
    const reference = match ? metadata(match.model, match.owner, Boolean(exact)) : {}
    return { ...reference, ...Object.fromEntries(Object.entries(model).filter(([, value]) => value != null)) }
  })
}

export async function recentModels(query) {
  const data = await getRegistry()
  const keyword = string(query.get('q'), 100).toLowerCase()
  const output = string(query.get('output'), 30)
  const input = string(query.get('input'), 30)
  const since = new Date()
  since.setUTCFullYear(since.getUTCFullYear() - 1)
  const maxDate = new Date().toISOString().slice(0, 10)
  const minDate = since.toISOString().slice(0, 10)
  const items = Object.values(data)
    .flatMap(owner => Object.values(owner.models ?? {}).map(model => ({ model, owner })))
    .filter(({ model, owner }) => {
      const date = model.release_date
      return date >= minDate && date <= maxDate && (!output || model.modalities?.output?.includes(output)) &&
        (!input || model.modalities?.input?.includes(input)) &&
        (!keyword || `${model.id} ${model.name} ${owner.name}`.toLowerCase().includes(keyword))
    })
    .sort((left, right) => right.model.release_date.localeCompare(left.model.release_date))
  const page = Math.max(1, Math.min(100, Number.parseInt(query.get('page'), 10) || 1))
  return {
    models: items.slice((page - 1) * 30, page * 30).map(({ model, owner }) => metadata(model, owner, true)),
    page, total: items.length, since: minDate, fetched: new Date(refreshed).toISOString(),
  }
}
