import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { AppError } from './providers.mjs'

export const defaultSettings = { textId: '', imageId: '', dailyText: 18, dailyImage: 4, dailyMoney: null, maxOutput: 8192, prewrite: false }

export function settingsFrom(input) {
  const integer = (key, min, max) => {
    if (typeof input[key] !== 'number' && typeof input[key] !== 'string') {
      throw new AppError(400, '请检查每日次数和单次输出上限。每日次数填 0 可暂停付费调用。')
    }
    const value = Number(input[key])
    if (!Number.isInteger(value) || value < min || value > max || String(input[key]).trim() === '') {
      throw new AppError(400, '请检查每日次数和单次输出上限。每日次数填 0 可暂停付费调用。')
    }
    return value
  }
  if (input.dailyMoney != null && typeof input.dailyMoney !== 'number' && typeof input.dailyMoney !== 'string') {
    throw new AppError(400, '请填写有效的每日美元预算。')
  }
  const dailyMoney = input.dailyMoney == null || String(input.dailyMoney).trim() === '' ? null : Number(input.dailyMoney)
  if (dailyMoney !== null && (!Number.isFinite(dailyMoney) || dailyMoney < 0 || dailyMoney > 100000)) {
    throw new AppError(400, '请填写有效的每日美元预算。')
  }
  return { textId: input.textId || '', imageId: input.imageId || '', dailyMoney, prewrite: input.prewrite === true,
    dailyText: integer('dailyText', 0, 5000), dailyImage: integer('dailyImage', 0, 5000), maxOutput: integer('maxOutput', 512, 32768) }
}

const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: process.env.GAL_TIME_ZONE || 'Asia/Shanghai' })
const dayOf = date => dateFormat.format(date)
const json = value => JSON.stringify(value)

