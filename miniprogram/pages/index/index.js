const config = require('../../config.js')
const access = require('../../utils/access.js')

Page({
  data: {
    unlocked: false,
    codeInput: '',
    codeError: '',
    recentMoments: [],
    recentCount: 0,
    recentLoading: false,
    recentError: '',
  },

  onLoad() {
    this.db = wx.cloud && wx.cloud.database ? wx.cloud.database() : null
    const unlocked = access.hasAccess()
    this.setData({ unlocked })
    if (unlocked) this.afterUnlock()
  },

  onShow() {
    if (this.data.unlocked && this.loadedOnce) this.loadAlbumPreview(true)
  },

  onCodeInput(e) {
    this.setData({ codeInput: (e.detail.value || '').trim(), codeError: '' })
  },

  unlockWedding() {
    if (this.data.codeInput !== config.WEDDING_CODE) {
      this.setData({ codeError: '口令不对，再想想今天的日期？' })
      return
    }
    access.saveAccess()
    this.setData({ unlocked: true, codeError: '' }, () => this.afterUnlock())
  },

  afterUnlock() {
    const pending = access.consumePendingPath()
    if (pending && pending !== '/pages/index/index') {
      setTimeout(() => wx.navigateTo({ url: pending }), 100)
    }
    this.loadAlbumPreview()
  },

  chooseOutdoor() {
    wx.navigateTo({ url: '/pages/shoot/shoot?scene=outdoor' })
  },
  chooseIndoor() {
    wx.navigateTo({ url: '/pages/shoot/shoot?scene=indoor' })
  },
  openGallery() {
    wx.navigateTo({ url: '/pages/gallery/gallery' })
  },
  openMoment(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    wx.navigateTo({ url: '/pages/moment/moment?id=' + encodeURIComponent(id) })
  },

  loadAlbumPreview(silent) {
    if (!this.db) {
      this.setData({ recentLoading: false, recentError: '云开发还没有打开' })
      return Promise.resolve()
    }
    if (!silent) this.setData({ recentLoading: true, recentError: '' })
    const where = { eventId: config.EVENT_ID, status: 'active' }
    const previewP = this.db.collection('moments')
      .where(where)
      .orderBy('createdAt', 'desc')
      .limit(config.HOME_PREVIEW_SIZE || 6)
      .get()
    const countP = this.db.collection('moments').where(where).count()

    return Promise.all([previewP, countP])
      .then(([previewRes, countRes]) => {
        const recentMoments = (previewRes.data || []).map(item => ({
          _id: item._id,
          displayFileID: item.thumbFileID || item.photoFileID,
          hasAudio: !!item.audioFileID,
        }))
        this.loadedOnce = true
        this.setData({
          recentMoments,
          recentCount: (countRes && countRes.total) || recentMoments.length || 0,
          recentLoading: false,
          recentError: '',
        })
      })
      .catch(err => {
        console.error('[home] album preview failed', err)
        this.setData({ recentLoading: false, recentError: '共享相册暂时没打开' })
      })
  },
})
