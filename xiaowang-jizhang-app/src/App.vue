<script setup>
import { ref, computed, onMounted } from 'vue'
import { App as CapApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { checkUpdate } from './utils/updater.js'
import pkg from '../package.json'
import TabBar from './components/TabBar.vue'
import AddSheet from './components/AddSheet.vue'
import DetailView from './views/DetailView.vue'
import StatsView from './views/StatsView.vue'
import AccountView from './views/AccountView.vue'
import MineView from './views/MineView.vue'
import BudgetView from './views/BudgetView.vue'
import BookView from './views/BookView.vue'
import RecurringView from './views/RecurringView.vue'
import ChartDetailView from './views/ChartDetailView.vue'
import AccountDetailView from './views/AccountDetailView.vue'
import { state, openAdd, runRecurring } from './store/ledger.js'
import { handleBack } from './utils/back.js'

const VIEWS = { detail: DetailView, stats: StatsView, account: AccountView, mine: MineView }
// 支持 ?tab=stats 直达指定页（便于调试与分享）
const tab = ref(new URLSearchParams(location.search).get('tab') || 'detail')
const currentView = computed(() => VIEWS[tab.value])

/* ===== 安卓返回键 =====
 * 有弹层（编辑页 / 选择器 / 调整弹层…）时逐层关闭；
 * 没有任何弹层时，2 秒内连按两次才退出，避免误触直接退出程序。 */
const exitTip = ref('')
const recurringTip = ref('')
const updateTip = ref('')
let lastBack = 0
let tipTimer = null

onMounted(() => {
  // 启动时自动补记到期的周期账目（幂等，不会重复生成）
  try {
    const res = runRecurring()
    if (res.count > 0) {
      recurringTip.value = `已自动补记 ${res.count} 笔周期账目`
      setTimeout(() => { recurringTip.value = '' }, 3500)
    }
  } catch (e) { /* 自动补记失败不影响 App 启动 */ }

  // 原生环境启动后静默检查下载站版本，发现新版本给出提示条（不打断当前操作）
  if (Capacitor.isNativePlatform()) {
    setTimeout(async () => {
      try {
        const info = await checkUpdate(pkg.version)
        if (info.hasUpdate) updateTip.value = `发现新版本 v${info.version}，点此更新`
      } catch (e) { /* 检查失败不影响 App */ }
    }, 1500)
  }

  CapApp.addListener('backButton', async () => {
    if (handleBack()) return                 // 已关闭某个弹层，不退出

    const now = Date.now()
    if (now - lastBack < 2000) {             // 连按两次 → 退出
      try { await CapApp.exitApp() } catch (e) { /* Web 环境忽略 */ }
      return
    }
    lastBack = now
    exitTip.value = '再按一次退出应用'
    clearTimeout(tipTimer)
    tipTimer = setTimeout(() => { exitTip.value = '' }, 2000)
  })
})
</script>

<template>
  <div class="phone-frame">
    <component :is="currentView" :key="tab" />

    <TabBar v-model="tab" @add="openAdd('expense')" />

    <div v-if="state.budgetOpen" class="overlay"><BudgetView /></div>

    <div v-if="state.bookOpen" class="overlay"><BookView /></div>

    <div v-if="state.recurringOpen" class="overlay"><RecurringView /></div>

    <div v-if="state.chartDetail" class="overlay"><ChartDetailView /></div>

    <div v-if="state.accountDetail" class="overlay"><AccountDetailView /></div>

    <!-- 编辑弹层放在所有全屏页之后：同为 z-index:100 时后出现的覆盖在上层 -->
    <AddSheet v-if="state.editing" />

    <div v-if="recurringTip" class="recurring-tip">{{ recurringTip }}</div>
    <div v-if="updateTip" class="update-tip" @click="tab = 'mine'; updateTip = ''">{{ updateTip }}</div>
    <div v-if="exitTip" class="exit-tip">{{ exitTip }}</div>
  </div>
</template>

<style scoped>
.overlay {
  position: absolute;
  inset: 0;
  z-index: 100;
  background: var(--bg);
  /* 作为 flex 容器，让内部 .page 的 flex:1 + overflow-y:auto 生效，页面内容超出时可滚动 */
  display: flex;
  flex-direction: column;
}
.exit-tip, .recurring-tip {
  position: fixed; left: 50%; bottom: 100px; transform: translateX(-50%);
  background: rgba(0, 0, 0, .78); color: #fff;
  font-size: 14px; padding: 9px 18px; border-radius: 20px;
  z-index: 999; animation: fade .18s ease; white-space: nowrap;
}
.recurring-tip { bottom: 140px; background: rgba(255, 138, 0, .94); }
.update-tip {
  position: fixed; left: 50%; top: calc(16px + var(--safe-top)); transform: translateX(-50%);
  background: rgba(255, 138, 0, .96); color: #fff;
  font-size: 13px; padding: 8px 16px; border-radius: 18px;
  z-index: 999; animation: fade .18s ease; white-space: nowrap;
  cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,.15);
}
@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
</style>
