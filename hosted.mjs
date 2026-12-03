import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { AppError } from './lib/providers.mjs'
import { gameError, gameHeaders, gameLibrary, staticFile } from './server.mjs'

export function createHostedGame(options) {
  if (!options?.directory || typeof options.generateText !== 'function' || typeof options.generateImage !== 'function') throw new TypeError('需要 RAI 存档目录和生成接口。')
  const basePath = options.basePath || '/galgame/'
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*galgame\/$/.test(basePath)) throw new TypeError('无效的游戏挂载路径。')
  const libraries = new Map()
  const closeIdle = before => {
    for (const [id, entry] of libraries) if (!entry.requests && !entry.game.busy() && entry.touched < before) {
      entry.game.close(); libraries.delete(id)
    }
  }
  const cleanup = setInterval(() => closeIdle(Date.now() - 300_000), 60_000).unref()

  async function handle(request, response, context) {
    gameHeaders(response)
    let entry
    try {
      if (typeof context?.accountId !== 'string' || !context.accountId.trim()) throw new AppError(401, '请先使用 RPass 登录。')
      const url = new URL(request.url, 'http://game.invalid')
      if (url.origin !== 'http://game.invalid' || request.headers['sec-fetch-site'] === 'cross-site') throw new AppError(403, '游戏只接受本站请求。')
      if (url.pathname.startsWith(basePath)) url.pathname = url.pathname.slice(basePath.length - 1)
      if (!url.pathname.startsWith('/api/')) {
        if (!['GET', 'HEAD'].includes(request.method)) throw new AppError(405, '不支持此操作。')
        return await staticFile(request, response, url.pathname)
      }
      if (!['GET', 'HEAD'].includes(request.method) && (request.headers.origin && new URL(request.headers.origin).host !== request.headers.host)) throw new AppError(403, '跨站操作未获授权。')
      const id = createHash('sha256').update(context.accountId).digest('hex')
      entry = libraries.get(id)
      if (!entry) {
        if (libraries.size >= 64) closeIdle(Infinity)
        if (libraries.size >= 64) throw new AppError(503, '游戏正在服务其他玩家，请稍后再试。')
        entry = { game: gameLibrary(join(options.directory, id), options), requests: 0 }
        libraries.set(id, entry)
      }
      entry.requests++
      return await entry.game.handle(request, response, url, context)
    } catch (error) { gameError(response, error) }
    finally { if (entry) { entry.requests--; entry.touched = Date.now() } }
  }
  return { handle, close() {
    if ([...libraries.values()].some(entry => entry.requests || entry.game.busy())) throw new Error('请等待游戏请求完成后关闭。')
    clearInterval(cleanup); closeIdle(Infinity)
  } }
}
