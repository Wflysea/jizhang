/* 浏览器内集成测试：真实 dataIO 导出（含图片 ZIP）↔ 导入 往返
 * 通过 Vite dev server 动态加载 src 模块，调用真实的 exportBackup / parseImportFile。
 * 运行：node scripts/test_export.mjs
 */
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { randomInt } from 'node:crypto'

const PORT = 9400 + randomInt(0, 99)
const HARD = setTimeout(() => { console.error('超时强制退出'); process.exit(2) }, 90000)

const chrome = spawn('/usr/bin/chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=/tmp/cr-${PORT}`,
  'about:blank'
], { stdio: 'ignore' })
/* 慢启动环境下固定等待不稳，轮询直到调试端口就绪 */
let list = null
for (let i = 0; i < 50; i++) {
  await sleep(400)
  try {
    const j = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
    if (Array.isArray(j) && j.length) { list = j; break }
  } catch (e) { /* 尚未就绪 */ }
}
if (!list) throw new Error(`浏览器调试端口未就绪（端口 ${PORT}）`)

const wsUrl = (list.find(t => t.type === 'page') || list[0]).webSocketDebuggerUrl
const ws = new WebSocket(wsUrl)
let id = 0
const pending = new Map(), queue = []
let wsOpen = false
ws.onopen = () => { wsOpen = true; for (const m of queue) ws.send(m) }
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id) } }
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const i = ++id
    const t = setTimeout(() => { pending.delete(i); reject(new Error('cdp timeout ' + method)) }, 8000)
    pending.set(i, r => { clearTimeout(t); resolve(r) })
    const msg = JSON.stringify({ id: i, method, params })
    if (wsOpen) ws.send(msg); else queue.push(msg)
  })
}
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data)
  if (m.method === 'Page.javascriptDialogOpening') cdp('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
})
await cdp('Page.enable'); await cdp('Runtime.enable')

// 自动探测 Vite dev server 端口（优先 5173，被占用时回退到 5174）
let DEV_URL = null
for (const port of [5173, 5174, 5175, 5176]) {
  try {
    const probe = await fetch(`http://localhost:${port}/`, { method: 'GET' })
    if (probe.ok) { DEV_URL = `http://localhost:${port}/`; break }
  } catch (_) { /* 端口未监听，继续 */ }
}
if (!DEV_URL) throw new Error('未找到 Vite dev server，请先启动 npm run dev')
console.log('  使用 dev server：', DEV_URL)
await cdp('Page.navigate', { url: DEV_URL })
await sleep(2500)

async function evalIn(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error('EVAL ERR: ' + JSON.stringify(r.exceptionDetails))
  return r.result.value
}

const results = []
function ok(name, cond) { results.push([name, !!cond]); console.log((cond ? '  ✓ ' : '  ✗ ') + name); if (!cond) process.exitCode = 1 }

