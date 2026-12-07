<script setup>
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import {
  state, addRecurring, updateRecurring, removeRecurring, toggleRecurring,
  nextRunDate, recurringDesc, runRecurring, accountName, today, money, HOLIDAY_DATA_YEARS
} from '../store/ledger.js'
import { getCategories } from '../data/categories.js'
import { registerBack } from '../utils/back.js'

/* 可设周期记账的分类（排除内部特殊分类） */
const cats = computed(() => getCategories(form.type).filter(c => !['adjust_e', 'carryover_e', 'adjust_i', 'carryover_i'].includes(c.id)))

const sortedRules = computed(() =>
  state.recurring.slice().sort((a, b) => Number(b.enabled) - Number(a.enabled))
)

const enabledCount = computed(() => state.recurring.filter(r => r.enabled).length)

/* 法定节假日数据覆盖年份（超出范围的工作日规则降级为仅跳过周末） */
const holidayYearText = computed(() => {
  if (!HOLIDAY_DATA_YEARS.length) return ''
  return `${HOLIDAY_DATA_YEARS[0]}-${HOLIDAY_DATA_YEARS[HOLIDAY_DATA_YEARS.length - 1]}`
})

/* ---------- 新增 / 编辑 弹层 ---------- */
const showForm = ref(false)
const editingId = ref(null)
const form = reactive({
  name: '', type: 'expense', amount: '', categoryId: 'food',
  accountId: '', fromAccountId: '', toAccountId: '', note: '',
  freq: 'monthly', interval: 1, startDate: ''
})
const formErr = ref('')

function resetForm() {
  form.name = ''
  form.type = 'expense'
  form.amount = ''
  form.categoryId = 'food'
  const first = state.accounts[0]
  form.accountId = first ? first.id : ''
  form.fromAccountId = first ? first.id : ''
  form.toAccountId = state.accounts[1] ? state.accounts[1].id : (first ? first.id : '')
  form.note = ''
  form.freq = 'monthly'
  form.interval = 1
  form.startDate = today()
  formErr.value = ''
}

function openAdd() {
  editingId.value = null
  resetForm()
  showForm.value = true
}

function openEdit(r) {
  editingId.value = r.id
  form.name = r.name
  form.type = r.type
  form.amount = String(r.amount)
  form.categoryId = r.categoryId || 'food'
  form.accountId = r.accountId || ''
  form.fromAccountId = r.fromAccountId || ''
  form.toAccountId = r.toAccountId || ''
  form.note = r.note || ''
  form.freq = r.freq
  form.interval = r.interval
  form.startDate = r.startDate
  formErr.value = ''
  showForm.value = true
}

function pickType(t) {
  form.type = t
  if (t !== 'transfer') {
    const list = getCategories(t).filter(c => !['adjust_e', 'carryover_e', 'adjust_i', 'carryover_i'].includes(c.id))
    if (!list.some(c => c.id === form.categoryId)) form.categoryId = list[0] ? list[0].id : ''
  }
}

function saveForm() {
  const amt = parseFloat(form.amount)
  if (!amt || amt <= 0) { formErr.value = '请输入大于 0 的金额'; return }
  if (!form.startDate) { formErr.value = '请选择首次/基准日期'; return }
  const data = {
    name: form.name, type: form.type, amount: amt, note: form.note,
    freq: form.freq, interval: Number(form.interval) || 1, startDate: form.startDate
  }
  if (form.type === 'transfer') {
    if (!form.fromAccountId || !form.toAccountId) { formErr.value = '请选择转出与转入账户'; return }
    if (form.fromAccountId === form.toAccountId) { formErr.value = '转出与转入账户不能相同'; return }
    data.fromAccountId = form.fromAccountId
    data.toAccountId = form.toAccountId
  } else {
    if (!form.accountId) { formErr.value = '请选择账户'; return }
    data.categoryId = form.categoryId
    data.accountId = form.accountId
  }
  if (editingId.value) {
    // 编辑时保留原 lastRun，避免重复补记已生成过的日期
    updateRecurring(editingId.value, data)
  } else {
    addRecurring(data)
  }
  showForm.value = false
}

function del(r) {
  if (confirm(`确定删除「${r.name}」周期记账？已生成的流水不会被删除。`)) removeRecurring(r.id)
}

function closeForm() { showForm.value = false }

/* ---------- 立即执行（补记到期流水） ---------- */
const runTip = ref('')
function doRun() {
  const res = runRecurring()
  runTip.value = res.count ? `已自动生成 ${res.count} 笔流水` : '暂无到期的周期记账'
  setTimeout(() => { runTip.value = '' }, 2500)
}

