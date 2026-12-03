import { isIP } from 'node:net'

export class AppError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export const protocols = {
  text: ['responses', 'chat', 'anthropic', 'gemini'],
  image: ['images', 'gemini-image', 'router-image'],
}

export const presets = [
  { name: 'Mirrorium', kind: 'text', protocol: 'responses', base: 'https://sub.dir.mirrorium.cn/v1', model: 'gpt-6.2-sol', effort: 'max', cacheKey: true },
  { name: 'UMAPIs', kind: 'image', protocol: 'images', base: 'https://de-sub.umapis.com/v1', model: 'gpt-image-2.6-flare' },
  { name: 'OpenAI', kind: 'text', protocol: 'responses', base: 'https://api.openai.com/v1', cacheKey: true },
  { name: 'Anthropic', kind: 'text', protocol: 'anthropic', base: 'https://api.anthropic.com/v1' },
  { name: 'Google Gemini', kind: 'text', protocol: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta' },
  { name: 'OpenRouter', kind: 'text', protocol: 'chat', base: 'https://openrouter.ai/api/v1' },
  { name: 'DeepSeek', kind: 'text', protocol: 'chat', base: 'https://api.deepseek.com/v1' },
  { name: '通义千问', kind: 'text', protocol: 'chat', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { name: 'Kimi', kind: 'text', protocol: 'chat', base: 'https://api.moonshot.cn/v1' },
  { name: '硅基流动', kind: 'text', protocol: 'chat', base: 'https://api.siliconflow.cn/v1' },
  { name: 'Groq', kind: 'text', protocol: 'chat', base: 'https://api.groq.com/openai/v1' },
  { name: 'Ollama', kind: 'text', protocol: 'chat', base: 'http://127.0.0.1:11434/v1' },
  { name: 'LM Studio', kind: 'text', protocol: 'chat', base: 'http://127.0.0.1:1234/v1' },
  { name: 'OpenAI Images', kind: 'image', protocol: 'images', base: 'https://api.openai.com/v1' },
  { name: 'Google Gemini 生图', kind: 'image', protocol: 'gemini-image', base: 'https://generativelanguage.googleapis.com/v1beta' },
  { name: 'OpenRouter 生图', kind: 'image', protocol: 'router-image', base: 'https://openrouter.ai/api/v1' },
]

export const imageModels = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2.6', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.5']
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]'])
const googleProtocol = protocol => protocol.startsWith('gemini')
const efforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const priceFields = ['input', 'output', 'cacheRead', 'cacheWrite', 'image']
const rejectedStatuses = new Set([400, 401, 402, 403, 404, 405, 413, 415, 422, 429])

export function string(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

export function endpoint(value, protocol) {
  let url
  try { url = new URL(value) } catch { throw new AppError(400, '请输入完整的 API 地址。') }
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && localHosts.has(url.hostname)))) {
    throw new AppError(400, '远程 API 地址须使用 HTTPS。本机 API 可使用 HTTP。请把密钥填在专用字段。')
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|responses|images\/generations|messages|models)$/, '')
  const prefix = path || (googleProtocol(protocol) ? '/v1beta' : url.hostname === 'openrouter.ai' ? '/api/v1' : '/v1')
  return `${url.origin}${prefix}`
}

