/* 逻辑单测：年度结转 + ZIP 打包/解包 + 导入导出图片往返
 * 运行：node scripts/test_logic.mjs
 */
import assert from 'node:assert'
import { strict as _assert } from 'node:assert'

// ---- 浏览器全局 polyfill ----
const _store = new Map()
globalThis.localStorage = {
  getItem: k => (_store.has(k) ? _store.get(k) : null),
  setItem: (k, v) => _store.set(k, String(v)),
  removeItem: k => _store.delete(k)
}
globalThis.Blob = class { constructor(parts) { this.size = parts.reduce((s, p) => s + (typeof p === 'string' ? p.length : p.byteLength || p.length || 0), 0) } }

let pass = 0
function ok(name, cond) {
  if (!cond) throw new Error('FAIL: ' + name)
  pass++; console.log('  ✓ ' + name)
}

// ---- ZIP 往返 ----
const { zipStore, unzip, isZip, bytesToBase64, base64ToBytes, dataUrlToBytes, bytesToDataUrl, extOfMime } = await import('../src/utils/zip.js')
console.log('ZIP 往返：')
{
  const f1 = new Uint8Array([1, 2, 3, 4, 5])
  const f2 = new Uint8Array([255, 0, 128, 64])
  const f3 = new TextEncoder().encode('你好，记账📌')
  const zip = zipStore([{ name: 'data.xlsx', bytes: f1 }, { name: 'images/a_0.jpg', bytes: f2 }, { name: 'images/b_1.png', bytes: f3 }])
  ok('生成 ZIP 以 PK 开头', isZip(zip))
  const out = unzip(zip)
  ok('解包得到 3 个文件', Object.keys(out).length === 3)
  ok('data.xlsx 内容一致', Buffer.compare(Buffer.from(out['data.xlsx']), Buffer.from(f1)) === 0)
  ok('images/a_0.jpg 内容一致', Buffer.compare(Buffer.from(out['images/a_0.jpg']), Buffer.from(f2)) === 0)
  ok('images/b_1.png 内容一致', Buffer.compare(Buffer.from(out['images/b_1.png']), Buffer.from(f3)) === 0)
  // base64 往返
  const b64 = bytesToBase64(f3)
  ok('bytes↔base64 往返一致', Buffer.compare(Buffer.from(base64ToBytes(b64)), Buffer.from(f3)) === 0)
  // dataURL 往返
  const du = bytesToDataUrl('image/jpeg', f2)
  const p = dataUrlToBytes(du)
  ok('dataURL 解析 mime 正确', p.mime === 'image/jpeg')
  ok('dataURL 内容一致', Buffer.compare(Buffer.from(p.bytes), Buffer.from(f2)) === 0)
  ok('extOfMime(jpeg)', extOfMime('image/jpeg') === 'jpg')
  ok('extOfMime(png)', extOfMime('image/png') === 'png')
}

// ---- 年度结转 ----
const ledger = await import('../src/store/ledger.js')
const { state, accountBalanceOf, carryOver, undoCarryOver, carryOverYear, carryOverInfo, addRecord, accountBalances, addBudget, updateBudget, removeBudget, getBudget, budgetUsage, totalBudgetOver } = ledger
console.log('年度结转：')
{
  // 重置
  state.records = []
  state.accounts = [{ id: 'a', groupId: 'financial', name: '现金' }, { id: 'b', groupId: 'financial', name: '银行卡' }]

  // 2023 年两笔流水：支出 100、收入 300 → 账户 a 余额 200
  addRecord({ type: 'expense', amount: 100, categoryId: 'food', accountId: 'a', note: '', date: '2023-06-01' })
  addRecord({ type: 'income', amount: 300, categoryId: 'salary', accountId: 'a', note: '', date: '2023-12-15' })
  // 账户 b 余额 0
  ok('结转前 a 余额=200', accountBalanceOf('a') === 200)
  ok('结转前 b 余额=0', accountBalanceOf('b') === 0)

  const res = carryOver(2025)
  ok('carryOver 成功', res.ok === true && res.year === 2025)
  ok('封账年份=2025', carryOverYear() === 2025)
  ok('结转后 a 余额仍为 200（期初余额承接）', accountBalanceOf('a') === 200)
  ok('结转后 b 未生成期初（余额0）', accountBalances.value.find(x => x.id === 'b').balance === 0)
  // 往年流水已封存：2 笔 2023 流水被封存
  ok('封存笔数=2', carryOverInfo().closedCount === 2)
  // 期初余额记录在 2025-01-01 可见
  const opens = state.records.filter(r => r.carryover)
  ok('仅 1 条期初余额', opens.length === 1 && opens[0].carryover === true)
  ok('期初余额金额=200', opens[0].amount === 200 && opens[0].type === 'income')
  // 2023 真实流水仍在（保留），只是被封存
  ok('原始 2 笔流水仍保留', state.records.filter(r => r.date.startsWith('2023') && !r.carryover).length === 2)

  // 2025 年新增一笔支出 50 → 余额 150
  addRecord({ type: 'expense', amount: 50, categoryId: 'food', accountId: 'a', note: '', date: '2025-03-10' })
  ok('2025 新增支出后 a 余额=150', accountBalanceOf('a') === 150)

  // 再次结转至 2026（链式发展，不能重复计入）
  const res2 = carryOver(2026)
  ok('二次结转成功', res2.ok === true && res2.year === 2026)
  ok('二次结转后 a 余额=150（无重复计入）', accountBalanceOf('a') === 150)
  ok('封账年份更新为 2026', carryOverYear() === 2026)

  // 不能再结转更早的年份
  const bad = carryOver(2025)
  ok('结转更早年份被拒绝', bad.ok === false)
  // 不能重复结转同年
  const same = carryOver(2026)
  ok('重复结转同年被拒绝', same.ok === false)

  // 撤销结转
  undoCarryOver()
  ok('撤销后封账年份=0', carryOverYear() === 0)
  // 撤销后所有真实流水恢复为未封存：2023(300-100) + 2025支出50 = 150
  ok('撤销后 a 余额=150（2023 与 2025 流水全部解封）', accountBalanceOf('a') === 150)
}

