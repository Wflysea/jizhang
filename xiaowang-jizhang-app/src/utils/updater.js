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

/** 检查下载站是否有新版本；网络失败时静默返回 hasUpdate=false */
export async function checkUpdate(currentVersion, fetcher = globalThis.fetch) {
  let remote = null
  try {
    const r = await fetcher(VERSION_JSON_URL, { cache: 'no-store' })
    if (r && r.ok) remote = await r.json()
  } catch (e) { /* 网络不可用，静默忽略 */ }

  // 兼容旧版下载站（尚无 version.json）：从首页 HTML 解析版本号
  if (!remote || !remote.version) {
    try {
      const r = await fetcher(`${UPDATE_SITE_URL}?sharecode=${UPDATE_SHARECODE}`, { cache: 'no-store' })
      if (r && r.ok) {
        const html = await r.text()
        const m = html.match(/小王记账-v(\d+\.\d+\.\d+)\.apk/) || html.match(/小王记账 v(\d+\.\d+\.\d+)/)
        if (m) remote = { version: m[1], apkUrl: UPDATE_APK_URL }
      }
    } catch (e) { /* 网络不可用，静默忽略 */ }
  }

  if (!remote || !remote.version) {
    return { hasUpdate: false, checked: false, currentVersion }
  }
  return {
    hasUpdate: compareVersions(remote.version, currentVersion) > 0,
    checked: true,
    currentVersion,
    version: remote.version,
    apkUrl: remote.apkUrl || UPDATE_APK_URL,
    size: Number(remote.size) || 0,
    notes: remote.notes || '',
    publishedAt: remote.publishedAt || ''
  }
}

/** 执行更新：原生走 DownloadManager + 系统安装器；Web 直接触发下载站 APK 下载 */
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

  // 已有下载好的安装包时直接安装（例如用户刚开启「允许安装未知应用」权限后重试）
  try {
    await Updater.install()
    return { installed: true }
  } catch (e) {
    // 无安装包时继续下载；权限被拒时先下载再提示安装
  }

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
          reject(new Error('下载失败，请检查网络后重试'))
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
