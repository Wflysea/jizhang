<script setup>
import { computed, onMounted, onUnmounted } from 'vue'
import {
  state, closeAccountDetail, accountDetailAccount, accountDetailGroups,
  accountDetailSummary, openEdit, accountName, timeOf, isNonCountable
} from '../store/ledger.js'
import { getCategory } from '../data/categories.js'
import { registerBack } from '../utils/back.js'

const money = n => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

const account = computed(() => accountDetailAccount.value)
const groups = computed(() => accountDetailGroups.value)
const summary = computed(() => accountDetailSummary.value)

function titleOf(r) {
  if (r.type === 'transfer') return r.fromAccountId === account.value?.id ? '转账转出' : '转账转入'
  if (r.carryover) return '期初余额'
  if (r.adjust) return '余额调整'
  return getCategory(r.type, r.categoryId).name
}
function iconOf(r) {
  if (r.type === 'transfer') return '🔄'
  if (r.carryover) return '📌'
  if (r.adjust) return '⚖️'
  return getCategory(r.type, r.categoryId).icon
}
function subOf(r) {
  if (r.type === 'transfer') {
    return r.fromAccountId === account.value?.id
      ? `转至 ${accountName(r.toAccountId)}`
      : `来自 ${accountName(r.fromAccountId)}`
  }
  return r.note || ''
}
function amountOf(r) {
  const id = account.value?.id
  if (r.type === 'transfer') return r.fromAccountId === id ? '-' : '+'
  return r.type === 'income' ? '+' : '-'
}
function clsOf(r) {
  if (isNonCountable(r) || r.type === 'transfer') return 'neutral'
  return r.type
}
function dayFlow(g) {
  const id = account.value?.id
  let sum = 0
  for (const r of g.items) {
    if (r.type === 'transfer') sum += r.fromAccountId === id ? -r.amount : r.amount
    else sum += r.type === 'income' ? r.amount : -r.amount
  }
  return Math.round(sum * 100) / 100
}
function weekday(dateStr) {
  const d = new Date(dateStr.replace(/-/g, '/'))
  const w = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
  const today = new Date()
  const t = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  return dateStr === t ? '今天' : w
}

function back() { closeAccountDetail() }

let unreg = null
onMounted(() => {
  unreg = registerBack(() => {
    if (state.editing) return false
    if (state.accountDetail) { closeAccountDetail(); return true }
    return false
  })
})
onUnmounted(() => { if (unreg) unreg() })
</script>

<template>
  <div class="page account-detail">
    <header class="topbar">
      <button class="back" @click="back">‹</button>
      <div class="ttl">
        <h1>{{ account ? account.name : '账户明细' }}</h1>
        <p>共 {{ summary.count }} 笔流水</p>
      </div>
      <span class="placeholder"></span>
    </header>

    <div class="sum-card">
      <div class="bal">
        <span class="lab">当前余额</span>
        <strong class="amount-font" :class="{ neg: summary.balance < 0 }">¥{{ money(summary.balance) }}</strong>
      </div>
      <div class="ie">
        <span class="in">收 {{ money(summary.income) }}</span>
        <span class="out">支 {{ money(summary.expense) }}</span>
      </div>
    </div>

    <div v-if="groups.length" class="list">
      <div v-for="g in groups" :key="g.date" class="day">
        <div class="day-head">
          <span>{{ g.date.slice(8) }}日 {{ weekday(g.date) }}</span>
          <span class="amount-font" :class="{ neg: dayFlow(g) < 0 }">
            {{ dayFlow(g) >= 0 ? '+' : '' }}{{ money(dayFlow(g)) }}
          </span>
        </div>
        <button v-for="r in g.items" :key="r.id" class="item" @click="openEdit(r.id)">
          <span class="ico">{{ iconOf(r) }}</span>
          <span class="mid">
            <span class="name">{{ titleOf(r) }}</span>
            <span class="sub">{{ subOf(r) }}</span>
          </span>
          <span class="time amount-font">{{ timeOf(r) }}</span>
          <span class="amt amount-font" :class="clsOf(r)">{{ amountOf(r) }}{{ money(r.amount) }}</span>
        </button>
      </div>
    </div>

    <div v-else class="empty">
      <div class="e-ico">📋</div>
      <p>该账户还没有流水</p>
      <p class="e-sub">记一笔并选择这个账户后，明细会出现在这里</p>
    </div>

    <p class="tip">点击任意一条可编辑</p>
  </div>
</template>

<style scoped>
.account-detail { background: var(--bg); }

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
.sum-card .bal { display: flex; flex-direction: column; gap: 3px; }
.sum-card .lab { font-size: 13px; color: var(--text-3); }
.sum-card strong { font-size: 20px; font-weight: 600; }
.sum-card strong.neg { color: var(--expense); }
.sum-card .ie { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; font-size: 13px; }
.sum-card .ie .in { color: var(--income); }
.sum-card .ie .out { color: var(--expense); }

.list { padding-bottom: 6px; }
.day { background: #fff; margin-top: 10px; }
.day-head {
  display: flex; justify-content: space-between; align-items: center;
  padding: 9px 14px; background: #FAFAFA; border-bottom: 1px solid var(--line);
  font-size: 13px; color: var(--text-2);
}
.day-head .amount-font { font-weight: 600; }
.day-head .neg { color: var(--expense); }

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
.amt.neutral { color: var(--text-2); }

.empty { text-align: center; padding: 60px 0 30px; }
.e-ico { font-size: 46px; opacity: .5; }
.empty p { font-size: 16px; font-weight: 600; margin-top: 10px; }
.e-sub { font-size: 13px; color: var(--text-3); font-weight: 400; line-height: 1.7; margin-top: 6px; }

.tip { text-align: center; font-size: 13px; color: var(--text-3); padding: 14px 0 4px; }
</style>