// ---- 结转到本年度 ----
console.log('结转到本年度：')
{
  const thisYear = new Date().getFullYear()
  state.records = []
  state.accounts = [{ id: 'a', groupId: 'financial', name: '现金' }]
  // 往年流水：2023 净 +200
  addRecord({ type: 'expense', amount: 100, categoryId: 'food', accountId: 'a', date: '2023-06-01' })
  addRecord({ type: 'income', amount: 300, categoryId: 'salary', accountId: 'a', date: '2023-12-15' })
  // 本年度流水：收入 80（不应被封存）
  addRecord({ type: 'income', amount: 80, categoryId: 'salary', accountId: 'a', date: `${thisYear}-03-05` })

  const r = carryOver(thisYear)
  ok('可直接结转到本年度', r.ok === true && r.year === thisYear)
  ok('封账年份=本年度', carryOverYear() === thisYear)
  const opens = state.records.filter(x => x.carryover)
  ok('期初余额日期为本年度 1 月 1 日', opens.length === 1 && opens[0].date === `${thisYear}-01-01`)
  ok('期初余额=往年余额 200（不含本年度流水）', opens[0].amount === 200)
  ok('本年度流水未被封存', carryOverInfo().closedCount === 2)
  ok('结转后余额连续（200 + 80 = 280）', accountBalanceOf('a') === 280)
  // 已结转至本年度时，重复结转同年被拒绝
  ok('重复结转本年度被拒绝', carryOver(thisYear).ok === false)
}

// ---- 年度结转保留所有账户余额（回归：多账户 + 转账，曾因边算边写导致只有第一个账户保留余额）----
console.log('年度结转保留账户余额：')
{
  state.records = []
  state.accounts = [
    { id: 'a', groupId: 'financial', name: '现金' },
    { id: 'b', groupId: 'financial', name: '银行卡' },
    { id: 'c', groupId: 'financial', name: '零钱' }
  ]
  addRecord({ type: 'income', amount: 1000, categoryId: 'salary', accountId: 'a', date: '2025-01-10' })
  addRecord({ type: 'expense', amount: 200, categoryId: 'food', accountId: 'a', date: '2025-06-01' })
  addRecord({ type: 'transfer', amount: 100, fromAccountId: 'a', toAccountId: 'b', date: '2025-08-01' })
  addRecord({ type: 'expense', amount: 30, categoryId: 'food', accountId: 'c', date: '2025-09-01' })
  const before = { a: accountBalanceOf('a'), b: accountBalanceOf('b'), c: accountBalanceOf('c') }
  const res = carryOver(2027)
  const after = { a: accountBalanceOf('a'), b: accountBalanceOf('b'), c: accountBalanceOf('c') }
  ok('多账户结转成功（3 个非零账户）', res.ok && res.count === 3)
  ok('结转后账户 a 余额保留（700）', after.a === before.a && after.a === 700)
  ok('结转后账户 b 余额保留（转账转入 100）', after.b === before.b && after.b === 100)
  ok('结转后账户 c 余额保留（负余额 -30）', after.c === before.c && after.c === -30)
  const opens = state.records.filter(r => r.carryover)
  ok('每个非零账户各生成一笔期初余额', opens.length === 3 && ['a', 'b', 'c'].every(id => opens.some(o => o.accountId === id)))
}

console.log(`\n阶段一通过：${pass} 项断言`)