export function connection(input, previous) {
  const { kind, protocol } = input
  if (!protocols[kind]?.includes(protocol)) throw new AppError(400, '请选择有效的 API 协议。')
  const base = endpoint(string(input.base, 600), protocol)
  const suppliedKey = string(input.key, 1200)
  if (/[\s\u0080-\uffff]/.test(suppliedKey)) throw new AppError(400, 'API 密钥中含有空格或无效字符。')
  const sameEndpoint = previous?.base === base && previous?.protocol === protocol && previous?.kind === kind
  const key = input.clearKey ? '' : suppliedKey || (sameEndpoint ? previous.key : '') || ''
  const prices = Object.fromEntries(priceFields.map(field => {
    const value = input.prices?.[field]
    const amount = (typeof value === 'string' || typeof value === 'number') && String(value).trim() ? Number(value) : NaN
    return [field, Number.isFinite(amount) && amount >= 0 && amount <= 1e6 ? amount : null]
  }))
  const size = /^(?:auto|\d{3,4}x\d{3,4})$/.test(input.size) ? input.size : ''
  return {
    id: input.id, kind, protocol, base, key, prices, size,
    name: string(input.name, 50) || new URL(base).host,
    model: string(input.model, 180).replace(googleProtocol(protocol) ? /^models\// : /^$/, ''),
    effort: efforts.includes(input.effort) ? input.effort : '',
    json: input.json === true,
    cacheKey: input.cacheKey === true,
    cacheWrite: input.cacheWrite === true,
    outputField: input.outputField === 'max_completion_tokens' ? input.outputField : 'max_tokens',
    quality: ['low', 'medium', 'high', 'auto'].includes(input.quality) ? input.quality : 'medium',
  }
}

export function publicConnection({ key, ...profile }) {
  return { ...profile, hasKey: Boolean(key), ready: Boolean(profile.model && (key || localHosts.has(new URL(profile.base).hostname))) }
}

function headersFor(profile) {
  if (!profile.key && !localHosts.has(new URL(profile.base).hostname)) {
    throw new AppError(400, '请先填写此 API 的密钥。')
  }
  if (googleProtocol(profile.protocol)) return { 'x-goog-api-key': profile.key }
  if (profile.protocol === 'anthropic') return { 'x-api-key': profile.key, 'anthropic-version': '2023-06-01' }
  return profile.key ? { Authorization: `Bearer ${profile.key}` } : {}
}

export async function limitedBytes(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw new AppError(502, 'API 返回的数据超过大小限制。')
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    size += chunk.length
    if (size > limit) throw new AppError(502, 'API 返回的数据超过大小限制。')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

async function request(profile, path, body, signal, timeout = 20000) {
  const headers = headersFor(profile)
  const timeoutSignal = AbortSignal.timeout(timeout)
  let response
  try {
    response = await fetch(`${profile.base}${path}`, {
      method: body ? 'POST' : 'GET', headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body), redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal,
    })
    if (!response.ok) {
      await response.body?.cancel()
      const detail = {
        400: '请检查模型 ID、协议或生成参数', 401: '密钥无效或已失效', 402: '供应商余额不足',
        403: '该密钥或分组没有调用权限', 404: '请检查 API 地址、协议和模型 ID', 429: '供应商限流，请稍后重试',
      }[response.status] || '请检查供应商状态'
      const error = new AppError(502, `供应商返回 HTTP ${response.status}。${detail}。`)
      error.rejected = rejectedStatuses.has(response.status)
      throw error
    }
    return JSON.parse((await limitedBytes(response, 36 * 1024 * 1024)).toString('utf8'))
  } catch (error) {
    if (error instanceof AppError) throw error
    if (signal?.aborted) throw new AppError(409, '生成已取消，供应商可能已开始计费。')
    if (timeoutSignal.aborted) throw new AppError(504, '等待供应商超时。可以稍后手动重试。')
    throw new AppError(502, '无法读取 API 响应。请检查网络、接口地址和所选协议。')
  }
}

export async function listModels(profile) {
  const models = new Map()
  const gemini = googleProtocol(profile.protocol)
  let next = ''
  for (let page = 0; page < 6; page++) {
    const query = gemini ? `?pageSize=100${next ? `&pageToken=${encodeURIComponent(next)}` : ''}` :
      next ? `?after_id=${encodeURIComponent(next)}` : ''
    const data = await request(profile, `/models${query}`)
    if (!Array.isArray(data.models ?? data.data)) throw new AppError(502, 'API 没有返回可识别的模型列表。可手动输入模型 ID。')
    for (const raw of data.models ?? data.data) {
      if (gemini && raw.supportedGenerationMethods && !raw.supportedGenerationMethods.includes('generateContent')) continue
      const id = string(raw.id ?? raw.name, 180).replace(/^models\//, '')
      if (!id) continue
      const architecture = raw.architecture ?? {}
      models.set(id, {
        id, name: string(raw.displayName ?? raw.display_name ?? raw.name, 150) || id,
        input: architecture.input_modalities, output: architecture.output_modalities,
        context: raw.context_length ?? raw.inputTokenLimit,
        maxOutput: raw.outputTokenLimit ?? raw.top_provider?.max_completion_tokens,
        created: raw.created_at ?? (raw.created > 0 ? new Date(raw.created * 1000).toISOString().slice(0, 10) : null),
      })
    }
    next = gemini ? data.nextPageToken : profile.protocol === 'anthropic' && data.has_more ? data.last_id : ''
    if (!next) break
  }
  return [...models.values()]
}

const tokens = value => Number.isSafeInteger(value) && value >= 0 ? value : 0

export function readUsage(data, profile) {
  const usage = data.usage ?? data.usageMetadata
  if (!usage) return null
  const cachedField = usage.input_tokens_details?.cached_tokens ?? usage.prompt_tokens_details?.cached_tokens ??
    usage.prompt_cache_hit_tokens ?? usage.cache_read_input_tokens ?? usage.cachedContentTokenCount
  const writtenField = usage.cache_creation_input_tokens ?? usage.input_tokens_details?.cache_write_tokens
  const written = writtenField == null ? 0 : Number.isSafeInteger(writtenField) && writtenField >= 0 ? writtenField : null
  const cached = Number.isSafeInteger(cachedField) && cachedField >= 0 ? cachedField : null
  const rawInput = usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount ??
    (usage.prompt_cache_miss_tokens !== undefined && !(cachedField != null && cached == null) ?
      tokens(usage.prompt_cache_miss_tokens) + (cached ?? 0) : undefined)
  const rawOutput = usage.output_tokens ?? usage.completion_tokens ??
    (usage.candidatesTokenCount !== undefined || usage.thoughtsTokenCount !== undefined ?
      tokens(usage.candidatesTokenCount) + tokens(usage.thoughtsTokenCount) : undefined)
  const invalidAnthropicCache = profile.protocol === 'anthropic' &&
    ((cachedField != null && cached == null) || (writtenField != null && written == null))
  const input = typeof rawInput === 'number' && !invalidAnthropicCache ?
    tokens(rawInput) + (profile.protocol === 'anthropic' ? (cached ?? 0) + (written ?? 0) : 0) : null
  const output = typeof rawOutput === 'number' ? tokens(rawOutput) : null
  const reasoning = tokens(usage.output_tokens_details?.reasoning_tokens ?? usage.completion_tokens_details?.reasoning_tokens ?? usage.thoughtsTokenCount)
  const cost = new URL(profile.base).hostname === 'openrouter.ai' && Number.isFinite(usage.cost) && usage.cost >= 0 ? usage.cost : null
  return { input, output, cached: cached == null || input == null ? null : Math.min(input, cached), written, reasoning, cost }
}

export async function generateText(profile, prompt, maxOutput, signal) {
  const model = profile.model
  const effort = profile.effort
  const cache = profile.cacheKey ? { prompt_cache_key: prompt.cacheId } : {}
  const messages = [{ role: 'system', content: prompt.prefix }, { role: 'user', content: prompt.tail }]
  let path, body
  switch (profile.protocol) {
    case 'responses':
      path = '/responses'
      body = { model, instructions: prompt.prefix, input: prompt.tail, max_output_tokens: maxOutput, store: false, ...cache,
        ...(effort && { reasoning: { effort } }), ...(profile.json && { text: { format: { type: 'json_object' } } }) }
      break
    case 'chat':
      path = '/chat/completions'
      body = { model, messages, ...cache, [profile.outputField]: maxOutput,
        ...(effort && (new URL(profile.base).hostname === 'openrouter.ai' ? { reasoning: { effort } } : { reasoning_effort: effort })),
        ...(profile.json && { response_format: { type: 'json_object' } }) }
      break
    case 'anthropic':
      path = '/messages'
      body = { model, max_tokens: maxOutput, system: [{ type: 'text', text: prompt.prefix,
        ...(profile.cacheWrite && { cache_control: { type: 'ephemeral' } }) }], messages: messages.slice(1) }
      break
    case 'gemini':
      path = `/models/${encodeURIComponent(model)}:generateContent`
      body = { systemInstruction: { parts: [{ text: prompt.prefix }] }, contents: [{ role: 'user', parts: [{ text: prompt.tail }] }],
        generationConfig: { maxOutputTokens: maxOutput, responseMimeType: 'application/json' } }
      break
  }
  const data = await request(profile, path, body, signal, 300000)
  const usage = readUsage(data, profile)
  const blocks = data.output?.flatMap(item => item.content ?? []) ?? data.content ?? data.candidates?.[0]?.content?.parts
  const text = data.output_text ?? data.choices?.[0]?.message?.content ??
    blocks?.filter(block => !block.thought && (!block.type || ['text', 'output_text'].includes(block.type))).map(block => block.text ?? '').join('')
  const status = data.choices?.[0]?.finish_reason ?? data.candidates?.[0]?.finishReason ?? data.stop_reason ?? data.status
  if (['length', 'MAX_TOKENS', 'max_tokens', 'incomplete'].includes(status)) return { usage, error: '本次输出达到 token 上限。可提高单次上限或减少思考档位后再生成。' }
  if (typeof text !== 'string' || !text.trim()) return { usage, error: '模型未返回剧情正文。请确认模型支持文本输出。' }
  return { text, usage }
}

export function nativeSpriteAlpha(profile) {
  return profile?.protocol === 'images' && new URL(profile.base).hostname === 'de-sub.umapis.com' &&
    /^(?:umapis-image\/)?gpt-image-2\.6(?:-(?:flare|sunburst))?$/.test(profile.model)
}

export async function generateImage(profile, { prompt, shape, transparent }, signal) {
  const model = profile.model
  let path = '/images/generations'
  let body = { model, prompt, n: 1, quality: profile.quality, ...(transparent && { background: 'transparent', output_format: 'png' }),
    size: profile.size || { cover: '1024x1536', scene: '1536x1024', sheet: '1024x1024' }[shape] }
  if (profile.protocol === 'gemini-image') {
    path = `/models/${encodeURIComponent(model)}:generateContent`
    body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: {
      responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: { cover: '3:4', scene: '4:3', sheet: '1:1' }[shape] },
    } }
  }
  if (profile.protocol === 'router-image') {
    path = '/chat/completions'
    body = { model, messages: [{ role: 'user', content: prompt }], modalities: ['image', 'text'],
      image_config: { aspect_ratio: { cover: '3:4', scene: '4:3', sheet: '1:1' }[shape] } }
  }
  const data = await request(profile, path, body, signal, 300000)
  const usage = readUsage(data, profile)
  const image = data.data?.[0]
  const part = data.candidates?.flatMap(candidate => candidate.content?.parts ?? []).find(item => item.inlineData?.data)
  const encoded = image?.b64_json ?? part?.inlineData?.data
  const url = image?.url ?? data.choices?.[0]?.message?.images?.[0]?.image_url?.url
  try {
    if (encoded) return { bytes: Buffer.from(encoded, 'base64'), usage }
    if (typeof url === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(url)) {
      return { bytes: Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'), usage }
    }
    if (typeof url === 'string') {
      const address = new URL(url)
      if (address.protocol !== 'https:' || address.username || address.password || localHosts.has(address.hostname) || isIP(address.hostname.replace(/^\[|\]$/g, ''))) {
        throw new AppError(502, '供应商返回了不受支持的图像地址。')
      }
      const response = await fetch(address, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]) })
      if (!response.ok) {
        await response.body?.cancel()
        throw new AppError(502, '未能下载供应商返回的图片。')
      }
      return { bytes: await limitedBytes(response, 24 * 1024 * 1024), usage }
    }
  } catch (error) {
    return { usage, error: error instanceof AppError ? error.message : '未能读取供应商返回的图片。' }
  }
  return { usage, error: '模型没有返回图片。请确认模型 ID 和生图协议。' }
}
