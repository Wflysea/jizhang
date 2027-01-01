<script setup>
import { ref, computed, onMounted } from 'vue'
import { Capacitor } from '@capacitor/core'
import {
  state, clearAll, transferText, accountBalances, accountName, timeOf,
  storageUsage, formatBytes, isNonCountable, activeBookName,
  carryOver, undoCarryOver, carryOverInfo, visibleRecordCount, money
} from '../store/ledger.js'
import { getCategory } from '../data/categories.js'
import {
  exportBackup, exportMonth, parseImportFile, applyImport, pickFile
} from '../utils/dataIO.js'
import { exportToast } from '../utils/fileExport.js'
import { checkUpdate, runUpdate, installDownloaded, UPDATE_APK_URL } from '../utils/updater.js'
import pkg from '../../package.json'

/* ---------- 导出 ---------- */
const busy = ref('')

/** 明细流水行（转账写成「转出 → 转入」；余额调整 / 期初余额保留真实类型并打标记，保证回导后仍不计入收支） */
function detailRow(r) {
  if (r.carryover) {
    return {
      '日期': r.date,
      '时间': timeOf(r),
      '类型': r.type === 'income' ? '收入' : '支出',   // 保留真实类型，避免回导时丢失
      '分类': '期初余额',
      '金额': r.amount,
      '账户': accountName(r.accountId),
      '备注': r.note || '',
      '结转': '是'                                       // 回导标记：期初余额
    }
  }
  return {
    '日期': r.date,
    '时间': timeOf(r),
    '类型': r.type === 'transfer' ? '转账' : (r.type === 'income' ? '收入' : '支出'),
    '分类': r.type === 'transfer' ? '转账' : (r.adjust ? '余额调整' : getCategory(r.type, r.categoryId).name),
    '金额': r.amount,
    '账户': transferText(r),
    '备注': r.note || '',
    '调整': r.adjust ? '是' : ''                          // 回导标记：余额调整
  }
}

/** 分类汇总（转账、余额调整、期初余额不计入收支）；可按传入的流水子集统计 */
function byCategory(records = state.records) {
  const map = new Map()
  for (const r of records) {
    if (isNonCountable(r)) continue
    if (r.type === 'transfer') continue
    const type = r.type === 'income' ? '收入' : '支出'
    const name = getCategory(r.type, r.categoryId).name
    const key = `${type}-${name}`
    if (!map.has(key)) map.set(key, { '类型': type, '分类': name, '金额': 0, '笔数': 0 })
    const it = map.get(key)
    it['金额'] = Math.round((it['金额'] + r.amount) * 100) / 100
    it['笔数'] += 1
  }
  return [...map.values()].sort((a, b) => b['金额'] - a['金额'])
}

/** 月度汇总（不含余额调整、期初余额、转账）；可按传入的流水子集统计 */
function byMonth(records = state.records) {
  const map = new Map()
  for (const r of records) {
    if (isNonCountable(r)) continue
    if (r.type === 'transfer') continue
    const m = r.date.slice(0, 7)
    if (!map.has(m)) map.set(m, { '月份': m, '收入': 0, '支出': 0, '结余': 0 })
    const it = map.get(m)
    if (r.type === 'income') it['收入'] += r.amount
    else it['支出'] += r.amount
  }
  return [...map.values()]
    .map(m => { m['结余'] = Math.round((m['收入'] - m['支出']) * 100) / 100; return m })
    .sort((a, b) => (a['月份'] < b['月份'] ? 1 : -1))
}

async function doExport(kind) {
  if (!state.records.length && !state.accounts.length && !state.templates.length && !state.budgets.length && !state.recurring.length) {
    alert('还没有任何数据可导出')
    return
  }
  busy.value = 'xlsx'
  try {
    const r = await exportBackup(accountBalances.value, { detailRow, byCategory, byMonth })
    const res = await r.file
    let msg = exportToast(res, r.name)
    if (r.zipped) msg += `（含 ${r.images} 张凭证图片）`
    else if (r.images) msg += `（含 ${r.images} 张凭证图片）`
    alert(msg)
  } catch (e) {
    alert('导出失败：' + (e.message || e))
  } finally {
    busy.value = ''
  }
}