// ---- 记账时间精确到秒 ----
const { openAdd, openEdit, saveEditing, monthRecords, duplicateRecord, timeOf, nowTime } = ledger
console.log('记账时间精确到秒：')
{
  state.records = []
  state.accounts = [{ id: 'a', groupId: 'financial', name: '现金' }]

  // openAdd 默认带 time（HH:MM:SS）
  openAdd('expense')
  ok('openAdd 默认 time 格式 HH:MM:SS', /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(state.editing.time))
  state.editing.categoryId = 'food'
  state.editing.accountId = 'a'
  state.editing.amount = '12.5'
  saveEditing()
  ok('保存后记录含 time', /^\d{2}:\d{2}:\d{2}$/.test(state.records[0].time))

  // 同日两条记录按 time 倒序（晚的在上）
  state.month = '2024-05'
  state.records = []
  addRecord({ type: 'expense', amount: 10, categoryId: 'food', accountId: 'a', date: '2024-05-01', time: '08:00:00' })
  addRecord({ type: 'expense', amount: 20, categoryId: 'food', accountId: 'a', date: '2024-05-01', time: '20:30:15' })
  addRecord({ type: 'expense', amount: 30, categoryId: 'food', accountId: 'a', date: '2024-05-01', time: '12:05:09' })
  const same = monthRecords.value
  ok('同日按时间倒序（20:30 最前）', same[0].time === '20:30:15' && same[1].time === '12:05:09' && same[2].time === '08:00:00')

  // 跨日排序仍按日期倒序
  state.records = []
  addRecord({ type: 'expense', amount: 1, categoryId: 'food', accountId: 'a', date: '2024-05-02', time: '01:00:00' })
  addRecord({ type: 'expense', amount: 2, categoryId: 'food', accountId: 'a', date: '2024-05-01', time: '23:59:59' })
  const cross = monthRecords.value
  ok('跨日按日期倒序（05-02 在最前）', cross[0].date === '2024-05-02')

  // 旧数据无 time 时，timeOf 由 createdAt 回推到秒（本地时区一致）
  const legacy = { id: 'old', type: 'expense', amount: 5, createdAt: new Date(2024, 0, 1, 9, 8, 7).getTime() }
  ok('timeOf 旧数据回推到秒', timeOf(legacy) === '09:08:07')

  // 编辑时 time 被带入 editing（无 time 的旧记录按 createdAt 回推）
  state.records = [{ id: 'old', type: 'expense', amount: 5, categoryId: 'food', accountId: 'a', date: '2024-01-01', createdAt: new Date(2024, 0, 1, 9, 8, 7).getTime() }]
  openEdit('old')
  ok('openEdit 旧记录 time 由 createdAt 回推', state.editing.time === '09:08:07')

  // duplicateRecord 复制为今天的草稿：金额默认 0，不立即写入流水
  state.records = []
  addRecord({ type: 'expense', amount: 9, categoryId: 'food', accountId: 'a', date: '2024-05-01', time: '10:00:00' })
  ok('复制成功', duplicateRecord(state.records[0].id) === true)
  ok('复制草稿日期取今天', state.editing.date === todayStr())
  ok('复制草稿带 time（HH:MM:SS）', /^\d{2}:\d{2}:\d{2}$/.test(state.editing.time))
  ok('复制草稿金额默认为 0', state.editing.amount === '0')
  ok('复制沿用原分类/账户', state.editing.categoryId === 'food' && state.editing.accountId === 'a')
  ok('复制不立即写入流水（取消无残留）', state.records.length === 1 && state.records[0].amount === 9)
  state.editing.amount = '12'
  ok('填写金额后保存成功', saveEditing() === true)
  ok('保存后才新增 12 元流水', state.records.length === 2 && state.records.some(r => r.amount === 12))
}

// ---- 记账模板金额类型（修复：数字金额导致无法输入/保存）----
console.log('模板金额类型：')
{
  state.accounts = [{ id: 'a', groupId: 'financial', name: '现金' }]
  state.templates = []

  // 新存模板：即便传入 number 金额，也规整为字符串
  ledger.openAdd('expense')
  const t1 = ledger.saveAsTemplate('数字金额模板', { ...state.editing, amount: 25 })
  ok('存模板时金额规整为字符串', typeof t1.amount === 'string' && t1.amount === '25')

  // 历史脏数据：模板金额直接是 number（模拟旧版/导入未规整）
  state.templates = [{ id: 'tpl_num', name: '数字模板', type: 'transfer', amount: 25, fromAccountId: 'a', toAccountId: 'b' }]
  ledger.openAdd('expense')
  ok('应用数字金额模板成功', ledger.applyTemplate('tpl_num', state.editing) === true)
  ok('应用后金额为字符串（可键盘输入）', state.editing.amount === '25' && typeof state.editing.amount === 'string')
  ok('应用后类型/账户正确切换为转账', state.editing.type === 'transfer' && state.editing.fromAccountId === 'a' && state.editing.toAccountId === 'b')
  ok('字符串金额可求值保存', typeof state.editing.amount === 'string' && parseFloat(state.editing.amount) === 25)

  // 空金额模板：应用后为空串，不残留脏值
  state.templates = [{ id: 'tpl_empty', name: '待填模板', type: 'expense', amount: '', categoryId: 'food', accountId: 'a' }]
  ledger.openAdd('expense')
  ledger.applyTemplate('tpl_empty', state.editing)
  ok('空金额模板应用后金额为空串', state.editing.amount === '')
}

function todayStr() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ---- 导入 time 字段 ----
const { applyImport } = await import('../src/utils/dataIO.js')
console.log('导入 time：')
{
  state.records = []
  state.accounts = [{ id: 'a', groupId: 'financial', name: '现金' }]
  // 模拟一份「合并」导入结果（含时间列），验证 time 被保留
  const data = {
    kind: 'records',
    accounts: [{ id: 'a', groupId: 'financial', name: '现金' }],
    records: [{
      id: 'imp1', type: 'expense', amount: 18, date: '2024-04-01',
      time: '07:15:30', categoryId: 'food', accountName: '现金', accountIdRef: 'a'
    }],
    templates: []
  }
  applyImport(data, 'merge')
  const rec = state.records.find(r => r.id === 'imp1')
  ok('导入保留 time（精确到秒）', rec && rec.time === '07:15:30')
}

