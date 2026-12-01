const config = require('./config.js')

App({
  globalData: {
    cloudReady: false,
    cloudError: '',
  },

  onLaunch() {
    if (!wx.cloud) {
      this.globalData.cloudError = '当前基础库不支持云开发'
      console.error('[cloud] wx.cloud unavailable')
      return
    }

    try {
      const options = { traceUser: true }
      if (config.CLOUD_ENV) options.env = config.CLOUD_ENV
      wx.cloud.init(options)
      this.globalData.cloudReady = true
      console.log('[cloud] initialized', config.CLOUD_ENV || '(default env)')
    } catch (err) {
      this.globalData.cloudError = (err && err.message) || '云开发初始化失败'
      console.error('[cloud] init failed', err)
    }
  },
})
