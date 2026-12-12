/**
 * 周期记账规则：归一化与「下一次执行日期」计算（纯逻辑，不触碰 state）
 *
 * 从 store/ledger.js 拆出，便于独立测试与复用；ledger.js 通过 import + re-export
 * 保持对外 API 完全兼容。依赖日期工具、分类字典与法定节假日判断。
 */
import { getCategory } from '../data/categories.js'
import { isWorkday } from '../data/holidays.js'
import { pad, fmtDate, today } from '../utils/date.js'

/** 频率选项（供 UI 展示 / 归一化校验） */
export const RECURRING_FREQS = [
  { id: 'daily', name: '每天' },
  { id: 'workday', name: '每个工作日' },
  { id: 'weekly', name: '每周' },
  { id: 'monthly', name: '每月' },
  { id: 'yearly', name: '每年' }
]

function validDate(v) {
  const s = String(v == null ? '' : v).trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''
}

function dateAddDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  dt.setDate(dt.getDate() + days)
  return fmtDate(dt)
}

function daysInMonth(y, m) {
  return new Date(y, m, 0).getDate()
}

/** 归一化周期规则；非法（金额≤0）返回 null */
export function normalizeRule(row) {
  if (!row) return null
  const amount = Math.round((Number(row.amount) || 0) * 100) / 100
  if (amount <= 0) return null
  const type = row.type === 'income' ? 'income' : (row.type === 'transfer' ? 'transfer' : 'expense')
  const freq = RECURRING_FREQS.some(f => f.id === row.freq) ? row.freq : 'monthly'
  const startDate = validDate(row.startDate) || today()
  const r = {
    id: String(row.id || `rc_${Date.now()}`),
    name: String(row.name || '').trim().slice(0, 16),
    type, amount, freq,
    interval: Math.min(99, Math.max(1, Number(row.interval) || 1)),
    startDate,
    lastRun: validDate(row.lastRun),
    enabled: row.enabled !== false && row.enabled !== 'false' && row.enabled !== 0,
    note: String(row.note || '').trim().slice(0, 30),
    createdAt: Number(row.createdAt) || Date.now()
  }
  if (type === 'transfer') {
    r.fromAccountId = String(row.fromAccountId || '').trim()
    r.toAccountId = String(row.toAccountId || '').trim()
  } else {
    r.categoryId = String(row.categoryId || getCategory(type, 'food').id)
    r.accountId = String(row.accountId || '').trim()
  }
  if (!r.name) r.name = type === 'transfer' ? '转账' : getCategory(type, r.categoryId).name
  return r
}

/**
 * 从 startDate（含）起第 n 个「工作日周期」的日期。
 * 每 interval 个工作日算一次；第 0 次为 startDate 起第一个工作日（startDate 本身是工作日即当天）。
 * 逐日推进（跳过周末/法定节假日、认调休上班日），带硬上限防失控。
 */
function nthWorkday(startDate, n, interval) {
  const need = n * interval
  let d = startDate
  let wd = 0
  const maxDays = Math.min(100000, Math.max(366, (need + 1) * 8) + 400)
  for (let i = 0; i < maxDays; i++) {
    if (isWorkday(d)) {
      if (wd === need) return d
      wd++
    }
    d = dateAddDays(d, 1)
  }
  return ''
}

/** 第 n 次（n 从 0 起）应执行的日期 */
function occurrenceAt(rule, n) {
  const [sy, sm, sd] = rule.startDate.split('-').map(Number)
  const step = rule.interval
  if (rule.freq === 'daily') return dateAddDays(rule.startDate, n * step)
  if (rule.freq === 'workday') return nthWorkday(rule.startDate, n, step)
  if (rule.freq === 'weekly') return dateAddDays(rule.startDate, n * step * 7)
  if (rule.freq === 'monthly') {
    const total = (sm - 1) + n * step
    const y = sy + Math.floor(total / 12)
    const m = (total % 12) + 1
    return `${y}-${pad(m)}-${pad(Math.min(sd, daysInMonth(y, m)))}`
  }
  // yearly
  const y = sy + n * step
  return `${y}-${pad(sm)}-${pad(Math.min(sd, daysInMonth(y, sm)))}`
}

/** 列出从 startDate 到 endDate（含）的所有执行日期（上限 5000 条，防失控） */
export function occurrencesUpTo(rule, endDate) {
  if (!rule.startDate || rule.startDate > endDate) return []
  const out = []
  // 工作日频率逐日推进一次即可收集全部，避免对每个 n 都从头数（O(n²)）
  if (rule.freq === 'workday') {
    let d = rule.startDate
    let wd = 0
    let guard = 0
    while (d <= endDate && guard++ < 5000 && out.length < 5000) {
      if (isWorkday(d)) {
        if (wd % rule.interval === 0) out.push(d)
        wd++
      }
      d = dateAddDays(d, 1)
    }
    return out
  }
  for (let n = 0; n < 5000; n++) {
    const ds = occurrenceAt(rule, n)
    if (ds > endDate) break
    out.push(ds)
  }
  return out
}

/** 某规则的下一次执行日期（lastRun 之后的第一条）；停用返回空串 */
export function nextRunDate(rule) {
  if (!rule || !rule.enabled) return ''
  const ref = rule.lastRun || dateAddDays(rule.startDate, -1)
  for (let n = 0; n < 100000; n++) {
    const ds = occurrenceAt(rule, n)
    if (ds > ref) return ds
  }
  return ''
}