// ---- 预算管理 ----
console.log('预算管理：')
{
  // 准备：固定月份、清空干扰数据
  state.budgets = []
  state.records = []
  state.accounts = [{ id: 'a', groupId: 'financial', name: '现金' }]
  state.month = '2024-03'

  // 新增总预算 + 分类预算
  const total = addBudget({ categoryId: null, amount: 1000 })
  ok('新增总预算（categoryId=null）', total.categoryId === null && total.amount === 1000 && state.budgets.length === 1)
  ok('getBudget(null) 命中总预算', getBudget(null) && getBudget(null).id === total.id)
  const food = addBudget({ categoryId: 'food', amount: 400 })
  ok('新增分类预算', food.categoryId === 'food' && state.budgets.length === 2)
  ok('同维度预算唯一（getBudget）', getBudget('food').id === food.id)

  // 无支出时剩余=预算、未超支
  ok('无支出时总预算剩余=预算', budgetUsage.value.total.remain === 1000 && !budgetUsage.value.total.over)

  // 加支出：food 300 + shopping 500 = 800（总预算内）
  addRecord({ type: 'expense', amount: 300, categoryId: 'food', accountId: 'a', date: '2024-03-05' })
  addRecord({ type: 'expense', amount: 500, categoryId: 'shopping', accountId: 'a', date: '2024-03-06' })
  ok('总预算已花=800', Math.abs(budgetUsage.value.total.spent - 800) < 0.001)
  ok('总预算剩余=200', Math.abs(budgetUsage.value.total.remain - 200) < 0.001)
  ok('总预算未超支', !budgetUsage.value.total.over)

  // 分类预算 food 已花 300/400
  const fu = budgetUsage.value.categories.find(c => c.categoryId === 'food')
  ok('food 分类预算已花=300', Math.abs(fu.spent - 300) < 0.001)
  ok('food 分类预算剩余=100', Math.abs(fu.remain - 100) < 0.001)
  ok('无分类预算的 shopping 不进分类预算列表', !budgetUsage.value.categories.find(c => c.categoryId === 'shopping'))

  // 再加 300 让总预算超支
  addRecord({ type: 'expense', amount: 300, categoryId: 'transport', accountId: 'a', date: '2024-03-07' })
  ok('总预算超支判定', budgetUsage.value.total.over === true)
  ok('总预算超支额=-100', Math.abs(budgetUsage.value.total.remain + 100) < 0.001)
  ok('totalBudgetOver()=true', totalBudgetOver() === true)

  // 收入 / 转账不计入支出（不影响预算）
  addRecord({ type: 'income', amount: 9999, categoryId: 'salary', accountId: 'a', date: '2024-03-08' })
  addRecord({ type: 'transfer', amount: 50, fromAccountId: 'a', toAccountId: 'a', date: '2024-03-09' })
  ok('收入/转账不影响总预算支出', Math.abs(budgetUsage.value.total.spent - 1100) < 0.001)

  // 修改预算金额
  updateBudget(total.id, { amount: 2000 })
  ok('修改总预算金额生效', getBudget(null).amount === 2000)
  ok('调高预算后不再超支', budgetUsage.value.total.over === false)

  // 删除分类预算
  removeBudget(food.id)
  ok('删除分类预算', !getBudget('food') && state.budgets.length === 1)

  // 预算定义跨月保留，但换月后支出清零
  state.month = '2024-04'
  ok('换月后预算定义保留', state.budgets.length === 1)
  ok('换月后本月支出=0', budgetUsage.value.total.spent === 0)
}

// ---- 余额调整 / 期初余额 不计入收支（含历史污染数据容错） ----
console.log('余额调整不计入收支：')
{
  const { monthSummary, isNonCountable } = ledger
  state.records = []
  state.budgets = []
  state.month = '2024-05'

  // 真实支出 100、收入 200
  addRecord({ type: 'expense', amount: 100, categoryId: 'food', accountId: 'a', date: '2024-05-01' })
  addRecord({ type: 'income', amount: 200, categoryId: 'salary', accountId: 'a', date: '2024-05-02' })

  // 正常余额调整（带 adjust 标志）
  addRecord({ type: 'income', amount: 500, categoryId: 'adjust_i', accountId: 'a', date: '2024-05-03', adjust: true })
  // 历史污染数据：分类仍是 adjust_e，但 adjust 标志已丢失（旧版导入曾产生）
  addRecord({ type: 'expense', amount: 300, categoryId: 'adjust_e', accountId: 'a', date: '2024-05-04' })
  // 期初余额（带 carryover 标志）
  addRecord({ type: 'income', amount: 400, categoryId: 'carryover_i', accountId: 'a', date: '2024-01-01', carryover: true })

  ok('monthSummary 收入=200（不含余额调整/期初）', monthSummary.value.income === 200)
  ok('monthSummary 支出=100（不含污染的分类预算调整）', monthSummary.value.expense === 100)
  ok('isNonCountable 识别 adjust 标志', isNonCountable({ adjust: true }) === true)
  ok('isNonCountable 识别 carryover 标志', isNonCountable({ carryover: true }) === true)
  ok('isNonCountable 按分类 id 兜底 adjust_e', isNonCountable({ categoryId: 'adjust_e' }) === true)
  ok('isNonCountable 按分类 id 兜底 carryover_i', isNonCountable({ categoryId: 'carryover_i' }) === true)
  ok('isNonCountable 不误判普通支出', isNonCountable({ type: 'expense', categoryId: 'food' }) === false)
  ok('isNonCountable 容忍 null', isNonCountable(null) === false)
}