/* ---------- 按月导出 ---------- */
const monthSheet = ref(false)
/** 有流水的月份列表（倒序）：笔数与该月收支（不含转账/调整/期初） */
const monthOptions = computed(() => {
  const map = new Map()
  for (const r of state.records) {
    const m = String(r.date || '').slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(m)) continue
    if (!map.has(m)) map.set(m, { month: m, count: 0, income: 0, expense: 0 })
    const it = map.get(m)
    it.count++
    if (isNonCountable(r) || r.type === 'transfer') continue
    if (r.type === 'income') it.income += r.amount
    else it.expense += r.amount
  }
  return [...map.values()]
    .map(x => ({
      ...x,
      label: `${x.month.slice(0, 4)}年${Number(x.month.slice(5, 7))}月`,
      income: Math.round(x.income * 100) / 100,
      expense: Math.round(x.expense * 100) / 100
    }))
    .sort((a, b) => (a.month < b.month ? 1 : -1))
})

function openMonthExport() {
  if (!state.records.length) { alert('还没有任何记账流水可导出'); return }
  monthSheet.value = true
}

async function doMonthExport(m) {
  if (busy.value) return
  monthSheet.value = false
  busy.value = 'month'
  try {
    const r = await exportMonth(m, { detailRow, byCategory, byMonth })
    const res = await r.file
    let msg = exportToast(res, r.name)
    msg += `\n${r.month.slice(0, 4)}年${Number(r.month.slice(5, 7))}月：${r.records} 笔流水，收入 ¥${money(r.income)}，支出 ¥${money(r.expense)}`
    if (r.zipped) msg += `（含 ${r.images} 张凭证图片）`
    alert(msg)
  } catch (e) {
    alert('导出失败：' + (e.message || e))
  } finally {
    busy.value = ''
  }
}

/* ---------- 导入 ---------- */
const importing = ref(false)
const impInfo = ref(null)   // { kind, source, accounts, records, name }
const impErr = ref('')

async function doImport() {
  const file = await pickFile()
  if (!file) return
  impErr.value = ''
  try {
    const data = await parseImportFile(file)
    impInfo.value = { ...data, name: file.name }
    importing.value = true
  } catch (e) {
    impErr.value = e.message || '文件格式无法识别'
    alert('导入失败：' + impErr.value)
  }
}

function confirmImport(mode) {
  const d = impInfo.value
  if (!d) return
  const r = applyImport(d, mode)
  importing.value = false
  impInfo.value = null
  const tplText = mode === 'replace'
    ? `、${r.addedTemplates} 个模板`
    : `、${r.addedTemplates} 个模板${r.skippedTemplates ? `（跳过 ${r.skippedTemplates} 个重复）` : ''}`
  const bgText = (r.addedBudgets ? `、${r.addedBudgets} 项预算` : '')
  const rcText = (r.addedRecurring ? `、${r.addedRecurring} 条周期规则` : '')
  const imgText = (d.imageCount ? `、${d.imageCount} 张凭证图片` : '')
  alert(mode === 'replace'
    ? `已覆盖导入：${r.addedAccounts} 个账号、${r.addedRecords} 笔流水${tplText}${bgText}${rcText}${imgText}`
    : `已合并导入：新增 ${r.addedAccounts} 个账号${r.skippedAccounts ? `（跳过 ${r.skippedAccounts} 个重复）` : ''}、${r.addedRecords} 笔流水${r.skippedRecords ? `（跳过 ${r.skippedRecords} 笔重复）` : ''}${tplText}${bgText}${rcText}${imgText}` +
      (r.createdAccounts ? `；流水引用了未知账户，已自动新建 ${r.createdAccounts} 个` : ''))
}

