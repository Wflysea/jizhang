/* 更新地址配置解析与同步
 * 下载站地址与 sharecode 集中在这里维护；发布脚本在构建前把它同步进
 * src/utils/updater.js，发布下载站后再用返回的 shareLink 校正一次，
 * 保证每次发布后 App 内嵌的更新地址与 version.json 都指向当前下载站。
 */
const fs = require('fs')

const DEFAULT_SITE_BASE = 'https://adca3517fe8576b56.app.workbuddy.host/'
const DEFAULT_SHARECODE = 'OFMM663SCK'

/** 从 publish 输出解析站点地址与 sharecode（识别 {"shareLink":"..."} 行） */
function resolveUpdateConfig(publishOut = '') {
  let siteBase = DEFAULT_SITE_BASE
  let sharecode = DEFAULT_SHARECODE
  const line = String(publishOut || '')
    .split(/\r?\n/)
    .reverse()
    .find(l => l.includes('"shareLink"'))
  if (line) {
    try {
      const start = line.indexOf('{')
      const j = JSON.parse(start >= 0 ? line.slice(start) : line.trim())
      if (j.shareLink) {
        const u = new URL(j.shareLink)
        siteBase = `${u.origin}/`
        sharecode = u.searchParams.get('sharecode') || sharecode
      }
    } catch (e) { /* 忽略无法解析的输出 */ }
  }
  return {
    siteBase,
    sharecode,
    apkUrl: `${siteBase}xiaowang-jizhang.apk?sharecode=${sharecode}`,
    versionJsonUrl: `${siteBase}version.json?sharecode=${sharecode}`
  }
}

/** 把最新地址写入 src/utils/updater.js 的常量 */
function syncUpdaterFile(filePath, cfg) {
  let s = fs.readFileSync(filePath, 'utf8')
  s = s.replace(/export const UPDATE_SHARECODE = '[^']*'/, `export const UPDATE_SHARECODE = '${cfg.sharecode}'`)
  s = s.replace(/export const UPDATE_SITE_URL = '[^']*'/, `export const UPDATE_SITE_URL = '${cfg.siteBase}'`)
  fs.writeFileSync(filePath, s)
  return s
}

module.exports = { DEFAULT_SITE_BASE, DEFAULT_SHARECODE, resolveUpdateConfig, syncUpdaterFile }