// ---- 多账本（数据独立） ----
console.log('多账本：')
{
  const { addBook, switchBook, renameBook, removeBook, activeBook, activeBookName, bookRecordCount } = ledger
  const mainId = 'main'

  // 默认账本存在，先放两笔流水
  ok('默认账本存在', state.books.some(b => b.id === mainId))
  switchBook(mainId)
  state.accounts = [
    { id: 'a', groupId: 'financial', name: '现金' },
    { id: 'b', groupId: 'financial', name: '银行卡' }
  ]
  state.records = []
  addRecord({ type: 'expense', amount: 11, categoryId: 'food', accountId: 'a', date: '2024-06-01' })
  addRecord({ type: 'income', amount: 100, categoryId: 'salary', accountId: 'b', date: '2024-06-02' })

  // 新建账本 → 自动切换，继承账号与余额，流水为空
  const trip = addBook('旅行账本')
  ok('新建账本后名称正确', activeBookName() === '旅行账本')
  ok('新账本继承账号列表', state.accounts.length === 2 && state.accounts.some(x => x.id === 'a') && state.accounts.some(x => x.id === 'b'))
  ok('新账本继承账户余额', accountBalanceOf('a') === -11 && accountBalanceOf('b') === 100)
  ok('继承余额记为期初余额（不计入流水笔数）', state.records.length === 2 && state.records.every(r => /期初余额/.test(r.note)) && ledger.visibleRecordCount.value === 0 && bookRecordCount(trip.id) === 0)
  ok('新账本预算为空', state.budgets.length === 0)
  addRecord({ type: 'expense', amount: 22, categoryId: 'food', accountId: 'a', date: '2024-06-03' })
  ok('新账本写入一笔后可见笔数=1', ledger.visibleRecordCount.value === 1)

  // 切回默认账本，数据未受影响
  switchBook(mainId)
  ok('切回默认账本金额=11', state.records.length === 2 && state.records.some(r => Math.abs(r.amount - 11) < 0.001))
  ok('默认账本笔数=2', bookRecordCount(mainId) === 2 && ledger.visibleRecordCount.value === 2)

  // 再切到旅行账本，余额继续保留
  switchBook(trip.id)
  ok('切回旅行账本余额=100/-33', accountBalanceOf('b') === 100 && Math.abs(accountBalanceOf('a') - (-33)) < 0.01)
  ok('旅行账本笔数=1', bookRecordCount(trip.id) === 1 && ledger.visibleRecordCount.value === 1)

  // 重命名
  renameBook(trip.id, '出游')
  ok('重命名账本生效', activeBookName() === '出游' && activeBook().id === trip.id)

  // 删除当前账本 → 自动切到另一个，且数据键清理
  removeBook(trip.id)
  ok('删除后不在账本列表', !state.books.some(b => b.id === trip.id))
  ok('删除当前账本后切回默认账本', activeBook().id === mainId)
  ok('已删除账本笔数归零', bookRecordCount(trip.id) === 0)
  ok('默认账本数据未受影响（仍为 11）', state.records.length === 2 && state.records.some(r => Math.abs(r.amount - 11) < 0.001))

  // 至少保留一个账本
  ok('拒绝删除最后一个账本', removeBook(mainId) === false && state.books.length === 1)
}

// ---- 年度结转后「我的」页记录数（剔除封存往年流水） ----
console.log('结转后记录数统计：')
{
  const { addBook, switchBook, removeBook, bookRecordCount, visibleRecordCount } = ledger
  state.accounts = [{ id: 'a', groupId: 'financial', name: '现金' }]
  state.records = []
  state.books = [{ id: 'main', name: '我的账本', createdAt: Date.now() }]
  state.activeBookId = 'main'
  addRecord({ type: 'expense', amount: 50, categoryId: 'food', accountId: 'a', date: '2024-03-01' })
  addRecord({ type: 'expense', amount: 20, categoryId: 'food', accountId: 'a', date: '2025-03-01' })
  ok('未结转时可见笔数=2', visibleRecordCount.value === 2)
  const r = carryOver(2025)
  ok('结转至 2025 年成功', r.ok && carryOverYear() === 2025)
  ok('结转后可见笔数只算本年度流水（=1）', visibleRecordCount.value === 1)
  ok('账本列表笔数同样剔除封存（=1）', bookRecordCount('main') === 1)
  undoCarryOver()
  ok('撤销结转后可见笔数恢复为 2', visibleRecordCount.value === 2)
}

