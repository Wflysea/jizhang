/**
 * 日期 / 数值格式化纯工具
 *
 * 集中原本散落在 store/ledger.js 顶部的无状态函数，便于复用与测试。
 * store/ledger.js 通过 import + re-export 保持对外 API 完全兼容。
 */

/** 金额格式化：1234.5 → 1,234.50 */
export function money(n) {
  return (Math.round(n * 100) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function pad(n) { return String(n).padStart(2, '0') }

export function fmtDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function fmtMonth(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

export function today() { return fmtDate(new Date()) }
export function nowMonth() { return fmtMonth(new Date()) }

/** 当前时刻，格式 HH:MM:SS（精确到秒，用于记账时间） */
export function nowTime() {
  const d = new Date()
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * 取一笔记录的展示时间（HH:MM:SS）。
 * 优先用记录的 time 字段；旧数据无该字段时，由 createdAt 回推到秒，保证排序与展示一致。
 */
export function timeOf(r) {
  if (r && r.time) return r.time
  const t = r && r.createdAt ? new Date(r.createdAt) : new Date()
  return `${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`
}

/** 记录的可比较时间戳（含日期 + 时分秒），用于同日内的精确排序 */
export function tsOf(r) {
  if (r.time) {
    const t = Date.parse(`${r.date}T${r.time}`)
    if (!isNaN(t)) return t
  }
  return r.createdAt || 0
}

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number)
  return fmtMonth(new Date(y, m - 1 + delta, 1))
}

/** 人类可读的字节数：B / KB / MB */
export function formatBytes(bytes) {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}