export function openStore(directory) {
  mkdirSync(directory, { recursive: true })
  const db = new DatabaseSync(join(directory, 'library.sqlite'))
  db.exec(`PRAGMA busy_timeout = 2500; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stories (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bundles (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS images (id TEXT REFERENCES bundles(id) ON DELETE CASCADE, tile INTEGER, bytes BLOB NOT NULL, PRIMARY KEY (id, tile));
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS usage (id TEXT PRIMARY KEY, day TEXT NOT NULL, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS usage_by_day ON usage(day);`)

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const get = (table, id) => JSON.parse(db.prepare(`SELECT value FROM ${table} WHERE id = ?`).get(id)?.value ?? 'null')
  const all = table => db.prepare(`SELECT value FROM ${table} ORDER BY rowid`).all().map(row => JSON.parse(row.value))
  const put = (table, id, value) => db.prepare(`INSERT INTO ${table} VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value`).run(id, json(value))

  function saveBundle(bundle, images) {
    put('bundles', bundle.id, bundle)
    for (const [tile, bytes] of images.entries()) db.prepare('INSERT OR REPLACE INTO images VALUES (?, ?, ?)').run(bundle.id, tile, bytes)
  }

  const settings = () => ({ ...defaultSettings, ...get('settings', 1) })

  function markInterrupted() {
    db.exec(`UPDATE usage SET value = json_set(value, '$.status', 'uncertain') WHERE json_extract(value, '$.status') = 'pending'`)
  }

  function usage(day = dayOf(new Date())) {
    const entries = db.prepare('SELECT value FROM usage WHERE day = ? ORDER BY rowid DESC').all(day).map(row => JSON.parse(row.value))
    const totals = { text: 0, image: 0, input: 0, output: 0, cached: 0, cacheInput: 0, cacheReports: 0, written: 0, reasoning: 0,
      spent: 0, estimated: 0, reserved: 0, unpriced: 0, reconciled: 0, points: 0, pointReports: 0 }
    for (const call of entries) {
      if (call.status === 'rejected') continue
      totals[call.kind]++
      totals.input += call.usage?.input ?? 0
      totals.output += call.usage?.output ?? 0
      totals.written += call.usage?.written ?? 0
      totals.reasoning += call.usage?.reasoning ?? 0
      if (call.usage?.points != null) { totals.points += call.usage.points; totals.pointReports++ }
      if (call.kind === 'text' && call.usage?.cached != null && call.usage.input != null) {
        totals.cached += call.usage.cached
        totals.cacheInput += call.usage.input
        totals.cacheReports++
      }
      if (call.cost != null) {
        if (call.priceSource === 'provider') totals.spent += call.cost
        else totals.estimated += call.cost
      } else if (call.estimate != null) totals.reserved += call.estimate
      else totals.unpriced++
      if (call.status === 'uncertain') totals.reconciled++
    }
    return { day, zone: dateFormat.resolvedOptions().timeZone, totals, entries }
  }

  function reserve(profile, label, estimate, limits) {
    return transaction(() => {
      const stamp = new Date()
      const { day, totals } = usage(dayOf(stamp))
      const kind = profile.kind
      if (totals[kind] >= (kind === 'text' ? limits.dailyText : limits.dailyImage)) {
        throw new AppError(429, `已达到今日${kind === 'text' ? '文本' : '生图'}次数上限。可在用量页调整。`)
      }
      if (limits.dailyMoney != null) {
        if (estimate == null) throw new AppError(409, '当前 API 的计费字段未填写完整。请先填写价格，再使用美元预算。')
        if (totals.unpriced) throw new AppError(409, '今日还有无法估价的调用。请在用量页填入供应商账单金额后继续。')
        if (totals.spent + totals.estimated + totals.reserved + estimate > limits.dailyMoney + 0.00000001) {
          throw new AppError(429, '本次预留费用超过今日美元预算。')
        }
      }
      const call = { id: randomUUID(), stamp: stamp.toISOString(), kind, profile: profile.name, model: profile.model, label,
        status: 'pending', estimate, cost: null, usage: null }
      db.prepare('INSERT INTO usage VALUES (?, ?, ?)').run(call.id, day, json(call))
      return call
    })
  }

  function finish(call, status, actual, cost, priceSource) {
    db.prepare('UPDATE usage SET value = ? WHERE id = ?').run(json({ ...call, status, usage: actual, cost, priceSource }), call.id)
  }

  function reconcile(id, value) {
    const call = get('usage', id)
    if (!call || ['pending', 'rejected'].includes(call.status)) throw new AppError(404, '找不到可核对的用量记录。')
    if ((typeof value !== 'number' && typeof value !== 'string') || value === '' || value == null ||
        !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 100000) {
      throw new AppError(400, '请输入此笔调用的 USD 账单金额。')
    }
    finish(call, call.status === 'uncertain' ? 'closed' : call.status, call.usage, Number(value), 'provider')
  }

  return {
    transaction, settings, initialized: () => get('settings', 1) !== null, saveSettings: value => put('settings', 1, value), markInterrupted,
    profiles: () => all('profiles'), profile: id => get('profiles', id), saveProfile: value => put('profiles', value.id, value),
    deleteProfile: id => db.prepare('DELETE FROM profiles WHERE id = ?').run(id),
    stories: () => all('stories'), story: id => get('stories', id), saveStory: value => put('stories', value.id, value),
    deleteStory: id => db.prepare('DELETE FROM stories WHERE id = ?').run(id),
    bundle: id => get('bundles', id), deleteBundle: id => db.prepare('DELETE FROM bundles WHERE id = ?').run(id),
    image: (id, tile) => db.prepare('SELECT bytes FROM images WHERE id = ? AND tile = ?').get(id, tile)?.bytes,
    images: id => db.prepare('SELECT bytes FROM images WHERE id = ? ORDER BY tile').all(id).map(row => row.bytes),
    saveBundle, usage, reserve, finish, reconcile, close: () => db.close(),
  }
}

export function estimateCost(profile, prompt, cap) {
  const price = profile.prices
  if (profile.kind === 'image') return price.image
  if (price.input === null || price.output === null) return null
  const inputBound = Buffer.byteLength(prompt.prefix + prompt.tail, 'utf8') + 256
  return (inputBound * Math.max(price.input, price.cacheRead ?? 0, price.cacheWrite ?? 0) + cap * price.output) / 1e6
}

export function calculateCost(profile, usage, imageReturned = false) {
  if (usage?.cost != null) return { cost: usage.cost, source: 'provider' }
  const price = profile.prices
  if (profile.kind === 'image') return { cost: imageReturned ? price.image : null, source: 'configured' }
  if (usage?.input == null || usage?.output == null || price.input === null || price.output === null) return { cost: null, source: 'configured' }
  if (usage.cached == null || usage.written == null) {
    const inputPrice = Math.max(price.input, price.cacheRead ?? price.input, price.cacheWrite ?? price.input)
    return { cost: (usage.input * inputPrice + usage.output * price.output) / 1e6, source: 'configured' }
  }
  const cached = Math.min(usage.cached ?? 0, usage.input)
  const written = Math.min(usage.written, usage.input - cached)
  const cost = ((usage.input - cached - written) * price.input + cached * (price.cacheRead ?? price.input) +
    written * (price.cacheWrite ?? price.input) + usage.output * price.output) / 1e6
  return { cost, source: 'configured' }
}