// ---- 周期记账（自动记账） ----
console.log('周期记账：')
{
  const { addRecurring, removeRecurring, updateRecurring, toggleRecurring, runRecurring, nextRunDate, recurringDesc, addBook, switchBook, removeBook } = ledger
  const fmt = ledger.fmtDate, td = ledger.today

  // 干净环境
  state.accounts = [{ id: 'a', groupId: 'financial', name: '现金' }]
  state.records = []
  state.recurring = []

  // —— 日期推算（有 lastRun 时不依赖今天）——
  const r = addRecurring({ name: '房租', type: 'expense', amount: 2000, categoryId: 'housing', accountId: 'a', freq: 'monthly', interval: 1, startDate: '2024-01-15', lastRun: '2024-02-15' })
  ok('monthly 下次=2024-03-15', nextRunDate(r) === '2024-03-15')
  updateRecurring(r.id, { startDate: '2024-01-31', lastRun: '2024-01-31' })
  ok('monthly 月末clamp 下次=2024-02-29（闰年）', nextRunDate(r) === '2024-02-29')
  updateRecurring(r.id, { freq: 'yearly', startDate: '2024-02-29', lastRun: '2024-02-29' })
  ok('yearly 闰日 下次=2025-02-28', nextRunDate(r) === '2025-02-28')
  updateRecurring(r.id, { freq: 'weekly', interval: 1, startDate: '2024-01-01', lastRun: '2024-01-01' })
  ok('weekly 下次=2024-01-08', nextRunDate(r) === '2024-01-08')
  updateRecurring(r.id, { freq: 'monthly', interval: 2, startDate: '2024-01-10', lastRun: '2024-01-10' })
  ok('monthly 间隔2 下次=2024-03-10', nextRunDate(r) === '2024-03-10')
  ok('recurringDesc 含间隔信息', /2/.test(recurringDesc(r)))
  removeRecurring(r.id)

  // —— 执行补记：daily，起始=3天前，首次运行生成到今天 ——
  const d = new Date(); d.setDate(d.getDate() - 3); const start = fmt(d)
  const rDaily = addRecurring({ name: '午餐', type: 'expense', amount: 30, categoryId: 'food', accountId: 'a', freq: 'daily', interval: 1, startDate: start })
  const res1 = runRecurring()
  ok('daily 首次补记 4 笔（含今天）', res1.count === 4)
  ok('生成记录带 recurringId', state.records.filter(x => x.recurringId === rDaily.id).length === 4)
  ok('lastRun 更新为今天', rDaily.lastRun === td())
  // 幂等：再次运行不重复生成
  const res2 = runRecurring()
  ok('重复运行生成 0 笔（幂等）', res2.count === 0)
  ok('仍只有 4 笔', state.records.filter(x => x.recurringId === rDaily.id).length === 4)
  // 停用后 nextRunDate 为空
  toggleRecurring(rDaily.id)
  ok('停用后 nextRunDate 为空', nextRunDate(rDaily) === '')
  toggleRecurring(rDaily.id)

  // 转账规则同账户 → 拒绝生成
  const rBad = addRecurring({ name: '转账', type: 'transfer', amount: 50, fromAccountId: 'a', toAccountId: 'a', freq: 'daily', startDate: start, lastRun: start })
  const res3 = runRecurring()
  ok('转账同账户不生成', res3.count === 0)
  removeRecurring(rBad.id)
  removeRecurring(rDaily.id)

  // —— 账本隔离 ——
  state.recurring = []
  addRecurring({ name: '默认账本规则', type: 'expense', amount: 10, categoryId: 'food', accountId: 'a', freq: 'monthly', startDate: '2024-01-01' })
  ok('默认账本有 1 条规则', state.recurring.length === 1)
  const nb = addBook('规则隔离账本')
  ok('新账本规则为空', state.recurring.length === 0)
  switchBook('main')
  ok('切回默认账本规则仍在', state.recurring.length === 1 && state.recurring[0].name === '默认账本规则')
  removeBook(nb.id)
  state.recurring = []

  // —— 每个工作日（含法定节假日/调休）——
  const { isWorkday } = await import('../src/data/holidays.js')
  // 跳过春节假期：lastRun=1/27，1/28-2/4 放假，节后首个工作日 2/5
  const rWd = addRecurring({ name: '工作日', type: 'expense', amount: 10, categoryId: 'food', accountId: 'a', freq: 'workday', interval: 1, startDate: '2025-01-24', lastRun: '2025-01-27' })
  ok('workday 跳过春节假期→下次 2025-02-05', nextRunDate(rWd) === '2025-02-05')
  // 调休上班的周末算工作日：1/26 周日调休上班
  updateRecurring(rWd.id, { startDate: '2025-01-25', lastRun: '2025-01-24' })
  ok('workday 认调休上班日→下次 2025-01-26（周日上班）', nextRunDate(rWd) === '2025-01-26')
  // 普通周末跳过
  updateRecurring(rWd.id, { startDate: '2025-01-02', lastRun: '2025-01-02' })
  ok('workday 跳过周末→下次 2025-01-03（周五）', nextRunDate(rWd) === '2025-01-03')
  // interval=2：每 2 个工作日一次
  updateRecurring(rWd.id, { interval: 2, startDate: '2025-01-02', lastRun: '2025-01-02' })
  ok('workday 每2个工作日→下次 2025-01-06', nextRunDate(rWd) === '2025-01-06')
  // 跨年无数据年份（2028）降级为仅按周一至周五
  updateRecurring(rWd.id, { interval: 1, startDate: '2028-01-03', lastRun: '2028-01-03' })
  ok('workday 无数据年份兜底→下次 2028-01-04（周二）', nextRunDate(rWd) === '2028-01-04')
  ok('节假日数据模块：放假日不为工作日', isWorkday('2025-01-29') === false)
  ok('节假日数据模块：调休日算工作日', isWorkday('2025-01-26') === true)
  // runRecurring 对 workday：补记的记录日期都必须是工作日，且幂等
  updateRecurring(rWd.id, { startDate: '2025-01-02', lastRun: '' })
  state.records = []
  const wdRun = runRecurring()
  const wdRecs = state.records.filter(x => x.recurringId === rWd.id)
  ok('workday 补记生成了流水', wdRecs.length > 0)
  ok('workday 补记日期全部是工作日', wdRecs.every(x => isWorkday(x.date)))
  ok('workday 重复运行幂等（第二次 0 笔）', runRecurring().count === 0)
  removeRecurring(rWd.id)
  state.recurring = []
  state.records = []
}

