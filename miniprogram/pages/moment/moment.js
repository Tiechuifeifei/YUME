const config = require('../../config.js')
const access = require('../../utils/access.js')


function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds || 0))
  return '00:' + String(s).padStart(2, '0')
}

Page({
  data: {
    loading: true,
    error: '',
    moment: null,
    audioPlaying: false,
    canDelete: false,
    deleting: false,
  },

  onLoad(options) {
    this.momentId = (options && options.id) || ''
    const path = '/pages/moment/moment?id=' + encodeURIComponent(this.momentId)
    if (!access.requireAccess(path)) return
    this.db = wx.cloud && wx.cloud.database ? wx.cloud.database() : null
    this.playbackStage = ''
    this.loadMoment()
  },

  onUnload() {
    this.stopAllAudio()
  },

  loadMoment() {
    if (!this.db || !this.momentId) {
      this.setData({ loading:false, error:'这一刻暂时打不开' })
      return
    }

    this.db.collection('moments').doc(this.momentId).get()
      .then(res => {
        const m = res.data
        if (!m || m.eventId !== config.EVENT_ID || m.status !== 'active') {
          throw new Error('moment unavailable')
        }
        m.audioDurationText = formatDuration(m.audioDuration)
        const owned = wx.getStorageSync(config.OWNED_MOMENTS_KEY || 'yume_owned_moments_v1') || []
        const canDelete = Array.isArray(owned) && owned.indexOf(this.momentId) >= 0
        this.setData({ loading:false, moment:m, error:'', canDelete })
      })
      .catch(err => {
        console.error('[moment] load failed', err)
        this.setData({ loading:false, error:'这张照片暂时打不开' })
      })
  },

  createAudio() {
    this.destroyAudio()
    const ctx = wx.createInnerAudioContext()
    ctx.autoplay = false
    ctx.loop = false
    ctx.volume = 1
    ctx.onPlay(() => {
      this.playbackStage = 'voice'
      this.setData({ audioPlaying:true })
    })
    ctx.onPause(() => {
      this.playbackStage = 'voice-paused'
      this.setData({ audioPlaying:false })
    })
    ctx.onStop(() => this.setData({ audioPlaying:false }))
    ctx.onEnded(() => {
      this.playbackStage = ''
      this.setData({ audioPlaying:false })
    })
    ctx.onError(err => {
      console.error('[moment] audio error', err)
      this.playbackStage = ''
      this.setData({ audioPlaying:false })
      wx.showToast({ title:'语音播放失败', icon:'none' })
    })
    this.audioCtx = ctx
    return ctx
  },

  destroyAudio() {
    if (!this.audioCtx) return
    try { this.audioCtx.destroy() } catch (e) {}
    this.audioCtx = null
  },

  stopAllAudio() {
    this.playbackStage = ''
    if (this.audioCtx) {
      try { this.audioCtx.stop() } catch (e) {}
      try { this.audioCtx.destroy() } catch (e) {}
      this.audioCtx = null
    }
    this.setData({ audioPlaying:false })
  },

  onPlayVoice() {
    const m = this.data.moment
    if (!m || !m.audioFileID) return

    if (this.playbackStage === 'voice-paused' && this.audioCtx) {
      this.audioCtx.play()
      return
    }
    if (this.data.audioPlaying) {
      this.stopAllAudio()
      return
    }

    const start = () => {
      const ctx = this.createAudio()
      ctx.src = m.audioFileID
      ctx.autoplay = true
    }
    if (wx.setInnerAudioOption) {
      wx.setInnerAudioOption({
        obeyMuteSwitch:false,
        speakerOn:true,
        mixWithOther:false,
        success:start,
        fail:start,
      })
    } else start()
  },

  onSavePhoto() {
    const m = this.data.moment
    if (!m || !m.photoFileID) return
    wx.cloud.downloadFile({ fileID:m.photoFileID })
      .then(res => new Promise((resolve, reject) => {
        wx.saveImageToPhotosAlbum({ filePath:res.tempFilePath, success:resolve, fail:reject })
      }))
      .then(() => wx.showToast({ title:'照片已保存' }))
      .catch(err => {
        console.error('[moment] save failed', err)
        wx.showToast({ title:'保存失败', icon:'none' })
      })
  },

  onDeleteMoment() {
    const m = this.data.moment
    if (!this.data.canDelete || !m || this.data.deleting) return

    wx.showModal({
      title: '删除这一刻？',
      content: '照片和语音会从 shared album 里移除，删除后不能恢复。',
      confirmText: '删除',
      confirmColor: '#9f3f38',
      success: res => {
        if (!res.confirm) return
        this.setData({ deleting: true })

        this.db.collection('moments').doc(this.momentId).remove()
          .then(() => {
            const files = [m.photoFileID, m.thumbFileID, m.audioFileID, m.originalFileID].filter(Boolean)
            if (files.length && wx.cloud && wx.cloud.deleteFile) {
              wx.cloud.deleteFile({ fileList: files }).catch(err => console.warn('[moment] file cleanup failed', err))
            }
            const key = config.OWNED_MOMENTS_KEY || 'yume_owned_moments_v1'
            const owned = wx.getStorageSync(key) || []
            if (Array.isArray(owned)) {
              try { wx.setStorageSync(key, owned.filter(id => id !== this.momentId)) } catch (e) {}
            }
            wx.showToast({ title: '已经删除' })
            setTimeout(() => wx.navigateBack({ delta: 1 }), 500)
          })
          .catch(err => {
            console.error('[moment] delete failed', err)
            this.setData({ deleting: false })
            wx.showModal({
              title: '没有删除成功',
              content: '只有这条内容的创建者可以删除。请稍后再试。',
              showCancel: false,
            })
          })
      },
    })
  },

  onShareAppMessage() {
    const m = this.data.moment
    return {
      title: '婚礼里的这一刻',
      path: '/pages/moment/moment?id=' + encodeURIComponent(this.momentId),
      imageUrl: m && m.photoFileID ? m.photoFileID : undefined,
    }
  },
})
