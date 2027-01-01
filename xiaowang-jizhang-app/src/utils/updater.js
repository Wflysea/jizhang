import { Capacitor, registerPlugin } from '@capacitor/core'

/** 下载站安装版 APK 地址（带访问码，否则会被站点网关 403 拦截） */
export const UPDATE_SHARECODE = 'OFMM663SCK'
export const UPDATE_SITE_URL = 'https://adca3517fe8576b56.app.workbuddy.host/'
export const UPDATE_APK_URL = `${UPDATE_SITE_URL}xiaowang-jizhang.apk?sharecode=${UPDATE_SHARECODE}`
export const VERSION_JSON_URL = `${UPDATE_SITE_URL}version.json?sharecode=${UPDATE_SHARECODE}`

const Updater = registerPlugin('Updater')

/** 语义化版本比较：a>b 返回 1，相等 0，a<b 返回 -1 */
export function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map(n => parseInt(n, 10) || 0)
  const pb = String(b || '0').split('.').map(n => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d > 0 ? 1 : -1
  }
  return 0
}

/**
 * 发起 GET 文本请求。
 * 原生端走插件的 fetchText（HttpURLConnection）：下载站不返回 CORS 响应头，
 * WebView 里直接 fetch 会被浏览器拦截，表现为「无法连接服务器」。
 * Web 端（或测试注入的 fetcher）仍走标准 fetch。失败返回 null。
 */
async function requestText(url, fetcher) {
  if (typeof fetcher === 'function') {
    const r = await fetcher(url, { cache: 'no-store' })
    if (!r || !r.ok) return null
    if (typeof r.text === 'function') return await r.text()
    if (typeof r.json === 'function') return JSON.stringify(await r.json())
    return null
  }
  if (Capacitor.isNativePlatform()) {
    try {
      const r = await Updater.fetchText({ url })
      if (r && r.ok) return r.body || ''
    } catch (e) {
      // 插件不可用（旧安装包 / 注册异常）时退回 WebView fetch，能做多少算多少
    }
  }
  const r = await fetch(url, { cache: 'no-store' })
  if (!r || !r.ok) return null
  if (typeof r.text === 'function') return await r.text()
  if (typeof r.json === 'function') return JSON.stringify(await r.json())
  return null
}

/** 检查下载站是否有新版本；网络失败时返回 checked=false（不抛错） */
export async function checkUpdate(currentVersion, fetcher = null) {
  let remote = null
  let error = ''

  // 1) 读取下载站 version.json
  try {
    const text = await requestText(VERSION_JSON_URL, fetcher)
    if (text) remote = JSON.parse(text)
  } catch (e) {
    error = e && e.message ? e.message : String(e)
  }

  // 2) 兼容旧版下载站（尚无 version.json）：从首页 HTML 解析版本号
  if (!remote || !remote.version) {
    try {
      const html = await requestText(`${UPDATE_SITE_URL}?sharecode=${UPDATE_SHARECODE}`, fetcher)
      if (html) {
        const m = html.match(/小王记账-v(\d+\.\d+\.\d+)\.apk/) || html.match(/小王记账 v(\d+\.\d+\.\d+)/)
        if (m) remote = { version: m[1], apkUrl: UPDATE_APK_URL }
      }
    } catch (e) {
      error = error || (e && e.message ? e.message : String(e))
    }
  }

  if (!remote || !remote.version) {
    return { hasUpdate: false, checked: false, currentVersion, error }
  }
  return {
    hasUpdate: compareVersions(remote.version, currentVersion) > 0,
    checked: true,
    currentVersion,
    version: remote.version,
    apkUrl: remote.apkUrl || UPDATE_APK_URL,
    size: Number(remote.size) || 0,
    notes: remote.notes || '',
    publishedAt: remote.publishedAt || '',
    error: ''
  }
}

/** 执行更新：原生走应用内下载 + 系统安装器；Web 直接触发下载站 APK 下载 */
export async function runUpdate(apkUrl = UPDATE_APK_URL, onProgress = () => {}) {
  if (!Capacitor.isNativePlatform()) {
    const a = document.createElement('a')
    a.href = apkUrl
    a.download = ''
    document.body.appendChild(a)
    a.click()
    a.remove()
    return { installed: false, msg: '已开始下载，安装完成后打开即可使用新版本' }
  }

  // 注意：不能先尝试安装旧安装包。
  // 之前下载目录里可能残留上一版 APK（如上一次升级留下的旧包），
  // 直接 install() 会把旧版本再装一遍。这里始终重新下载，download() 会先清理旧包。
  // 仅在「已下载完成但缺安装权限」的场景由「立即安装」调用 installDownloaded()。
  const { downloadId } = await Updater.download({ url: apkUrl })
  return await new Promise((resolve, reject) => {
    let ticks = 0
    const timer = setInterval(async () => {
      ticks++
      try {
        const st = await Updater.getDownloadStatus({ downloadId })
        onProgress(st)
        if (st.status === 1) {
          clearInterval(timer)
          try {
            await Updater.install()
            resolve({ installed: true })
          } catch (err) {
            resolve({ installed: false, needPermission: true, msg: err.message || String(err) })
          }
        } else if (st.status === 2 || st.status === 3 || ticks > 600) {
          clearInterval(timer)
          reject(new Error(`下载失败${st.error ? '：' + st.error : '，请检查网络后重试'}`))
        }
      } catch (err) {
        clearInterval(timer)
        reject(err)
      }
    }, 700)
  })
}

/** 仅安装已下载好的安装包（用于权限开启后的「立即安装」） */
export async function installDownloaded() {
  await Updater.install()
  return { installed: true }
}