// ---- 图表点击详情：按月份 / 收支类型 / 分类筛选 ----
console.log('图表详情：')
{
  const { openChartDetail, closeChartDetail, chartDetailGroups, chartDetailSummary } = ledger
  state.records = [
    { id: 'g1', type: 'expense', amount: 100, categoryId: 'food', accountId: 'a', note: '午餐', date: '2026-05-03', createdAt: 1 },
    { id: 'g2', type: 'expense', amount: 50,  categoryId: 'food', accountId: 'a', note: '晚餐', date: '2026-05-05', createdAt: 2 },
    { id: 'g3', type: 'expense', amount: 200, categoryId: 'transport', accountId: 'a', note: '', date: '2026-05-06', createdAt: 3 },
    { id: 'g4', type: 'income',  amount: 1000, categoryId: 'salary', accountId: 'a', note: '工资', date: '2026-05-10', createdAt: 4 },
    { id: 'g5', type: 'expense', amount: 999, categoryId: 'food', accountId: 'a', note: '上月', date: '2026-04-30', createdAt: 5 },
    { id: 'g6', type: 'expense', amount: 300, categoryId: 'adjust_e', accountId: 'a', note: '调整', date: '2026-05-07', adjust: true, createdAt: 6 },
    { id: 'g7', type: 'transfer', amount: 400, fromAccountId: 'a', toAccountId: 'b', note: '', date: '2026-05-08', createdAt: 7 }
  ]

  openChartDetail({ type: 'expense', month: '2026-05', categoryId: 'food' })
  ok('详情按分类筛选：2 笔', chartDetailGroups.value.length === 2)
  ok('详情合计金额=150', chartDetailSummary.value.amount === 150)
  ok('详情笔数=2', chartDetailSummary.value.count === 2)
  ok('详情不含其他月份', chartDetailGroups.value.every(g => g.date.startsWith('2026-05')))
  ok('详情不含转账', chartDetailGroups.value.every(g => g.items.every(r => r.type !== 'transfer')))
  ok('详情不含余额调整', chartDetailGroups.value.every(g => g.items.every(r => !r.adjust)))

  openChartDetail({ type: 'expense', month: '2026-05' })
  ok('整月支出合计=350', chartDetailSummary.value.amount === 350)
  ok('整月支出排除余额调整 300', !chartDetailGroups.value.some(g => g.items.some(r => r.amount === 300)))

  openChartDetail({ type: 'income', month: '2026-05' })
  ok('整月收入合计=1000', chartDetailSummary.value.amount === 1000)

  openChartDetail({ type: 'bad', month: '2026-05' })
  ok('非法收支类型被拒绝（保留原筛选）', state.chartDetail.type === 'income')
  openChartDetail({ type: 'expense', month: 'bad' })
  ok('非法月份被拒绝', state.chartDetail.type === 'income')

  closeChartDetail()
  ok('关闭详情后无筛选、无流水', state.chartDetail === null && chartDetailGroups.value.length === 0)
  state.records = []
}

// ---- 账户明细（点击账户查看消费明细）----
console.log('账户明细：')
{
  const { openAccountDetail, closeAccountDetail, accountDetailGroups, accountDetailSummary, accountDetailAccount } = ledger
  state.records = [
    { id: 'a1', type: 'expense', amount: 35, categoryId: 'food', accountId: 'a', note: '午餐', date: '2026-06-03', time: '12:00:00', createdAt: 1 },
    { id: 'a2', type: 'income', amount: 500, categoryId: 'salary', accountId: 'a', note: '工资', date: '2026-06-05', time: '09:00:00', createdAt: 2 },
    { id: 'a3', type: 'expense', amount: 88, categoryId: 'food', accountId: 'b', note: '其他账户', date: '2026-06-04', createdAt: 3 },
    { id: 'a4', type: 'transfer', amount: 100, fromAccountId: 'a', toAccountId: 'b', note: '', date: '2026-06-06', createdAt: 4 },
    { id: 'a5', type: 'expense', amount: 20, categoryId: 'adjust_e', accountId: 'a', note: '调整', date: '2026-06-07', adjust: true, createdAt: 5 },
    { id: 'a6', type: 'expense', amount: 999, categoryId: 'food', accountId: 'a', note: '已封存', date: '2024-01-01', createdAt: 6 },
    { id: 'a7', type: 'expense', amount: 5, categoryId: 'carryover_e', accountId: 'a', note: '期初', date: '2026-01-01', carryover: true, createdAt: 7 }
  ]

  openAccountDetail('a')
  ok('打开账户明细', !!accountDetailAccount.value && accountDetailAccount.value.id === 'a')
  const items = accountDetailGroups.value.flatMap(g => g.items)
  ok('账户明细只含该账户流水（含转账/调整/期初）', items.length === 5 &&
    items.every(r => r.type === 'transfer' ? (r.fromAccountId === 'a' || r.toAccountId === 'a') : r.accountId === 'a'))
  ok('账户明细排除其他账户流水', !items.some(r => r.id === 'a3'))
  ok('账户明细排除已封存往年流水', !items.some(r => r.id === 'a6'))
  ok('账户明细含期初余额记录', items.some(r => r.id === 'a7'))
  ok('账户明细按日倒序分组', accountDetailGroups.value.length === 5 && accountDetailGroups.value[0].date > accountDetailGroups.value[4].date)
  ok('账户明细汇总笔数=5', accountDetailSummary.value.count === 5)
  ok('账户明细汇总收入=500（不含转账/调整）', accountDetailSummary.value.income === 500)
  ok('账户明细汇总支出=35（不含转账/调整/期初）', accountDetailSummary.value.expense === 35)
  ok('账户明细余额与账户余额一致（340）', accountDetailSummary.value.balance === 340)
  openAccountDetail('nope')
  ok('不存在的账户不打开', state.accountDetail.accountId === 'a')
  closeAccountDetail()
  ok('关闭账户明细', state.accountDetail === null && accountDetailGroups.value.length === 0)
  state.records = []
}

