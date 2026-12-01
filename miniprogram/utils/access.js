const config = require('../config.js')

function hasAccess() {
  try {
    return wx.getStorageSync(config.ACCESS_STORAGE_KEY) === config.WEDDING_CODE
  } catch (e) {
    return false
  }
}

function saveAccess() {
  try { wx.setStorageSync(config.ACCESS_STORAGE_KEY, config.WEDDING_CODE) } catch (e) {}
}

function clearAccess() {
  try { wx.removeStorageSync(config.ACCESS_STORAGE_KEY) } catch (e) {}
}

function requireAccess(currentPath) {
  if (hasAccess()) return true
  if (currentPath) {
    try { wx.setStorageSync(config.PENDING_PATH_KEY, currentPath) } catch (e) {}
  }
  wx.reLaunch({ url: '/pages/index/index' })
  return false
}

function consumePendingPath() {
  let path = ''
  try {
    path = wx.getStorageSync(config.PENDING_PATH_KEY) || ''
    if (path) wx.removeStorageSync(config.PENDING_PATH_KEY)
  } catch (e) {}
  return path
}

module.exports = { hasAccess, saveAccess, clearAccess, requireAccess, consumePendingPath }