const impSummary = computed(() => {
  const d = impInfo.value
  if (!d) return ''
  const parts = []
  if (d.accounts.length) parts.push(`${d.accounts.length} 个账号`)
  if (d.records.length) parts.push(`${d.records.length} 笔流水`)
  if (d.templates && d.templates.length) parts.push(`${d.templates.length} 个模板`)
  if (d.budgets && d.budgets.length) parts.push(`${d.budgets.length} 项预算`)
  if (d.recurring && d.recurring.length) parts.push(`${d.recurring.length} 条周期规则`)
  if (d.imageCount) parts.push(`${d.imageCount} 张图片`)
  return parts.join('、')
})

function reset() {
  if (confirm('确定清空全部账目？此操作不可恢复。')) clearAll()
}

/* ---------- 存储空间 ---------- */
const showStorage = ref(false)

/* ---------- 年度结转 ---------- */
const showCarry = ref(false)
const thisYear = new Date().getFullYear()
const carryYear = ref(thisYear)
const carryInfo = computed(() => carryOverInfo())
const carryBusy = ref(false)

/** 是否还能继续结转：未结转，或已结转至更早年份（可继续结转到本年度及以后） */
const canCarryMore = computed(() => !carryInfo.value || carryInfo.value.year < thisYear)
/** 允许选择的最小目标年份：本年度，且不能早于已封账年份 */
const minCarryYear = computed(() => Math.max(thisYear, carryInfo.value ? carryInfo.value.year + 1 : thisYear))
const carryAccounts = computed(() =>
  accountBalances.value.map(a => ({ name: a.name, balance: a.balance }))
)

function openCarry() {
  // 默认结转目标为本年度（把上年余额结转为本年度期初）；已结转过则默认下一年，避免重复结转
  carryYear.value = minCarryYear.value
  showCarry.value = true
}
function stepYear(delta) {
  const y = carryYear.value + delta
  if (y < minCarryYear.value) return
  if (y > thisYear + 10) return
  carryYear.value = y
}
function doCarry() {
  carryBusy.value = true
  try {
    const res = carryOver(carryYear.value)
    if (!res.ok) { alert(res.msg); return }
    alert(`已结转至 ${res.year} 年：为 ${res.count} 个有余额的账户生成期初余额，往年流水已封存（仍保留可导出）。`)
    showCarry.value = false
  } finally {
    carryBusy.value = false
  }
}
function doUndo() {
  if (!confirm('确定撤销结转？往年流水将恢复为未封存状态。')) return
  undoCarryOver()
  alert('已撤销结转')
}

/* ---------- 检查更新 / 应用内自更新 ---------- */
const showUpdate = ref(false)
const checking = ref(false)
const updating = ref(false)
const updateInfo = ref(null)
const updateMsg = ref('')
const updateProgress = ref(0)
const needInstall = ref(false)

async function checkForUpdate(showResult = true) {
  if (checking.value) return
  checking.value = true
  updateMsg.value = ''
  needInstall.value = false
  try {
    const info = await checkUpdate(pkg.version)
    updateInfo.value = info
    if (info.checked && info.hasUpdate) {
      showUpdate.value = true
    } else if (showResult) {
      updateMsg.value = info.checked
        ? `当前已是最新版本 v${pkg.version}`
        : `暂时无法连接更新服务器，请稍后再试${info.error ? `（${info.error}）` : ''}`
      showUpdate.value = true
    }
  } finally {
    checking.value = false
  }
}

async function doUpdate() {
  if (updating.value) return
  updating.value = true
  updateMsg.value = ''
  updateProgress.value = 0
  needInstall.value = false
  try {
    const res = await runUpdate(updateInfo.value?.apkUrl || UPDATE_APK_URL, st => {
      updateProgress.value = st.progress || 0
    })
    if (res.installed) {
      showUpdate.value = false
    } else {
      updateMsg.value = res.msg || ''
      needInstall.value = !!res.needPermission
    }
  } catch (e) {
    updateMsg.value = e.message || '更新失败，请检查网络后重试'
  } finally {
    updating.value = false
  }
}