// ---- 冷启动恢复（防止 state 初始化期 TDZ 导致 localStorage 数据读不回）----
// 这是本 bug 的回归测试：RECURRING_FREQS 曾因声明在 state 之后，冷启动时访问触发 TDZ，
// 被 loadRecurring 的 try/catch 吞掉后返回空数组，导致规则"消失"（数据其实还在 localStorage）。
// 必须用独立子进程测试：主进程里 ledger 模块已加载且 watcher 仍在跑，
// 直接动态 import 会被旧 watcher 在 await 让出时把旧 state 写回 localStorage，污染 seed。
console.log('冷启动恢复：')
{
  const { execFileSync } = await import('node:child_process')
  const script = `
    const s = new Map()
    s.set('xwj_recurring_v1', JSON.stringify([{id:'rc_cold',name:'冷启动房租',type:'expense',amount:888,categoryId:'housing',accountId:'a',freq:'monthly',interval:1,startDate:'2024-01-05',lastRun:'',enabled:true,createdAt:1}]))
    s.set('xwj_budgets_v1', JSON.stringify([{id:'bg_cold',categoryId:null,amount:1500,createdAt:1}]))
    s.set('xwj_books_v1', JSON.stringify([{id:'main',name:'我的账本',createdAt:1}]))
    s.set('xwj_active_book_v1', 'main')
    globalThis.localStorage = { getItem:k=>s.has(k)?s.get(k):null, setItem:(k,v)=>s.set(k,v), removeItem:k=>s.delete(k) }
    import('./src/store/ledger.js').then(m => {
      console.log(JSON.stringify({
        rec: m.state.recurring.map(r=>({name:r.name,amount:r.amount})),
        bud: m.state.budgets.map(b=>b.amount),
        books: m.state.books.map(b=>b.name)
      }))
    }).catch(e=>{ console.log('ERR:'+e.message) })
  `
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: process.cwd(), encoding: 'utf8' })
  const cold = JSON.parse(out.trim())
  ok('冷启动恢复周期规则（不丢失/不误判）', cold.rec.length === 1 && cold.rec[0].name === '冷启动房租' && cold.rec[0].amount === 888)
  ok('冷启动恢复预算', cold.bud.length === 1 && cold.bud[0] === 1500)
  ok('冷启动恢复账本列表', cold.books.length === 1 && cold.books[0] === '我的账本')
}

console.log('应用自更新：')
{
  const { compareVersions, checkUpdate, UPDATE_APK_URL, VERSION_JSON_URL } = await import('../src/utils/updater.js')
  ok('版本比较：补丁位升级', compareVersions('1.24.1', '1.24.0') === 1)
  ok('版本比较：次版本升级', compareVersions('1.25.0', '1.24.9') === 1)
  ok('版本比较：相同版本', compareVersions('1.24.0', '1.24.0') === 0)
  ok('版本比较：本地更高', compareVersions('1.24.0', '1.25.0') === -1)
  ok('更新地址指向下载站安装版 APK', UPDATE_APK_URL === 'https://adca3517fe8576b56.app.workbuddy.host/xiaowang-jizhang.apk?sharecode=OFMM663SCK')

  const jsonFetch = async (url) => {
    if (url === VERSION_JSON_URL) {
      return { ok: true, json: async () => ({ version: '9.9.9', size: 3184453, apkUrl: UPDATE_APK_URL, notes: '测试版本' }) }
    }
    throw new Error('unexpected URL')
  }
  const u1 = await checkUpdate('1.24.0', jsonFetch)
  ok('version.json 检测到新版本', u1.hasUpdate && u1.version === '9.9.9' && u1.size === 3184453)
  ok('新版本下载地址为下载站 APK', u1.apkUrl === UPDATE_APK_URL)
  const u2 = await checkUpdate('9.9.9', jsonFetch)
  ok('已是最新版本时不提示更新', !u2.hasUpdate && u2.checked)

  const fallbackFetch = async (url) => {
    if (url === VERSION_JSON_URL) return { ok: false }
    return { ok: true, text: async () => '<html>小王记账-v1.99.0.apk</html>' }
  }
  const u3 = await checkUpdate('1.24.0', fallbackFetch)
  ok('version.json 缺失时回退解析下载站首页版本', u3.hasUpdate && u3.version === '1.99.0' && u3.apkUrl === UPDATE_APK_URL)

  const u4 = await checkUpdate('1.24.0', async () => { throw new Error('offline') })
  ok('离线时静默返回无更新', !u4.hasUpdate && !u4.checked)
}

console.log('更新地址自动同步：')
{
  const { createRequire } = await import('node:module')
  const req = createRequire(import.meta.url)
  const { resolveUpdateConfig, syncUpdaterFile } = req('../scripts/update-config.cjs')
  const fs = await import('node:fs')

  const def = resolveUpdateConfig('')
  ok('默认配置指向下载站 APK', def.apkUrl === 'https://adca3517fe8576b56.app.workbuddy.host/xiaowang-jizhang.apk?sharecode=OFMM663SCK')

  const parsed = resolveUpdateConfig('npm notice\n{"shareLink":"https://newhost.app.workbuddy.host/?sharecode=NEW123","verified":true}')
  ok('发布结果解析新站点地址', parsed.siteBase === 'https://newhost.app.workbuddy.host/' && parsed.sharecode === 'NEW123')
  ok('解析出新的 APK 地址', parsed.apkUrl === 'https://newhost.app.workbuddy.host/xiaowang-jizhang.apk?sharecode=NEW123')

  const tmp = `/tmp/updater-sync-test-${Date.now()}.js`
  fs.writeFileSync(tmp, fs.readFileSync('src/utils/updater.js', 'utf8'))
  syncUpdaterFile(tmp, parsed)
  const s = fs.readFileSync(tmp, 'utf8')
  ok('同步写入 sharecode', s.includes("export const UPDATE_SHARECODE = 'NEW123'"))
  ok('同步写入站点地址', s.includes("export const UPDATE_SITE_URL = 'https://newhost.app.workbuddy.host/'"))
  ok('APK 地址随常量自动派生', s.includes('`${UPDATE_SITE_URL}xiaowang-jizhang.apk?sharecode=${UPDATE_SHARECODE}`'))
  fs.unlinkSync(tmp)
}

console.log(`\n全部通过：${pass} 项断言`)