function typeLabel(r) {
  if (r.type === 'transfer') return '转账'
  return r.type === 'income' ? '收入' : '支出'
}
function accountLabel(r) {
  if (r.type === 'transfer') return `${accountName(r.fromAccountId)} → ${accountName(r.toAccountId)}`
  return accountName(r.accountId)
}

/* ---------- 返回键：先关弹层，再关页面 ---------- */
let unreg = null
onMounted(() => {
  unreg = registerBack(() => {
    if (showForm.value) { showForm.value = false; return true }
    if (state.recurringOpen) { state.recurringOpen = false; return true }
    return false
  })
})
onUnmounted(() => { if (unreg) unreg() })
</script>

<template>
  <div class="page recurring-page">
    <!-- 顶部栏 -->
    <header class="topbar">
      <button class="back" @click="state.recurringOpen = false">‹</button>
      <h1>周期记账</h1>
      <button class="add" @click="openAdd">＋</button>
    </header>

    <p class="intro">
      设置后每次打开 App 会自动补记到期账目（如每月房租、每个工作日午餐补贴）。共 <b>{{ state.recurring.length }}</b> 条规则，<b>{{ enabledCount }}</b> 条启用中。
    </p>

    <button v-if="state.recurring.length" class="run-btn" @click="doRun">▶ 立即补记到期账目</button>

    <!-- 规则列表 -->
    <div v-for="r in sortedRules" :key="r.id" class="card rule" :class="{ off: !r.enabled }">
      <div class="rule-top">
        <div class="rule-name">
          <span class="tag" :class="r.type">{{ typeLabel(r) }}</span>
          {{ r.name }}
        </div>
        <div class="rule-amt amount-font">{{ r.type === 'income' ? '+' : (r.type === 'transfer' ? '' : '-') }}¥{{ money(r.amount) }}</div>
      </div>
      <div class="rule-meta">
        <span>{{ recurringDesc(r) }}</span>
        <span class="dot">·</span>
        <span>{{ accountLabel(r) }}</span>
      </div>
      <div class="rule-next">
        下次执行：{{ nextRunDate(r) || '已停用' }}
        <span v-if="r.lastRun" class="last">（上次 {{ r.lastRun }}）</span>
      </div>
      <div class="rule-acts">
        <button class="toggle" :class="{ on: r.enabled }" @click="toggleRecurring(r.id)">
          {{ r.enabled ? '● 已启用' : '○ 已停用' }}
        </button>
        <span class="spacer"></span>
        <button @click="openEdit(r)">编辑</button>
        <button class="del" @click="del(r)">删除</button>
      </div>
    </div>

    <!-- 空状态 -->
    <div v-if="!state.recurring.length" class="empty">
      <div class="e-ico">⏰</div>
      <p>还没有周期记账规则</p>
      <p class="e-sub">点右上角「＋」添加，<br />房租、工资、固定储蓄都能自动记账</p>
      <button class="e-btn" @click="openAdd">添加规则</button>
    </div>

    <!-- 新增 / 编辑 弹层 -->
    <div v-if="showForm" class="mask" @click.self="closeForm">
      <div class="sheet">
        <div class="sh-head">
          <span class="sh-title">{{ editingId ? '编辑周期规则' : '新增周期规则' }}</span>
          <button class="sh-x" @click="closeForm">✕</button>
        </div>

        <div class="sh-body">
          <div class="type-switch">
            <button :class="{ on: form.type === 'expense' }" @click="pickType('expense')">支出</button>
            <button :class="{ on: form.type === 'income' }" @click="pickType('income')">收入</button>
            <button :class="{ on: form.type === 'transfer' }" @click="pickType('transfer')">转账</button>
          </div>

          <div class="field">
            <label>规则名称</label>
            <input v-model="form.name" type="text" maxlength="16" placeholder="如：房租 / 工资 / 定投" />
          </div>

          <div class="amt-field">
            <span class="yuan">¥</span>
            <input v-model="form.amount" type="number" inputmode="decimal" min="0" step="0.01" placeholder="每期金额" />
          </div>

          <div v-if="form.type !== 'transfer'" class="field">
            <label>分类</label>
            <div class="cat-grid">
              <button v-for="c in cats" :key="c.id" class="cat" :class="{ on: form.categoryId === c.id }" @click="form.categoryId = c.id">
                {{ c.icon }} {{ c.name }}
              </button>
            </div>
          </div>

          <div v-if="form.type === 'transfer'" class="field">
            <label>转出账户</label>
            <select v-model="form.fromAccountId" class="sel">
              <option value="">请选择</option>
              <option v-for="a in state.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </div>

          <div v-if="form.type === 'transfer'" class="field">
            <label>转入账户</label>
            <select v-model="form.toAccountId" class="sel">
              <option value="">请选择</option>
              <option v-for="a in state.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </div>

          <div v-if="form.type !== 'transfer'" class="field">
            <label>账户</label>
            <select v-model="form.accountId" class="sel">
              <option value="">请选择</option>
              <option v-for="a in state.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </div>

          <div class="field">
            <label>频率</label>
            <div class="freq-grid">
              <button :class="{ on: form.freq === 'daily' }" @click="form.freq = 'daily'">每天</button>
              <button :class="{ on: form.freq === 'workday' }" @click="form.freq = 'workday'">工作日</button>
              <button :class="{ on: form.freq === 'weekly' }" @click="form.freq = 'weekly'">每周</button>
              <button :class="{ on: form.freq === 'monthly' }" @click="form.freq = 'monthly'">每月</button>
              <button :class="{ on: form.freq === 'yearly' }" @click="form.freq = 'yearly'">每年</button>
            </div>
          </div>

          <div class="field row">
            <div class="half">
              <label>{{ form.freq === 'workday' ? '每几个工作日' : '每几次' }}</label>
              <input v-model.number="form.interval" type="number" min="1" max="99" inputmode="numeric" />
            </div>
            <div class="half">
              <label>{{ form.freq === 'workday' ? '起始日期' : '首次/基准日期' }}</label>
              <input v-model="form.startDate" type="date" />
            </div>
          </div>

          <div class="field">
            <label>备注（可选）</label>
            <input v-model="form.note" type="text" maxlength="30" placeholder="如：发工资日记一笔" />
          </div>

          <p v-if="formErr" class="form-err">{{ formErr }}</p>
          <p class="hint">
            <template v-if="form.freq === 'workday'">
              「工作日」按国务院法定节假日安排判断：跳过周末与法定假日，调休上班的周末照常记账（数据覆盖 {{ holidayYearText }}，超出年份按周一至周五判断）。<br />
            </template>
            <template v-else>
              按「首次/基准日期」推算节奏：每月取该日（遇小月自动顺延到月末），每周取该日星期。<br />
            </template>
            App 每次打开会自动补记从上次执行日到今天之间所有到期的账目。
          </p>
        </div>

        <div class="sh-foot">
          <button class="sbtn" @click="closeForm">取消</button>
          <button class="sbtn ok" @click="saveForm">保存</button>
        </div>
      </div>
    </div>

    <div v-if="runTip" class="run-tip">{{ runTip }}</div>
  </div>