async function doInstall() {
  try {
    await installDownloaded()
    showUpdate.value = false
  } catch (e) {
    updateMsg.value = e.message || '安装失败，请开启「允许安装未知应用」权限'
  }
}

// 原生环境进入「我的」页时静默检查一次，有新版本直接弹窗提示
onMounted(() => {
  if (Capacitor.isNativePlatform()) checkForUpdate(false)
})
</script>

<template>
  <div class="page">
    <div class="hero">
      <div class="avatar">记</div>
      <div class="who" @click="state.bookOpen = true">
        <div class="name">{{ activeBookName() }} <span class="hero-edit">✎</span></div>
        <div class="cnt">
          共 {{ visibleRecordCount }} 笔记录 · {{ state.accounts.length }} 个账号 · {{ state.templates.length }} 个模板
        </div>
      </div>
    </div>

    <div class="section-title">账本</div>
    <div class="card list">
      <button class="li" @click="state.bookOpen = true">
        <span class="li-ico">📒</span>
        <span class="li-txt">
          当前账本：{{ activeBookName() }}
          <em class="li-sub">{{ state.books.length }} 个账本，点击切换 / 改名 / 新建</em>
        </span>
        <span class="arrow">›</span>
      </button>
    </div>

    <div class="section-title">数据导入导出</div>
    <div class="card list">
      <button class="li" :disabled="busy === 'xlsx'" @click="doExport()">
        <span class="li-ico">📊</span>
        <span class="li-txt">
          导出备份
          <em class="li-sub">Excel（明细+账户+模板+汇总）+ 凭证图片（ZIP）</em>
        </span>
        <span class="val" v-if="busy === 'xlsx'">导出中…</span>
        <span class="arrow">›</span>
      </button>
      <button class="li" :disabled="busy === 'month'" @click="openMonthExport">
        <span class="li-ico">🗓️</span>
        <span class="li-txt">
          按月导出
          <em class="li-sub">选择月份，仅导出该月流水与分类/月度汇总</em>
        </span>
        <span class="val" v-if="busy === 'month'">导出中…</span>
        <span class="arrow">›</span>
      </button>
      <button class="li" @click="doImport">
        <span class="li-ico">📥</span>
        <span class="li-txt">
          导入备份
          <em class="li-sub">支持 .zip / .xlsx，自动识别账户表与流水表</em>
        </span>
        <span class="arrow">›</span>
      </button>
    </div>

    <p class="tip">
      导出走系统分享面板（可保存到本地、发微信、传网盘）<br />
      记账模板与「凭证图片」随备份一起导出（含图片时为 .zip 压缩包）<br />
      「按月导出」只导出所选月份的流水与汇总，便于单独发送某月账单<br />
      导入支持「合并」（保留现有数据，跳过重复）与「覆盖」（替换为文件内容）<br />
      导出的文件可直接改完再导回，无需另存备份文件
    </p>

    <div class="section-title">账本管理</div>
    <div class="card list">
      <button class="li" @click="openCarry">
        <span class="li-ico">📌</span>
        <span class="li-txt">
          年度结转
          <em class="li-sub">{{ carryInfo ? `已结转至 ${carryInfo.year} 年（点击查看/撤销）` : '把上年余额结转为本年度期初' }}</em>
        </span>
        <span class="arrow">›</span>
      </button>
      <button class="li" @click="reset">
        <span class="li-ico">🗑️</span>
        <span class="li-txt danger">清空全部数据</span>
        <span class="arrow">›</span>
      </button>
    </div>

    <div class="section-title">设置</div>
    <div class="card list">
      <div class="li" @click="showStorage = true">
        <span class="li-ico">💾</span>
        <span class="li-txt">存储空间</span>
        <span class="val">{{ formatBytes(storageUsage.total) }}</span>
        <span class="arrow">›</span>
      </div>
      <button class="li" @click="state.budgetOpen = true">
        <span class="li-ico">💰</span>
        <span class="li-txt">
          预算管理
          <em class="li-sub">{{ state.budgets.length ? `已设置 ${state.budgets.length} 项预算` : '设置月度预算，掌控开支' }}</em>
        </span>
        <span class="arrow">›</span>
      </button>
      <button class="li" @click="state.recurringOpen = true">
        <span class="li-ico">⏰</span>
        <span class="li-txt">
          周期记账
          <em class="li-sub">{{ state.recurring.length ? `${state.recurring.length} 条规则，打开 App 自动记账` : '房租/工资等固定账目自动生成' }}</em>
        </span>
        <span class="arrow">›</span>
      </button>
      <div class="li"><span class="li-ico">🏷️</span><span class="li-txt">分类管理</span><span class="arrow">›</span></div>
      <button class="li" @click="checkForUpdate()">
        <span class="li-ico">⬆️</span>
        <span class="li-txt">
          检查更新
          <em class="li-sub">{{ updateInfo && updateInfo.hasUpdate ? `发现新版本 v${updateInfo.version}，点击升级` : `当前 v${pkg.version} · 从下载站获取最新版` }}</em>
        </span>
        <span class="val" v-if="checking">检查中…</span>
        <span class="arrow">›</span>
      </button>
    </div>

    <p class="ver">小王记账 v{{ pkg.version }} · Vue3 + Capacitor</p>

    <!-- 导入确认弹层 -->
    <div v-if="importing && impInfo" class="mask" @click.self="importing = false">
      <div class="sheet">
        <div class="sh-head">
          <span class="sh-title">导入数据</span>
          <button class="sh-x" @click="importing = false">✕</button>
        </div>

        <div class="sh-body">
          <p class="imp-sum">
            从 <b>{{ impInfo.source }}</b> 文件「{{ impInfo.name }}」解析到
          </p>
          <div class="imp-nums">
            <span v-if="impInfo.accounts.length" class="num">账号 <b>{{ impInfo.accounts.length }}</b></span>
            <span v-if="impInfo.records.length" class="num">流水 <b>{{ impInfo.records.length }}</b></span>
            <span v-if="impInfo.templates && impInfo.templates.length" class="num">模板 <b>{{ impInfo.templates.length }}</b></span>
          </div>

          <div v-if="impInfo.accounts.length" class="imp-preview">
            <span v-for="(a, i) in impInfo.accounts.slice(0, 8)" :key="i" class="chip">
              {{ a.name }}<i v-if="a.excluded">·不计入</i>
            </span>
            <span v-if="impInfo.accounts.length > 8" class="chip more">…等 {{ impInfo.accounts.length }} 个</span>
          </div>

          <p class="hint">
            合并：保留现有数据，仅追加不重复的账号与流水<br />
            覆盖：清空现有账号与流水，替换为文件内容
          </p>
        </div>

        <div class="sh-foot">
          <button class="sbtn" @click="importing = false">取消</button>
          <button class="sbtn ok" @click="confirmImport('merge')">合并导入</button>
          <button class="sbtn warn" @click="confirmImport('replace')">覆盖导入</button>
        </div>
      </div>
    </div>

    <!-- 存储空间明细弹层 -->
    <div v-if="showStorage" class="mask" @click.self="showStorage = false">
      <div class="sheet">
        <div class="sh-head">
          <span class="sh-title">存储空间</span>
          <button class="sh-x" @click="showStorage = false">✕</button>
        </div>

        <div class="sh-body">
          <div v-for="it in storageUsage.items" :key="it.key" class="sto-row">
            <span class="sto-name">{{ it.name }}</span>
            <span class="sto-val">{{ formatBytes(it.bytes) }}</span>
          </div>
          <p class="hint">
            共 {{ state.records.length }} 笔账目 · {{ state.accounts.length }} 个账户 · {{ state.templates.length }} 个模板<br />
            其中凭证图片 {{ storageUsage.imageCount }} 张，约 {{ formatBytes(storageUsage.imageBytes) }}<br />
            数据保存在本机（localStorage），清空账目或更换设备前请先导出备份
          </p>
        </div>

        <div class="sh-foot">
          <button class="sbtn" @click="showStorage = false">知道了</button>
        </div>
      </div>
    </div>

    <!-- 年度结转弹层 -->
    <div v-if="showCarry" class="mask" @click.self="showCarry = false">
      <div class="sheet">
        <div class="sh-head">
          <span class="sh-title">年度结转</span>
          <button class="sh-x" @click="showCarry = false">✕</button>
        </div>

        <div class="sh-body">
          <!-- 已结转：展示封账信息 -->
          <template v-if="carryInfo">
            <p class="imp-sum">
              已结转至 <b>{{ carryInfo.year }} 年</b>（{{ carryInfo.cut }} 为期初日）<br />
              已封存往年流水 <b>{{ carryInfo.closedCount }}</b> 笔，各账户期初余额如下
            </p>
            <div class="carry-opens">
              <div v-for="o in carryInfo.openings" :key="o.id" class="sto-row">
                <span class="sto-name">{{ accountName(o.accountId) }}</span>
                <span class="sto-val">{{ o.type === 'income' ? '+' : '-' }}{{ o.amount.toFixed(2) }}</span>
              </div>
            </div>
            <p class="hint">
              结转后：往年流水不再计入本年收支与余额，但明细仍保留、可随时导出备份。<br />
              新一年的报表从零累计，账户余额保持连续（= 期初余额 + 新一年收支）。
            </p>
          </template>

          <!-- 可结转（未结转，或已结转至更早年份可继续结转到本年度） -->
          <template v-if="canCarryMore">
            <div v-if="carryInfo" class="carry-sep">继续结转</div>
            <p class="imp-sum">把截至 {{ carryYear - 1 }} 年末的账户余额，结转为 <b>{{ carryYear }} 年</b> 1 月 1 日的「期初余额」。</p>
            <div class="year-stepper">
              <button @click="stepYear(-1)">‹</button>
              <span class="year">{{ carryYear }} 年</span>
              <button @click="stepYear(1)">›</button>
            </div>
            <p class="imp-sum" style="padding-top:4px">各账户当前余额（将作为期初余额写入）：</p>
            <div class="carry-opens">
              <div v-for="a in carryAccounts" :key="a.name" class="sto-row">
                <span class="sto-name">{{ a.name }}</span>
                <span class="sto-val" :class="a.balance < 0 ? 'neg' : ''">{{ a.balance.toFixed(2) }}</span>
              </div>
              <div v-if="!carryAccounts.length" class="hint">暂无账户</div>
            </div>
            <p class="hint">
              结转会为余额非零的账户各写一笔「期初余额」，并把该日之前的往年流水封存。<br />
              若余额为零的账户不会生成期初记录。
            </p>
          </template>
        </div>

        <div class="sh-foot">
          <button v-if="carryInfo" class="sbtn warn" @click="doUndo">撤销结转</button>
          <button v-if="!canCarryMore || !carryInfo" class="sbtn" @click="showCarry = false">
            {{ carryInfo ? '关闭' : '取消' }}
          </button>
          <button v-if="canCarryMore" class="sbtn ok" :disabled="carryBusy" @click="doCarry">结转至 {{ carryYear }} 年</button>
        </div>
      </div>
    </div>

    <!-- 按月导出：选择月份 -->
    <div v-if="monthSheet" class="mask" @click.self="monthSheet = false">
      <div class="sheet">
        <div class="sh-head">
          <span class="sh-title">按月导出</span>
          <button class="sh-x" @click="monthSheet = false">✕</button>
        </div>
        <div class="sh-body">
          <div class="mon-list">
            <button v-for="m in monthOptions" :key="m.month" class="mon-row" @click="doMonthExport(m.month)">
              <span class="mon-mid">
                <span class="mon-name">{{ m.label }}</span>
                <em class="mon-sub">{{ m.count }} 笔 · 收入 ¥{{ money(m.income) }} · 支出 ¥{{ money(m.expense) }}</em>
              </span>
              <span class="mon-go">导出 ›</span>
            </button>
          </div>
          <p class="hint">仅导出所选月份的明细流水、分类汇总与月度汇总；含凭证图片时打包为 ZIP。</p>
        </div>
        <div class="sh-foot">
          <button class="sbtn" @click="monthSheet = false">关闭</button>
        </div>
      </div>
    </div>

    <!-- 检查更新 / 应用内自更新弹层 -->
    <div v-if="showUpdate" class="mask" @click.self="showUpdate = false">
      <div class="sheet">
        <div class="sh-head">
          <span class="sh-title">软件更新</span>
          <button class="sh-x" @click="showUpdate = false">✕</button>
        </div>
        <div class="sh-body">
          <template v-if="updating">
            <p class="imp-sum">正在下载最新版本 v{{ updateInfo && updateInfo.version }}…</p>
            <div class="up-bar"><div class="up-fill" :style="{ width: updateProgress + '%' }"></div></div>
            <p class="up-pct">{{ updateProgress }}%</p>
          </template>
          <template v-else-if="updateInfo && updateInfo.hasUpdate">
            <p class="imp-sum">
              发现新版本 <b>v{{ updateInfo.version }}</b>（当前 v{{ pkg.version }}）<br />
              安装包大小 {{ formatBytes(updateInfo.size) }}
            </p>
            <p v-if="updateInfo.notes" class="hint">更新说明：{{ updateInfo.notes }}</p>
            <p class="hint">将从下载站获取正式签名安装包并自动安装，记账数据不受影响。</p>
          </template>
          <p v-else class="imp-sum">{{ updateMsg || '检查完成' }}</p>
          <p v-if="updateMsg && !(updateInfo && !updateInfo.hasUpdate)" class="hint up-msg">{{ updateMsg }}</p>
        </div>
        <div class="sh-foot">
          <button class="sbtn" @click="showUpdate = false">关闭</button>
          <button v-if="needInstall" class="sbtn ok" @click="doInstall">立即安装</button>
          <button v-else-if="updateInfo && updateInfo.hasUpdate" class="sbtn ok" :disabled="updating" @click="doUpdate">
            {{ updating ? '更新中…' : '立即更新' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hero {
  background: linear-gradient(160deg, #FFB400, #FF8A00);
  color: #fff;
  padding: calc(24px + var(--safe-top)) 18px 22px;
  display: flex; align-items: center; gap: 12px;
}
.avatar {
  width: 48px; height: 48px; border-radius: 50%;
  background: rgba(255,255,255,.25);
  display: flex; align-items: center; justify-content: center;
  font-size: 20px; font-weight: 600;
}
.who { cursor: pointer; }
.name { font-size: 17px; font-weight: 600; }
.hero-edit { font-size: 14px; opacity: .85; font-weight: 400; }
.cnt { font-size: 13px; opacity: .85; margin-top: 3px; }

.list { padding: 0 14px; }
.li {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 12px 0; border-bottom: 1px solid #F7F7F7; text-align: left;
}
.li:last-child { border-bottom: none; }
.li:active { opacity: .6; }
.li:disabled { opacity: .5; }
.li-ico { font-size: 17px; width: 24px; text-align: center; flex-shrink: 0; }
.li-txt { flex: 1; font-size: 15px; }
.li-txt.danger { color: var(--expense); }
.li-sub {
  display: block; font-style: normal;
  font-size: 13px; color: var(--text-3); margin-top: 3px;
}
.arrow { color: var(--text-3); font-size: 17px; flex-shrink: 0; }
.li .val { font-size: 14px; color: var(--text-3); margin-right: 2px; flex-shrink: 0; font-variant-numeric: tabular-nums; }

.tip {
  font-size: 13px; color: var(--text-3);
  padding: 10px 18px 0; line-height: 1.8;
}

.ver { text-align: center; font-size: 13px; color: var(--text-3); padding: 20px 0; }

/* ---------- 导入弹层 ---------- */
.mask {
  position: fixed; inset: 0; z-index: 200;
  background: rgba(0, 0, 0, .38);
  display: flex; align-items: flex-end;
}
.sheet {
  width: 100%; background: #fff; border-radius: 16px 16px 0 0;
  padding-bottom: var(--safe-bottom);
  animation: up .2s ease;
}
@keyframes up { from { transform: translateY(100%); } to { transform: translateY(0); } }

.sh-head {
  display: flex; align-items: center; justify-content: center;
  position: relative; padding: 14px 14px 10px;
  border-bottom: 1px solid var(--line);
}
.sh-title { font-size: 16px; font-weight: 600; }
.sh-x { position: absolute; right: 14px; font-size: 17px; color: var(--text-3); }

.sh-body { padding: 6px 16px 10px; }
.imp-sum { font-size: 14px; color: var(--text-2); padding: 12px 0 6px; line-height: 1.6; }
.imp-nums { display: flex; gap: 10px; padding-bottom: 10px; }
.num {
  font-size: 14px; color: var(--text-2);
  background: var(--bg); border-radius: 10px; padding: 6px 12px;
}
.num b { color: var(--brand-dark); font-size: 15px; margin-left: 3px; }

.imp-preview { display: flex; flex-wrap: wrap; gap: 6px; padding-bottom: 6px; }
.chip {
  font-size: 11.5px; padding: 4px 9px; border-radius: 12px;
  background: var(--bg); color: var(--text-2);
}
.chip i { font-style: normal; color: var(--text-3); }
.chip.more { color: var(--text-3); }

.hint { font-size: 13px; color: var(--text-3); line-height: 1.7; padding: 8px 0 4px; }

.sh-foot {
  display: flex; gap: 10px; padding: 10px 16px 14px;
  border-top: 1px solid var(--line);
}
.sbtn {
  flex: 1; padding: 12px 0; border-radius: 12px;
  font-size: 15px; background: var(--bg); color: var(--text-2);
}
.sbtn.ok { background: var(--brand); color: #fff; font-weight: 600; }
.sbtn.warn { background: #FFF1E8; color: #FF6B00; font-weight: 600; }

/* ---------- 存储空间明细 ---------- */
.sto-row {
  display: flex; align-items: center; justify-content: space-between;
  padding: 13px 0; border-bottom: 1px solid var(--line); font-size: 15px;
}
.sto-row:last-of-type { border-bottom: none; }
.sto-name { color: var(--text-2); }
.sto-val {
  color: var(--text); font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.sto-val.neg { color: var(--expense); }

/* ---------- 年度结转 ---------- */
.carry-opens { margin: 4px 0 2px; }
.year-stepper {
  display: flex; align-items: center; justify-content: center; gap: 20px;
  padding: 10px 0 6px;
}
.year-stepper button {
  width: 36px; height: 36px; border-radius: 50%;
  background: var(--bg); color: var(--text-2); font-size: 22px;
}
.year-stepper .year { font-size: 18px; font-weight: 600; min-width: 72px; text-align: center; }
.carry-sep {
  margin: 16px 0 8px; padding-top: 12px; border-top: 1px solid var(--line);
  font-size: 14px; font-weight: 600; color: var(--brand-dark);
}
/* ---------- 按月导出 ---------- */
.mon-list { max-height: 52vh; overflow-y: auto; padding: 6px 0; }
.mon-row {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 12px 2px; border-bottom: 1px solid var(--line); text-align: left;
}
.mon-row:last-child { border-bottom: none; }
.mon-row:active { opacity: .6; }
.mon-mid { flex: 1; min-width: 0; }
.mon-name { display: block; font-size: 15px; font-weight: 600; color: var(--text); }
.mon-sub { display: block; font-style: normal; font-size: 12px; color: var(--text-3); margin-top: 3px; }
.mon-go { flex-shrink: 0; font-size: 13px; color: var(--brand-dark); }

.up-bar {
  height: 8px; border-radius: 4px; background: var(--bg);
  overflow: hidden; margin: 8px 0 4px;
}
.up-fill {
  height: 100%; background: var(--brand); border-radius: 4px;
  transition: width .3s ease;
}
.up-pct { font-size: 13px; color: var(--text-3); text-align: right; }
.up-msg { color: var(--expense); }
</style>
