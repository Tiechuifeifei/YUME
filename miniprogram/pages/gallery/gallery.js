const config = require('../../config.js')
const access = require('../../utils/access.js')

const PAGE_SIZE = 24

function dateText(value) {
  if (!value) return ''
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

Page({
  data: {
    moments: [],
    loading: true,
    loadingMore: false,
    hasMore: true,
    empty: false,
    error: '',
  },

  onLoad() {
    if (!access.requireAccess('/pages/gallery/gallery')) return
    this.db = wx.cloud && wx.cloud.database ? wx.cloud.database() : null
    this.loadFirstPage()
  },

  onShow() {
    if (this.loadedOnce) this.loadFirstPage(true)
  },

  onPullDownRefresh() {
    this.loadFirstPage(true).finally(() => wx.stopPullDownRefresh())
  },

  loadFirstPage(silent) {
    if (!this.db) {
      const msg = '云开发还没有启用'
      this.setData({ loading: false, empty: true, error: msg })
      return Promise.resolve()
    }

    if (!silent) this.setData({ loading: true, error: '' })

    return this.db.collection('moments')
      .where({ eventId: config.EVENT_ID, status: 'active' })
      .orderBy('createdAt', 'desc')
      .limit(PAGE_SIZE)
      .get()
      .then(res => {
        const moments = (res.data || []).map(item => ({
          ...item,
          timeText: dateText(item.createdAt),
          hasAudio: !!item.audioFileID,
          displayFileID: item.thumbFileID || item.photoFileID,
        }))
        this.loadedOnce = true
        this.setData({
          moments,
          loading: false,
          empty: moments.length === 0,
          hasMore: moments.length === PAGE_SIZE,
          error: '',
        })
      })
      .catch(err => {
        console.error('[gallery] load failed', err)
        this.setData({
          loading: false,
          empty: this.data.moments.length === 0,
          error: '相册暂时打不开，请稍后再试',
        })
      })
  },

  loadMore() {
    if (!this.db || this.data.loadingMore || !this.data.hasMore) return
    const skip = this.data.moments.length
    this.setData({ loadingMore: true })

    this.db.collection('moments')
      .where({ eventId: config.EVENT_ID, status: 'active' })
      .orderBy('createdAt', 'desc')
      .skip(skip)
      .limit(PAGE_SIZE)
      .get()
      .then(res => {
        const more = (res.data || []).map(item => ({
          ...item,
          timeText: dateText(item.createdAt),
          hasAudio: !!item.audioFileID,
          displayFileID: item.thumbFileID || item.photoFileID,
        }))
        this.setData({
          moments: this.data.moments.concat(more),
          loadingMore: false,
          hasMore: more.length === PAGE_SIZE,
        })
      })
      .catch(err => {
        console.error('[gallery] load more failed', err)
        this.setData({ loadingMore: false })
      })
  },

  openMoment(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    wx.navigateTo({ url: '/pages/moment/moment?id=' + encodeURIComponent(id) })
  },

  goCamera() {
    wx.navigateBack({ delta: 1 })
  },
})
