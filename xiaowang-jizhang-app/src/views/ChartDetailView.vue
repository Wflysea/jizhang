<script setup>
import { computed, onMounted, onUnmounted } from 'vue'
import {
  state, closeChartDetail, chartDetailGroups, chartDetailSummary,
  openEdit, accountName, timeOf
} from '../store/ledger.js'
import { getCategory } from '../data/categories.js'
import { registerBack } from '../utils/back.js'

const money = n => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

const filter = computed(() => state.chartDetail)
const groups = computed(() => chartDetailGroups.value)
const summary = computed(() => chartDetailSummary.value)

/** 标题：有分类则显示分类名，否则显示「支出明细 / 收入明细」 */
const title = computed(() => {
  const d = filter.value
  if (!d) return ''
  if (d.categoryId) {
    const c = getCategory(d.type, d.categoryId)
    return `${c.icon} ${c.name}`
  }
  return d.type === 'expense' ? '支出明细' : '收入明细'
})
const monthLabel = computed(() => {
  const d = filter.value
  return d ? d.month.replace('-', '年') + '月' : ''
})
const isExpense = computed(() => filter.value && filter.value.type === 'expense')

/** 当日小计（按当前详情的收支类型） */
function daySub(g) {
  return isExpense.value ? g.expense : g.income
}
function subOf(r) {
  return r.note || accountName(r.accountId)
}
function weekday(dateStr) {
  const d = new Date(dateStr.replace(/-/g, '/'))
  const w = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
  const today = new Date()
  const t = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  return dateStr === t ? '今天' : w
}

function back() { closeChartDetail() }

/* 返回键：编辑弹层打开时交给它自己处理，否则关闭本页 */
let unreg = null
onMounted(() => {
  unreg = registerBack(() => {
    if (state.editing) return false
    if (state.chartDetail) { closeChartDetail(); return true }
    return false
  })
})
onUnmounted(() => { if (unreg) unreg() })
</script>

<template>
  <div class="page chart-detail">
    <header class="topbar">
      <button class="back" @click="back">‹</button>
      <div class="ttl">
        <h1>{{ title }}</h1>
        <p>{{ monthLabel }} · 共 {{ summary.count }} 笔</p>
      </div>
      <span class="placeholder"></span>
    </header>

    <div class="sum-card">
      <span class="lab">合计{{ isExpense ? '支出' : '收入' }}</span>
      <strong class="amount-font" :class="isExpense ? 'expense' : 'income'">¥{{ money(summary.amount) }}</strong>
    </div>

    <div v-if="groups.length" class="list">
      <div v-for="g in groups" :key="g.date" class="day">
        <div class="day-head">
          <span>{{ g.date.slice(8) }}日 {{ weekday(g.date) }}</span>
          <span class="amount-font">¥{{ money(daySub(g)) }}</span>
        </div>
        <button v-for="r in g.items" :key="r.id" class="item" @click="openEdit(r.id)">
          <span class="ico">{{ getCategory(r.type, r.categoryId).icon }}</span>
          <span class="mid">
            <span class="name">{{ getCategory(r.type, r.categoryId).name }}</span>
            <span class="sub">{{ subOf(r) }}</span>
          </span>
          <span class="time amount-font">{{ timeOf(r) }}</span>
          <span class="amt amount-font" :class="r.type">{{ isExpense ? '-' : '+' }}{{ money(r.amount) }}</span>
        </button>
      </div>
    </div>

    <div v-else class="empty">
      <div class="e-ico">📋</div>
      <p>这个范围内还没有记录</p>
      <p class="e-sub">点击图表上的分类或柱形，可查看对应明细</p>
    </div>

    <p class="tip">点击任意一条可编辑</p>
  </div>
</template>

<style scoped>
.chart-detail { background: var(--bg); }

.topbar {
  display: flex; align-items: center; justify-content: space-between;
  background: #fff; padding: calc(14px + var(--safe-top)) 12px 12px;
  border-bottom: 1px solid var(--line);
}
.topbar .back { font-size: 26px; color: var(--text-2); width: 32px; }
.topbar .placeholder { width: 32px; }
.ttl { text-align: center; }
.ttl h1 { font-size: 17px; font-weight: 600; }
.ttl p { font-size: 12px; color: var(--text-3); margin-top: 2px; }

.sum-card {
  display: flex; align-items: center; justify-content: space-between;
  margin: 10px 12px 0; padding: 14px 16px;
  background: #fff; border-radius: 12px; box-shadow: 0 1px 4px rgba(0, 0, 0, .04);
}
.sum-card .lab { font-size: 14px; color: var(--text-2); }
.sum-card strong { font-size: 20px; font-weight: 600; }

.list { padding-bottom: 6px; }
.day { background: #fff; margin-top: 10px; }
.day-head {
  display: flex; justify-content: space-between; align-items: center;
  padding: 9px 14px; background: #FAFAFA; border-bottom: 1px solid var(--line);
  font-size: 13px; color: var(--text-2);
}
.day-head .amount-font { font-weight: 600; }

.item {
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 11px 14px; background: #fff; text-align: left;
  border-bottom: 1px solid #F7F7F7;
}
.item:active { background: #FAFAFA; }
.ico {
  width: 34px; height: 34px; border-radius: 50%; background: var(--bg);
  display: flex; align-items: center; justify-content: center;
  font-size: 18px; flex-shrink: 0;
}
.mid { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.name { font-size: 15px; }
.sub { font-size: 13px; color: var(--text-3); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.time { flex-shrink: 0; font-size: 13px; color: var(--text-3); margin-right: 8px; }
.amt { font-size: 16px; font-weight: 600; }
.amt.expense { color: var(--expense); }
.amt.income { color: var(--income); }

.empty { text-align: center; padding: 60px 0 30px; }
.e-ico { font-size: 46px; opacity: .5; }
.empty p { font-size: 16px; font-weight: 600; margin-top: 10px; }
.e-sub { font-size: 13px; color: var(--text-3); font-weight: 400; line-height: 1.7; margin-top: 6px; }

.tip { text-align: center; font-size: 13px; color: var(--text-3); padding: 14px 0 4px; }
</style>
