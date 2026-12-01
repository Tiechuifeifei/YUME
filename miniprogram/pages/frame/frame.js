const film = require('../../utils/film.js')

/**
 * 实时“像素核心”可行性测试。
 * 注意：这里只测 processPixels，不代表完整实时滤镜已经可行；
 * 真正实时预览还要承担 frame -> canvas 重绘和原生 camera 层级成本。
 */
Page({
  data: {
    running: false,
    frames: 0,
    fps: 0,
    avgMs: 0,
    maxMs: 0,
    frameSize: '',
    verdict: '',
  },

  onLoad() {
    this.ctx = wx.createCameraContext()
    this.samples = []
    this.windowStart = 0
    this.windowFrames = 0
  },

  onUnload() { this.stop() },

  toggle() { this.data.running ? this.stop() : this.start() },

  start() {
    this.samples = []
    this.windowStart = Date.now()
    this.windowFrames = 0
    this.setData({ running: true, frames: 0, fps: 0, avgMs: 0, maxMs: 0, verdict: '' })

    this.listener = this.ctx.onCameraFrame(frame => {
      const t0 = Date.now()
      const fake = { data: new Uint8ClampedArray(frame.data) }
      film.processPixels(fake, 'yumeDay', 1)
      const ms = Date.now() - t0

      this.samples.push(ms)
      this.windowFrames++

      const now = Date.now()
      const elapsed = now - this.windowStart
      if (elapsed >= 1000) {
        const arr = this.samples
        if (!arr.length) return

        const sum = arr.reduce((a, b) => a + b, 0)
        const avg = Math.round(sum / arr.length)
        const max = Math.max.apply(null, arr)
        const fps = Math.round(this.windowFrames * 1000 / elapsed)

        this.setData({
          frames: this.data.frames + this.windowFrames,
          fps,
          avgMs: avg,
          maxMs: max,
          frameSize: frame.width + '×' + frame.height,
          verdict: this.judge(avg, fps),
        })

        this.samples = []
        this.windowFrames = 0
        this.windowStart = now
      }
    })

    this.listener.start()
  },

  stop() {
    if (this.listener) {
      this.listener.stop()
      this.listener = null
    }
    this.setData({ running: false })
  },

  judge(avgMs, fps) {
    if (avgMs <= 25 && fps >= 24) return '像素核心够快；但完整实时预览仍需验证 canvas 重绘'
    if (avgMs <= 41 && fps >= 18) return '像素核心勉强；婚礼版仍建议拍完显影'
    return '实时处理不划算；拍完显影更稳'
  },

  onCameraError() {
    wx.showModal({
      title: '相机无法启动',
      content: '开发者工具不支持 onCameraFrame，请用真机预览。',
      showCancel: false,
    })
  },
})
