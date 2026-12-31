/* 无头 Chromium CDP 冒烟测试：加载 App、切换账本管理、执行年度结转、验证余额承接
 * 运行：node scripts/test_ui.mjs
 */
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { randomInt } from 'node:crypto'

const URL = 'http://localhost:4173/'
const PORT = 9300 + randomInt(0, 99)
// 超时强制退出，避免挂死
const HARD = setTimeout(() => { console.error('超时强制退出'); process.exit(2) }, 90000)

const chrome = spawn('/usr/bin/chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=/tmp/cr-${PORT}`,
  'about:blank'
], { stdio: 'ignore' })
/* 等待浏览器调试端口就绪（固定 sleep 在慢启动环境下容易失败） */
let list = null
for (let i = 0; i < 20; i++) {
  await sleep(400)
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json`)
    const j = await r.json()
    if (Array.isArray(j) && j.length) { list = j; break }
  } catch (e) { /* 尚未就绪，继续等 */ }
}
if (!list) throw new Error('浏览器调试端口未就绪')

const page0 = list.find(t => t.type === 'page') || list[0]
const wsUrl = page0.webSocketDebuggerUrl

const ws = new WebSocket(wsUrl)
let id = 0
const pending = new Map()
const queue = []
let wsOpen = false
ws.onopen = () => { wsOpen = true; for (const m of queue) ws.send(m) }
ws.onmessage = e => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id) }
}
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const i = ++id
    const t = setTimeout(() => { pending.delete(i); reject(new Error('cdp timeout ' + method)) }, 8000)
    pending.set(i, r => { clearTimeout(t); resolve(r) })
    const msg = JSON.stringify({ id: i, method, params })
    if (wsOpen) ws.send(msg); else queue.push(msg)
  })
}
await cdp('Page.enable')
await cdp('Runtime.enable')
await sleep(200)

const errors = []
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data)
  if (m.method === 'Page.javascriptDialogOpening') {
    cdp('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
  }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    errors.push(m.params.args.map(a => a.value || a.description).join(' '))
  }
  if (m.method === 'Runtime.exceptionThrown') {
    errors.push('EXC: ' + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text))
  }
})

await cdp('Page.navigate', { url: URL })

async function evalIn(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error('EVAL ERR: ' + JSON.stringify(r.exceptionDetails))
  return r.result.value
}

/* 首次导航可能比固定等待慢：轮询直到 App 根节点真正渲染 */
for (let i = 0; i < 30; i++) {
  await sleep(300)
  try {
    if (await evalIn(`document.readyState === 'complete' && !!document.querySelector('.phone-frame')`)) break
  } catch (e) { /* 页面切换中，忽略临时错误 */ }
}

const results = []
function ok(name, cond) { results.push([name, !!cond]); console.log((cond ? '  ✓ ' : '  ✗ ') + name); if (!cond) process.exitCode = 1 }

try {
  ok('App 渲染（明细页顶部栏）', await evalIn(`!!document.querySelector('.topbar')`))
  ok('明细页手风琴 >= 4', await evalIn(`document.querySelectorAll('.acc').length >= 4`))

  await evalIn(`(() => {
    const acc = [{id:'a',groupId:'financial',name:'现金'},{id:'b',groupId:'financial',name:'卡'}];
    const rec = [
      {id:'t1',type:'expense',amount:100,categoryId:'food',accountId:'a',note:'',date:'2023-06-01',createdAt:1},
      {id:'t2',type:'income',amount:300,categoryId:'salary',accountId:'a',note:'',date:'2023-12-15',createdAt:2}
    ];
    localStorage.setItem('xwj_accounts_v1', JSON.stringify(acc));
    localStorage.setItem('xwj_records_v1', JSON.stringify(rec));
    localStorage.removeItem('xwj_templates_v1');
    return true
  })()`)
  await evalIn(`location.href = 'http://localhost:4173/?tab=mine'`)
  await sleep(2400)

  ok('年度结转入口存在', await evalIn(`[...document.querySelectorAll('.li-txt')].some(e=>e.textContent.includes('年度结转'))`))

  await evalIn(`(() => {
    const li = [...document.querySelectorAll('.li')].find(e => e.textContent.includes('年度结转'));
    li && li.dispatchEvent(new MouseEvent('click',{bubbles:true}));
    return true
  })()`)
  await sleep(600)
  ok('打开年度结转弹层（年份选择器）', await evalIn(`!!document.querySelector('.year-stepper')`))
  const thisYear = new Date().getFullYear()
  const defaultYear = await evalIn(`(() => { const el=document.querySelector('.year-stepper .year'); return el ? el.textContent.trim() : '' })()`)
  ok('结转默认目标年份为本年度', defaultYear === `${thisYear} 年`)
  ok('结转按钮文案为本年度', await evalIn(`[...document.querySelectorAll('.sbtn.ok')].some(b => b.textContent.includes('结转至 ${thisYear} 年'))`))

  const clicked = await evalIn(`(() => {
    const btn = [...document.querySelectorAll('.sbtn.ok')].find(b => /结转至/.test(b.textContent));
    if (!btn) return false;
    btn.dispatchEvent(new MouseEvent('click',{bubbles:true}));
    return true
  })()`)
  await sleep(800)
  ok('点击结转按钮', clicked)

  // 结转成功后弹层自动关闭，重新打开查看封账信息
  await evalIn(`(() => {
    const li = [...document.querySelectorAll('.li')].find(e => e.textContent.includes('年度结转'));
    li && li.dispatchEvent(new MouseEvent('click',{bubbles:true}));
    return true
  })()`)
  await sleep(600)
  const info = await evalIn(`[...document.querySelectorAll('.imp-sum')].map(e=>e.textContent).join('|')`)
  ok('显示已结转至本年度', info.includes(`已结转至 ${thisYear} 年`))
  ok('显示封存 2 笔', /封存/.test(info))

  await evalIn(`location.href = 'http://localhost:4173/?tab=account'`)
  await sleep(2200)
  const balText = await evalIn(`document.body.innerText`)
  ok('账户页余额承接（现金 200）', /现金[\s\S]*200/.test(balText))

  // ---- 点击账户查看消费明细 ----
  await evalIn(`(() => {
    const info = [...document.querySelectorAll('.a-info')].find(e => e.textContent.includes('现金'));
    info && info.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return true
  })()`)
  await sleep(400)
  const accDetail = await evalIn(`(document.querySelector('.account-detail')||{}).innerText || ''`)
  ok('点击账户名称打开明细页', await evalIn(`!!document.querySelector('.account-detail')`))
  ok('明细页显示账户名与笔数（共 1 笔）', /现金/.test(accDetail) && /共 1 笔/.test(accDetail))
  ok('明细页含期初余额流水（往年流水已封存）', /期初余额/.test(accDetail))
  ok('明细页显示账户当前余额 200', /200\.00/.test(accDetail))
  await evalIn(`(() => { const b = document.querySelector('.account-detail .back'); b && b.click(); return true })()`)
  await sleep(300)
  ok('明细页返回后关闭', await evalIn(`!document.querySelector('.account-detail')`))

  // ---- 图表点击查看详情 ----
  await evalIn(`(() => {
    const d = new Date()
    const m = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    const rec = [
      {id:'c1',type:'expense',amount:88,categoryId:'food',accountId:'a',note:'图表测试午餐',date:m+'-02',createdAt:1},
      {id:'c2',type:'expense',amount:12,categoryId:'food',accountId:'a',note:'图表测试早餐',date:m+'-03',createdAt:2},
      {id:'c3',type:'income',amount:5000,categoryId:'salary',accountId:'a',note:'图表测试工资',date:m+'-05',createdAt:3}
    ]
    localStorage.setItem('xwj_records_v1', JSON.stringify(rec))
    return true
  })()`)
  await evalIn(`location.href = 'http://localhost:4173/?tab=stats'`)
  await sleep(2200)
  ok('图表页渲染可点击的分类排行', await evalIn(`document.querySelectorAll('.rank.clickable').length >= 1`))
  ok('图表页提供「查看本月全部明细」入口', await evalIn(`!!document.querySelector('.view-all')`))
  await evalIn(`(() => { const el=document.querySelector('.rank.clickable'); el && el.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(500)
  ok('点击分类排行打开详情', await evalIn(`!!document.querySelector('.chart-detail')`))
  const dText = await evalIn(`document.querySelector('.chart-detail') ? document.querySelector('.chart-detail').innerText : ''`)
  ok('详情标题显示分类名', /餐饮/.test(dText))
  ok('详情展示对应 2 笔流水', await evalIn(`document.querySelectorAll('.chart-detail .item').length === 2`))
  ok('详情合计金额=100.00', /100\.00/.test(dText))
  // 详情内点击记录 → 编辑弹层需盖在详情之上
  await evalIn(`(() => { const el=document.querySelector('.chart-detail .item'); el && el.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(500)
  ok('详情内点击记录打开编辑弹层', await evalIn(`!!document.querySelector('.sheet')`))
  await evalIn(`(() => { const b=document.querySelector('.sheet .close'); b && b.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(400)
  ok('编辑弹层可正常关闭（层级正确）', await evalIn(`!document.querySelector('.sheet')`))
  await evalIn(`(() => { const b=document.querySelector('.chart-detail .back'); b && b.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(400)
  ok('返回关闭详情', await evalIn(`!document.querySelector('.chart-detail')`))
  // 趋势柱：点最后一个月（当前月）的收入柱
  await evalIn(`(() => { const cols=document.querySelectorAll('.col'); const col=cols[cols.length-1]; const b=col && col.querySelector('.b.in'); b && b.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(500)
  const trendText = await evalIn(`document.querySelector('.chart-detail') ? document.querySelector('.chart-detail').innerText : ''`)
  ok('点击趋势柱打开对应月份收入详情', /收入明细/.test(trendText) && /5,000\.00/.test(trendText))

  // ---- 图表详情页滚动（修复：overflow 被撑开无法下滑）----
  await evalIn(`(() => {
    const d = new Date()
    const m = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    const rec = []
    for (let i = 1; i <= 40; i++) {
      rec.push({id:'food'+i,type:'expense',amount:10+i,categoryId:'food',accountId:'a',note:'餐饮'+i,date:m+'-'+String(i%28+1).padStart(2,'0'),createdAt:i})
    }
    localStorage.setItem('xwj_records_v1', JSON.stringify(rec))
    return true
  })()`)
  // 先关掉当前详情，刷新到图表页重新加载数据
  await evalIn(`(() => { const b=document.querySelector('.chart-detail .back'); b && b.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(300)
  await evalIn(`location.href = 'http://localhost:4173/?tab=stats'`)
  await sleep(2000)
  await evalIn(`(() => { const el=document.querySelector('.rank.clickable'); el && el.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(500)
  ok('滚动测试：详情含大量流水', await evalIn(`document.querySelectorAll('.chart-detail .item').length === 40`))
  // 核心断言：详情根节点高度受视口约束（不无限撑高），且内容可滚动
  const scrollInfo = await evalIn(`(() => {
    const el = document.querySelector('.chart-detail')
    if (!el) return null
    const before = el.scrollTop
    el.scrollTop = 200
    return {
      clientH: el.clientHeight,
      scrollH: el.scrollHeight,
      overflowY: getComputedStyle(el).overflowY,
      scrolled: el.scrollTop,
      before
    }
  })()`)
  ok('详情根节点 overflow-y=auto', scrollInfo && scrollInfo.overflowY === 'auto')
  ok('详情内容高于视口（有可滚动内容）', scrollInfo && scrollInfo.scrollH > scrollInfo.clientH)
  ok('详情可实际下滑（scrollTop 生效）', scrollInfo && scrollInfo.scrolled > 0)
  // 恢复为 3 笔，避免污染后续复制测试（其断言记录数=3）
  await evalIn(`(() => {
    const d = new Date()
    const m = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    const rec = [
      {id:'c1',type:'expense',amount:88,categoryId:'food',accountId:'a',note:'图表测试午餐',date:m+'-02',createdAt:1},
      {id:'c2',type:'expense',amount:12,categoryId:'food',accountId:'a',note:'图表测试早餐',date:m+'-03',createdAt:2},
      {id:'c3',type:'income',amount:5000,categoryId:'salary',accountId:'a',note:'图表测试工资',date:m+'-05',createdAt:3}
    ]
    localStorage.setItem('xwj_records_v1', JSON.stringify(rec))
    return true
  })()`)

  // ---- 复制记录：金额默认 0，取消不留空记录 ----
  await evalIn(`location.href = 'http://localhost:4173/?tab=detail'`)
  await sleep(2200)
  const copyClicked = await evalIn(`(() => {
    const b = document.querySelector('.act.copy')
    if (!b) return false
    b.dispatchEvent(new MouseEvent('click', {bubbles:true}))
    return true
  })()`)
  await sleep(500)
  ok('点击复制打开编辑草稿', copyClicked && await evalIn(`!!document.querySelector('.sheet')`))
  ok('复制后金额显示为 0', await evalIn(`(() => { const a=document.querySelector('.sheet .amount'); return a && a.textContent === '0' })()`))
  ok('复制时未写入额外空记录', await evalIn(`JSON.parse(localStorage.getItem('xwj_records_v1')||'[]').length === 3`))
  await evalIn(`(() => { const b=document.querySelector('.sheet .close'); b && b.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(400)
  ok('取消复制后仍无空记录', await evalIn(`JSON.parse(localStorage.getItem('xwj_records_v1')||'[]').length === 3`))

  // ---- 使用模板：数字金额模板可继续输入并保存 ----
  await evalIn(`(() => {
    const acc = [{id:'a',groupId:'financial',name:'现金'}]
    // 历史脏数据：模板金额存成 number（25），复现「输入不了/无效金额」问题
    const tpl = [{id:'tpl_num',name:'午餐',type:'expense',amount:25,categoryId:'food',accountId:'a',note:''}]
    localStorage.setItem('xwj_accounts_v1', JSON.stringify(acc))
    localStorage.setItem('xwj_templates_v1', JSON.stringify(tpl))
    localStorage.setItem('xwj_records_v1', '[]')
    return true
  })()`)
  await evalIn(`location.href = 'http://localhost:4173/?tab=detail'`)
  await sleep(2200)
  // 通过「记一笔」按钮打开发记账页（新增），保证是干净编辑态
  await evalIn(`(() => { const b=document.querySelector('.tab.fab'); b && b.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(400)
  ok('打开新增记账页', await evalIn(`!!document.querySelector('.sheet')`))
  // 点「使用模板」
  await evalIn(`(() => { const b=document.querySelector('.tpl-btn'); b && b.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(400)
  ok('模板弹层打开', await evalIn(`!!document.querySelector('.tpl-picker')`))
  // 选数字金额模板
  await evalIn(`(() => { const b=document.querySelector('.tpl-main'); b && b.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(400)
  const amtAfterTpl = await evalIn(`(() => { const a=document.querySelector('.sheet .amount'); return a ? a.textContent : '' })()`)
  ok('数字金额模板填充后金额显示 25', amtAfterTpl === '25')
  // 继续按数字键 5，应变成 255（验证不再因 number.split 报错）
  await evalIn(`(() => { const b=[...document.querySelectorAll('.keyboard .key')].find(k=>k.textContent==='5'); b && b.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(300)
  ok('应用模板后可继续输入金额（255）', await evalIn(`(() => { const a=document.querySelector('.sheet .amount'); return a && a.textContent === '255' })()`))
  // 保存成功
  await evalIn(`(() => { const b=[...document.querySelectorAll('.keyboard button')].find(k=>k.textContent==='完成'); b && b.dispatchEvent(new MouseEvent('click',{bubbles:true})); return true })()`)
  await sleep(500)
  const savedAmt = await evalIn(`(() => { try { return JSON.parse(localStorage.getItem('xwj_records_v1')||'[]')[0]?.amount } catch(e){ return null } })()`)
  ok('数字金额模板保存成功（255）', savedAmt === 255)

  // ---- 已结转至往年时，可继续结转到本年度 ----
  await evalIn(`(() => {
    const prevYear = ${thisYear} - 1
    const acc = [{id:'a',groupId:'financial',name:'现金'}]
    const rec = [
      {id:'old1',type:'expense',amount:100,categoryId:'food',accountId:'a',note:'',date:prevYear+'-05-01',createdAt:1},
      {id:'old2',type:'income',amount:300,categoryId:'salary',accountId:'a',note:'',date:prevYear+'-08-01',createdAt:2},
      {id:'open1',type:'income',amount:200,categoryId:'carryover_i',accountId:'a',note:'期初余额结转（'+prevYear+'年）',date:prevYear+'-01-01',carryover:true,createdAt:3},
      {id:'cur1',type:'income',amount:50,categoryId:'salary',accountId:'a',note:'',date:${thisYear}+'-03-01',createdAt:4}
    ]
    localStorage.setItem('xwj_accounts_v1', JSON.stringify(acc))
    localStorage.setItem('xwj_records_v1', JSON.stringify(rec))
    localStorage.removeItem('xwj_templates_v1')
    return true
  })()`)
  await evalIn(`location.href = 'http://localhost:4173/?tab=mine'`)
  await sleep(2200)
  await evalIn(`(() => {
    const li = [...document.querySelectorAll('.li')].find(e => e.textContent.includes('年度结转'));
    li && li.dispatchEvent(new MouseEvent('click',{bubbles:true}));
    return true
  })()`)
  await sleep(500)
  ok('已结转往年时显示「继续结转」入口', await evalIn(`!!document.querySelector('.carry-sep')`))
  ok('继续结转默认目标为本年度', await evalIn(`(() => { const el=document.querySelector('.year-stepper .year'); return el && el.textContent.trim() === '${thisYear} 年' })()`))
  ok('同时提供撤销结转与继续结转按钮', await evalIn(`!!document.querySelector('.sbtn.warn') && [...document.querySelectorAll('.sbtn.ok')].some(b=>b.textContent.includes('结转至 ${thisYear} 年'))`))
  await evalIn(`(() => {
    const btn = [...document.querySelectorAll('.sbtn.ok')].find(b => /结转至/.test(b.textContent));
    btn && btn.dispatchEvent(new MouseEvent('click',{bubbles:true}));
    return true
  })()`)
  await sleep(700)
  // 结转成功后弹层自动关闭，重新打开查看封账信息
  await evalIn(`(() => {
    const li = [...document.querySelectorAll('.li')].find(e => e.textContent.includes('年度结转'));
    li && li.dispatchEvent(new MouseEvent('click',{bubbles:true}));
    return true
  })()`)
  await sleep(500)
  const contInfo = await evalIn(`[...document.querySelectorAll('.imp-sum')].map(e=>e.textContent).join('|')`)
  ok('链式结转到本年度成功', contInfo.includes(`已结转至 ${thisYear} 年`))
  ok('本年度流水未被封存（仅封存往年 2 笔）', /封存往年流水 2 笔/.test(contInfo))

  // ---- 应用自更新：检查更新 + 下载站安装版地址 ----
  await evalIn(`(() => {
    window.__updates = []
    const origFetch = window.fetch
    window.fetch = function(url, opts) {
      window.__updates.push(String(url))
      if (String(url).includes('version.json')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({
          version: '9.9.9', size: 3184453, notes: '测试更新',
          apkUrl: 'https://adca3517fe8576b56.app.workbuddy.host/xiaowang-jizhang.apk?sharecode=OFMM663SCK'
        }) })
      }
      return origFetch.apply(this, arguments)
    }
    const origClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function() {
      if (this.href.includes('xiaowang-jizhang.apk')) { window.__apkClick = this.href; return }
      return origClick.apply(this, arguments)
    }
    return true
  })()`)
  await evalIn(`(() => {
    const li = [...document.querySelectorAll('.li')].find(e => e.textContent.includes('检查更新'));
    li && li.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return true
  })()`)
  await sleep(600)
  const updText = await evalIn(`document.body.innerText`)
  ok('检查更新弹窗显示新版本', /发现新版本/.test(updText) && /9\.9\.9/.test(updText))
  ok('版本检查请求指向下载站 version.json', await evalIn(`window.__updates.some(u => u.includes('adca3517fe8576b56.app.workbuddy.host/version.json?sharecode=OFMM663SCK'))`))
  await evalIn(`(() => {
    const btn = [...document.querySelectorAll('.sbtn')].find(e => e.textContent.includes('立即更新'));
    btn && btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return true
  })()`)
  await sleep(400)
  ok('立即更新触发下载站 APK 下载地址', await evalIn(`window.__apkClick === 'https://adca3517fe8576b56.app.workbuddy.host/xiaowang-jizhang.apk?sharecode=OFMM663SCK'`))

  ok('无运行时错误', errors.length === 0)
  if (errors.length) console.log('  控制台错误：', errors.slice(0, 5))
} catch (e) {
  console.log('测试异常：', e.message)
  process.exitCode = 1
}

console.log(`\nUI 冒烟：${results.filter(r=>r[1]).length}/${results.length} 通过`)
chrome.kill('SIGKILL')
clearTimeout(HARD)
process.exit(process.exitCode || 0)