try {
  // 在页面内动态加载真实模块（与已加载的 App 共享同一实例），并执行导出↔导入往返
  const ret = await evalIn(`(async () => {
    const ledgerMod = await import('/src/store/ledger.js')
    const dataIOMod = await import('/src/utils/dataIO.js')
    const getCat = (await import('/src/data/categories.js'))
    const { state, accountName, transferText } = ledgerMod

    state.accounts = [{id:'a',groupId:'financial',name:'现金'},{id:'b',groupId:'financial',name:'卡'}]
    // 一张小图（1x1 PNG 的 dataURL）
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    state.records = [
      {id:'r1',type:'expense',amount:88.5,categoryId:'food',accountId:'a',note:'午饭',date:'2024-05-01',createdAt:1,images:[png]},
      {id:'r2',type:'income',amount:200,categoryId:'salary',accountId:'a',note:'工资',date:'2024-05-02',createdAt:2},
      {id:'r3',type:'income',amount:500,categoryId:'adjust_i',accountId:'a',note:'手动调余额',date:'2024-05-03',createdAt:3,adjust:true},
      {id:'r4',type:'expense',amount:300,categoryId:'carryover_e',accountId:'b',note:'期初余额结转',date:'2024-01-01',createdAt:4,carryover:true}
    ]
    state.templates = []
    state.budgets = [
      { id: 'bg1', categoryId: null, amount: 1000, createdAt: 1 },
      { id: 'bg2', categoryId: 'food', amount: 300, createdAt: 1 }
    ]
    state.recurring = [
      { id:'rc1', name:'房租', type:'expense', amount:2000, categoryId:'housing', accountId:'a', note:'', freq:'monthly', interval:1, startDate:'2024-01-05', lastRun:'2024-03-05', enabled:true, createdAt:1 },
      { id:'rc2', name:'工资', type:'income', amount:12000, categoryId:'salary', accountId:'b', note:'', freq:'monthly', interval:1, startDate:'2024-01-10', lastRun:'2024-03-10', enabled:true, createdAt:2 },
      { id:'rc3', name:'工作日午餐', type:'expense', amount:25, categoryId:'food', accountId:'a', note:'', freq:'workday', interval:1, startDate:'2024-01-01', lastRun:'2024-03-05', enabled:true, createdAt:3 }
    ]

    // 与 MineView 真实导出逻辑一致：余额调整/期初余额保留真实类型并打标记，保证回导后仍不计入收支
    const detailRow = (r) => {
      if (r.carryover) return {
        '日期': r.date, '时间': '', '类型': r.type==='income'?'收入':'支出', '分类': '期初余额',
        '金额': r.amount, '账户': accountName(r.accountId), '备注': r.note||'', '结转': '是'
      }
      return {
        '日期': r.date, '时间': '',
        '类型': r.type==='transfer'?'转账':(r.type==='income'?'收入':'支出'),
        '分类': r.type==='transfer'?'转账':(r.adjust?'余额调整':getCat.getCategory(r.type,r.categoryId).name),
        '金额': r.amount, '账户': transferText(r), '备注': r.note||'', '调整': r.adjust?'是':''
      }
    }
    const byCategory = () => []
    const byMonth = () => []

    // 拦截下载，捕获导出的 Blob（含 ZIP 二进制）
    let captured = null
    const orig = URL.createObjectURL
    URL.createObjectURL = (blob) => { captured = blob; return 'blob:captured' }

    const r = await dataIOMod.exportBackup(ledgerMod.accountBalances.value, { detailRow, byCategory, byMonth })
    const fileResult = await r.file
    const bytes = captured ? new Uint8Array(await captured.arrayBuffer()) : null
    URL.createObjectURL = orig

    // 用导出的 ZIP 还原成 File，再导入
    let importResult = null, restoredImages = null, parsedBudgetsDump = null, parsedRecurringDump = null
    if (bytes) {
      const file = new File([bytes], 'x.zip', { type: 'application/zip' })
      const parsed = await dataIOMod.parseImportFile(file)
      parsedBudgetsDump = parsed.budgets.map(b => ({ c: b.categoryId, a: b.amount }))
      parsedRecurringDump = parsed.recurring.map(x => ({ n: x.name, t: x.type, a: x.amount, f: x.freq, acc: x.accountName, cat: x.categoryId, lr: x.lastRun }))
      importResult = { records: parsed.records.length, imageCount: parsed.imageCount, hasImages: !!parsed.images, budgets: parsed.budgets.length, recurring: parsed.recurring.length }
      // 覆盖导入，验证图片回写
      dataIOMod.applyImport(parsed, 'replace')
      const recWithImg = state.records.find(x => x.id === 'r1')
      restoredImages = recWithImg ? (recWithImg.images ? recWithImg.images.length : 0) : -1
    }

    // 预算：导出→导入后是否完整还原
    const budgetsAfter = state.budgets.length
    const hasTotalBg = !!state.budgets.find(b => b.categoryId === null && Math.abs(b.amount - 1000) < 0.001)
    const hasFoodBg = !!state.budgets.find(b => b.categoryId === 'food' && Math.abs(b.amount - 300) < 0.001)
    const budgetsParsed = importResult ? importResult.budgets : 0

    // 周期规则：导出→导入后是否完整还原
    const recurringAfter = state.recurring.length
    const rentRule = state.recurring.find(x => x.name === '房租')
    const salaryRule = state.recurring.find(x => x.name === '工资')
    const workdayRule = state.recurring.find(x => x.name === '工作日午餐')
    const recurringParsed = importResult ? importResult.recurring : 0

    // 余额调整 / 期初余额：导出→导入后是否仍保持「不计入收支」的特殊身份
    const adjRec = state.records.find(x => x.id === 'r3')
    const coRec = state.records.find(x => x.id === 'r4')
    // 全量真实支出（排除余额调整、期初余额、转账），应为 88.5，不得把 300 的期初余额算进去
    let expenseReal = 0
    for (const x of state.records) {
      if (x.type === 'transfer' || x.adjust || x.carryover) continue
      if (x.type === 'expense') expenseReal += x.amount
    }

    return JSON.stringify({
      zipped: r.zipped, images: r.images, name: r.name,
      zipBytes: bytes ? bytes.length : 0,
      importResult, restoredImages, budgetsParsed, budgetsAfter, hasTotalBg, hasFoodBg,
      bgDump: state.budgets.map(b => ({ c: b.categoryId, a: b.amount })),
      pBg: parsedBudgetsDump,
      recurringParsed, recurringAfter,
      rentRule: rentRule ? { t: rentRule.type, a: rentRule.amount, f: rentRule.freq, cat: rentRule.categoryId, acc: rentRule.accountId, lr: rentRule.lastRun } : null,
      salaryRule: salaryRule ? { t: salaryRule.type, a: salaryRule.amount, f: salaryRule.freq, cat: salaryRule.categoryId, acc: salaryRule.accountId } : null,
      workdayRule: workdayRule ? { f: workdayRule.freq, a: workdayRule.amount, acc: workdayRule.accountId } : null,
      pRc: parsedRecurringDump,
      balA: ledgerMod.accountBalanceOf('a'),
      recsAfter: state.records.length,
      adjCat: adjRec ? adjRec.categoryId : null, adjFlag: adjRec ? adjRec.adjust : null,
      coCat: coRec ? coRec.categoryId : null, coFlag: coRec ? coRec.carryover : null,
      expenseReal
    })
  })()`)
  const data = JSON.parse(ret)
  console.log('  导出/导入结果：', JSON.stringify(data))

  // 纯 Excel（不含图片）导出→导入：.xlsx 也是 ZIP 格式，不能被误判为备份包
  const plainRet = await evalIn(`(async () => {
    const ledgerMod = await import('/src/store/ledger.js')
    const dataIOMod = await import('/src/utils/dataIO.js')
    const { state, accountName, transferText } = ledgerMod
    state.accounts = [{id:'a',groupId:'financial',name:'现金'}]
    state.records = [
      {id:'p1',type:'expense',amount:12.5,categoryId:'food',accountId:'a',note:'无图',date:'2025-06-01',createdAt:1}
    ]
    state.budgets = []; state.recurring = []; state.templates = []
    const detailRow = r => ({'日期':r.date,'类型':'支出','分类':'餐饮','金额':r.amount,'账户':'现金','备注':r.note||''})
    let captured = null
    const orig = URL.createObjectURL
    URL.createObjectURL = b => { captured = b; return 'blob:x' }
    const r = await dataIOMod.exportBackup(ledgerMod.accountBalances.value, { detailRow, byCategory:()=>[], byMonth:()=>[] })
    await r.file
    const bytes = captured ? new Uint8Array(await captured.arrayBuffer()) : null
    URL.createObjectURL = orig
    let parsed = null, err = ''
    try { parsed = await dataIOMod.parseImportFile(new File([bytes], 'data.xlsx', {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})) }
    catch(e) { err = e.message }
    return { name: r.name, zipped: r.zipped, err, records: parsed ? parsed.records.length : -1, source: parsed ? parsed.source : '' }
  })()`)
  const plain = typeof plainRet === 'string' ? JSON.parse(plainRet) : plainRet
  ok('无图片时导出为 .xlsx（不打包）', plain.zipped === false && /\.xlsx$/.test(plain.name))
  ok('纯 xlsx 可正常导入（不被误判为 ZIP 备份）', !plain.err && plain.records === 1 && plain.source === 'Excel')

  // 按月导出：只含所选月份，含图片打包 zip，可回导
  const monthRet = await evalIn(`(async () => {
    const ledgerMod = await import('/src/store/ledger.js')
    const dataIOMod = await import('/src/utils/dataIO.js')
    const { state, accountName } = ledgerMod
    state.accounts = [{id:'a',groupId:'financial',name:'现金'}]
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    state.records = [
      {id:'m1',type:'expense',amount:30,categoryId:'food',accountId:'a',note:'五月午饭',date:'2024-05-01',createdAt:1},
      {id:'m2',type:'income',amount:100,categoryId:'salary',accountId:'a',note:'五月工资',date:'2024-05-02',createdAt:2,images:[png]},
      {id:'m3',type:'expense',amount:20,categoryId:'food',accountId:'a',note:'四月',date:'2024-04-10',createdAt:3}
    ]
    const detailRow = r => ({'日期':r.date,'时间':'','类型':r.type==='income'?'收入':'支出','分类':'x','金额':r.amount,'账户':accountName(r.accountId),'备注':r.note||''})
    let seenCat = -1
    const byCategory = (recs=state.records) => { seenCat = recs.length; return [{ '类型':'支出','分类':'餐饮','金额':recs.length,'笔数':recs.length }] }
    const byMonth = (recs=state.records) => [{ '月份':'2024-05','收入':100,'支出':30,'结余':70 }]
    let captured=null; const orig=URL.createObjectURL
    URL.createObjectURL = b => { captured=b; return 'blob:x' }
    const r = await dataIOMod.exportMonth('2024-05', { detailRow, byCategory, byMonth })
    await r.file
    const bytes = captured ? new Uint8Array(await captured.arrayBuffer()) : null
    URL.createObjectURL = orig
    const seenMay = seenCat
    let parsed=null, err=''
    try { parsed = await dataIOMod.parseImportFile(new File([bytes], 'm.zip', {type:'application/zip'})) } catch(e){ err=e.message }
    const dates = parsed ? parsed.records.map(x => x.date) : []
    state.records = [{id:'p1',type:'expense',amount:9,categoryId:'food',accountId:'a',date:'2024-06-05',createdAt:1}]
    let captured2=false; URL.createObjectURL = b => { captured2=true; return 'blob:y' }
    const r2 = await dataIOMod.exportMonth('2024-06', { detailRow, byCategory, byMonth })
    await r2.file
    URL.createObjectURL = orig
    let err2=''
    try { await dataIOMod.exportMonth('2024-01', { detailRow, byCategory, byMonth }) } catch(e){ err2=e.message }
    return { name:r.name, zipped:r.zipped, images:r.images, records:r.records, income:r.income, expense:r.expense,
      seenCat: seenMay, parsedRecords: parsed?parsed.records.length:-1, parsedImages: parsed?parsed.imageCount:-1, err, dates,
      name2:r2.name, zipped2:r2.zipped, captured2, err2 }
  })()`)
  const mon = typeof monthRet === 'string' ? JSON.parse(monthRet) : monthRet

  ok('按月导出文件名带月份', /2024年5月/.test(mon.name))
  ok('按月导出仅统计所选月份（2 笔）', mon.records === 2 && mon.seenCat === 2)
  ok('按月导出收支汇总正确（收 100 / 支 30）', mon.income === 100 && mon.expense === 30)
  ok('按月导出含图片时打包 ZIP（1 张）', mon.zipped === true && mon.images === 1)
  ok('按月导出的文件可正常回导（2 笔且都在 5 月）', !mon.err && mon.parsedRecords === 2 && mon.dates.every(d => d.startsWith('2024-05')))
  ok('按月导出回导识别到图片', mon.parsedImages === 1)
  ok('无图片月份导出为 .xlsx', mon.zipped2 === false && /\.xlsx$/.test(mon.name2) && mon.captured2 === true)
  ok('空月份导出给出明确提示', /没有可导出/.test(mon.err2))

  ok('导出为 ZIP（zipped=true）', data.zipped === true)
  ok('导出包含 1 张图片', data.images === 1)
  ok('ZIP 字节数 > 0', data.zipBytes > 0)
  ok('导入解析到 4 笔流水', data.importResult && data.importResult.records === 4)
  ok('导入识别到图片', data.importResult && data.importResult.imageCount === 1)
  ok('图片成功回写到记录（1 张）', data.restoredImages === 1)
  ok('导入后余额承接正确（200-88.5+500=611.5）', Math.abs(data.balA - 611.5) < 0.001)
  ok('导出解析到 2 条预算', data.budgetsParsed === 2)
  ok('导入后还原 2 条预算', data.budgetsAfter === 2)
  ok('总预算金额还原正确', data.hasTotalBg === true)
  ok('分类预算金额还原正确', data.hasFoodBg === true)
  ok('导出解析到 3 条周期规则', data.recurringParsed === 3)
  ok('导入后还原 3 条周期规则', data.recurringAfter === 3)
  ok('房租规则（支出/分类/账户/频率/上次执行）还原正确', data.rentRule && data.rentRule.t === 'expense' && data.rentRule.f === 'monthly' && data.rentRule.cat === 'housing' && data.rentRule.acc === 'a' && data.rentRule.lr === '2024-03-05')
  ok('工资规则（收入/账户b）还原正确', data.salaryRule && data.salaryRule.t === 'income' && data.salaryRule.acc === 'b')
  ok('工作日规则频率还原为 workday（不被误判为每天）', data.workdayRule && data.workdayRule.f === 'workday' && data.workdayRule.a === 25 && data.workdayRule.acc === 'a')
  ok('导入后还原 4 条流水', data.recsAfter === 4)
  ok('余额调整回导后仍为 adjust 分类', data.adjCat === 'adjust_i' && data.adjFlag === true)
  ok('期初余额回导后仍为 carryover 分类', data.coCat === 'carryover_e' && data.coFlag === true)
  ok('真实支出不含余额调整/期初（=88.5）', Math.abs(data.expenseReal - 88.5) < 0.001)
} catch (e) {
  console.log('测试异常：', e.message)
  process.exitCode = 1
}

console.log(`\n导出/导入集成：${results.filter(r=>r[1]).length}/${results.length} 通过`)
chrome.kill('SIGKILL')
clearTimeout(HARD)
process.exit(process.exitCode || 0)