</template>

<style scoped>
.recurring-page { background: var(--bg); }
.topbar {
  display: flex; align-items: center; justify-content: space-between;
  background: #fff; padding: calc(14px + var(--safe-top)) 12px 12px;
  border-bottom: 1px solid var(--line);
}
.topbar h1 { font-size: 17px; font-weight: 600; }
.topbar .back { font-size: 26px; color: var(--text-2); width: 32px; }
.topbar .add { font-size: 22px; color: var(--brand); width: 32px; font-weight: 300; }

.intro { font-size: 13px; color: var(--text-3); padding: 12px 16px 6px; line-height: 1.6; }
.intro b { color: var(--text-2); }

.run-btn {
  display: block; width: calc(100% - 32px); margin: 4px 16px 10px;
  padding: 11px 0; border-radius: 12px; background: var(--brand-light);
  color: var(--brand-dark); font-size: 14px; font-weight: 600;
}

/* 规则卡片 */
.rule { margin: 0 14px 12px; padding: 14px; }
.rule.off { opacity: .6; }
.rule-top { display: flex; justify-content: space-between; align-items: baseline; }
.rule-name { font-size: 15px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.rule-amt { font-size: 16px; font-weight: 600; }
.tag { font-size: 11px; font-weight: 400; padding: 2px 7px; border-radius: 8px; background: var(--bg); color: var(--text-3); }
.tag.income { background: #E8F8F1; color: var(--income); }
.tag.expense { background: #FFF1E8; color: var(--expense); }
.tag.transfer { background: #EAF3FF; color: #4DA6FF; }
.rule-meta { font-size: 13px; color: var(--text-2); margin-top: 8px; }
.rule-meta .dot { margin: 0 6px; color: var(--text-3); }
.rule-next { font-size: 12.5px; color: var(--brand-dark); margin-top: 6px; }
.rule-next .last { color: var(--text-3); }
.rule-acts { display: flex; align-items: center; gap: 16px; margin-top: 10px; }
.rule-acts button { font-size: 14px; color: var(--brand); }
.rule-acts .del { color: var(--expense); }
.rule-acts .toggle { font-size: 13px; color: var(--text-3); }
.rule-acts .toggle.on { color: var(--income); }
.rule-acts .spacer { flex: 1; }

/* 空状态 */
.empty { text-align: center; padding: 50px 0 30px; }
.e-ico { font-size: 48px; opacity: .5; }
.empty p { font-size: 16px; font-weight: 600; margin-top: 10px; }
.e-sub { font-size: 13px; color: var(--text-3); font-weight: 400; line-height: 1.7; margin-top: 6px; }
.e-btn {
  margin-top: 18px; padding: 10px 30px; border-radius: 22px;
  background: var(--brand); color: #fff; font-size: 15px; font-weight: 600;
}

/* 弹层 */
.mask {
  position: fixed; inset: 0; z-index: 300;
  background: rgba(0, 0, 0, .38);
  display: flex; align-items: flex-end;
}
.sheet {
  width: 100%; max-height: 90vh; overflow-y: auto;
  background: #fff; border-radius: 16px 16px 0 0;
  padding-bottom: var(--safe-bottom); animation: up .2s ease;
}
@keyframes up { from { transform: translateY(100%); } to { transform: translateY(0); } }
.sh-head {
  display: flex; align-items: center; justify-content: center;
  position: relative; padding: 14px 14px 10px; border-bottom: 1px solid var(--line);
}
.sh-title { font-size: 16px; font-weight: 600; }
.sh-x { position: absolute; right: 14px; font-size: 17px; color: var(--text-3); }

.sh-body { padding: 10px 16px; }
.type-switch { display: flex; background: var(--bg); border-radius: 12px; padding: 3px; margin-bottom: 14px; }
.type-switch button { flex: 1; padding: 9px 0; border-radius: 10px; font-size: 14px; color: var(--text-2); }
.type-switch button.on { background: #fff; color: var(--brand-dark); font-weight: 600; box-shadow: 0 1px 3px rgba(0,0,0,.08); }

.field { margin-bottom: 12px; }
.field label { display: block; font-size: 13px; color: var(--text-3); margin-bottom: 6px; }
.field input[type=text], .field input[type=date], .field input[type=number] {
  width: 100%; border-bottom: 1px solid var(--line); padding: 8px 2px; font-size: 15px;
  background: #fff; color: var(--text);
}
.sel {
  width: 100%; border: 1px solid var(--line); border-radius: 10px;
  padding: 9px 10px; font-size: 14px; background: #fff; color: var(--text);
}
.field.row { display: flex; gap: 12px; }
.field .half { flex: 1; }

.cat-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.cat {
  font-size: 13px; padding: 7px 10px; border-radius: 14px;
  background: var(--bg); color: var(--text-2);
}
.cat.on { background: var(--brand-light); color: var(--brand-dark); font-weight: 600; }

.freq-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.freq-grid button {
  flex: 1 1 60px; min-width: 60px; padding: 8px 0; border-radius: 10px; font-size: 14px;
  background: var(--bg); color: var(--text-2);
}
.freq-grid button.on { background: var(--brand); color: #fff; font-weight: 600; }

.amt-field {
  display: flex; align-items: center; gap: 6px;
  border-bottom: 1px solid var(--line); padding: 8px 2px; margin-bottom: 14px;
}
.amt-field .yuan { font-size: 22px; font-weight: 600; color: var(--text); }
.amt-field input { flex: 1; font-size: 22px; font-weight: 600; }
.amt-field input::placeholder { font-size: 15px; font-weight: 400; color: var(--text-3); }

.form-err { font-size: 13px; color: var(--expense); margin-top: 4px; }
.hint { font-size: 12.5px; color: var(--text-3); line-height: 1.7; padding: 8px 0 4px; }

.sh-foot {
  position: sticky; bottom: 0; background: #fff; z-index: 2;
  display: flex; gap: 10px; padding: 10px 16px 14px; border-top: 1px solid var(--line);
}
.sbtn {
  flex: 1; padding: 12px 0; border-radius: 12px;
  font-size: 15px; background: var(--bg); color: var(--text-2);
}
.sbtn.ok { background: var(--brand); color: #fff; font-weight: 600; }

.run-tip {
  position: fixed; left: 50%; bottom: 100px; transform: translateX(-50%);
  background: rgba(0, 0, 0, .78); color: #fff;
  font-size: 14px; padding: 9px 18px; border-radius: 20px;
  z-index: 999; white-space: nowrap;
}
</style>
