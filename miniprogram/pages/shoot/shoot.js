const config = require('../../config.js')
const film = require('../../utils/film.js')
const access = require('../../utils/access.js')
const vintageVoice = require('../../utils/vintageVoice.js')

const LONG_EDGE = config.FILM_LONG_EDGE || 1600
const MAX_RECORD_SECONDS = 20
const MIN_PUBLISH_INTERVAL_MS = 6000
const RECORD_FORMAT_KEY = 'yume_recorder_format_v2'
const RECORD_START_FALLBACK_MS = 700
const SCENES = {
  outdoor: {
    key: 'outdoor',
    styleKey: 'yumeDay',
    revealReady: false,
    label: '室外',
    filmName: 'YUME COLOR 400',
  },
  indoor: {
    key: 'indoor',
    styleKey: 'yumeNight',
    label: '室内',
    filmName: 'YUME COLOR 800',
  },
}

function formatTime(seconds) {
  const s = Math.max(0, Math.round(seconds || 0))
  return '00:' + String(s).padStart(2, '0')
}

Page({
  data: {
    phase: 'camera',
    sceneKey: 'outdoor',
    sceneLabel: '室外',
    filmName: 'YUME COLOR 400',
    styleKey: 'yumeDay',
    revealReady: false,

    // 镜头：默认后置，可在取景页一键切换前/后摄像头。
    cameraPosition: 'back',

    canvasW: 0,
    canvasH: 0,
    displayW: 0,
    displayH: 0,

    originalPath: '',
    resultPath: '',
    thumbPath: '',
    capturing: false,
    devMsg: '',
    timeoutHint: '',

    // 语音：idle | arming | recording | processing | recorded
    recordState: 'idle',
    recordSeconds: 0,
    recordTimeText: '00:00',
    audioPath: '',
    rawAudioPath: '',
    audioDuration: 0,
    audioDurationText: '00:00',
    audioPlaying: false,
    recordError: '',

    // shared album upload
    uploadState: 'idle', // idle | uploading | done | error
    uploadProgress: 0,
    uploadText: '',
    uploadedMomentId: '',
  },

  onLoad(options) {
    const sceneKey = (options && options.scene) || 'outdoor'
    if (!access.requireAccess('/pages/shoot/shoot?scene=' + encodeURIComponent(sceneKey))) return
    const scene = SCENES[sceneKey] || SCENES.outdoor
    this.setData({
      sceneKey: scene.key,
      sceneLabel: scene.label,
      filmName: scene.filmName,
      styleKey: scene.styleKey,
    })
    wx.setNavigationBarTitle({ title: scene.label + ' · ' + scene.filmName })
    this.cameraCtx = wx.createCameraContext()
    this.screenW = wx.getSystemInfoSync().windowWidth

    // 录音与播放只初始化一次。
    this.recorderManager = wx.getRecorderManager()
    this.audioCtx = null
    this.playbackStage = ''
    this.recordFormatAttempt = ''
    this.recordFallbackTried = false
    this.recordPermissionGranted = null
    try { this.preferredRecordFormat = wx.getStorageSync(RECORD_FORMAT_KEY) || '' } catch (e) { this.preferredRecordFormat = '' }

    // 页面打开时提前读取一次权限状态。用户真正点击录音时，如果已经授权，
    // 不再重复走 getSetting，减少按钮到录音启动之间的等待。
    wx.getSetting({
      success: res => {
        const v = res.authSetting['scope.record']
        this.recordPermissionGranted = v === true ? true : v === false ? false : null
      },
      fail: () => { this.recordPermissionGranted = null },
    })

    this.recorderManager.onStart(() => {
      if (this.recordStartGuard) { clearTimeout(this.recordStartGuard); this.recordStartGuard = null }
      this.recordStartedAt = Date.now()
      try {
        if (this.recordFormatAttempt) {
          this.preferredRecordFormat = this.recordFormatAttempt
          wx.setStorageSync(RECORD_FORMAT_KEY, this.recordFormatAttempt)
        }
      } catch (e) {}
      this.clearRecordTimer()
      this.recordTimer = setInterval(() => {
        const seconds = Math.min(
          MAX_RECORD_SECONDS,
          Math.floor((Date.now() - this.recordStartedAt) / 1000)
        )
        this.setData({
          recordSeconds: seconds,
          recordTimeText: formatTime(seconds),
        })
      }, 500)

      this.setData({
        recordState: 'recording',
        recordSeconds: 0,
        recordTimeText: '00:00',
        audioPath: '',
        rawAudioPath: '',
        audioDuration: 0,
        audioDurationText: '00:00',
        audioPlaying: false,
      })
    })

    this.recorderManager.onStop(res => {
      this.clearRecordTimer()

      if (this.discardRecordingOnStop) {
        this.discardRecordingOnStop = false
        return
      }

      const duration = Math.max(
        1,
        Math.min(MAX_RECORD_SECONDS, Math.round((res.duration || 0) / 1000) || this.data.recordSeconds)
      )

      if (!res.tempFilePath) {
        this.setData({ recordState: 'idle', recordTimeText: '00:00' })
        wx.showToast({ title: '录音失败，请再试一次', icon: 'none' })
        return
      }

      console.log('[voice] recorded', {
        duration,
        tempFilePath: res.tempFilePath,
        fileSize: res.fileSize,
      })

      // 先把录音从临时目录保存到小程序 USER_DATA_PATH。
      // 这样不仅当前页面能稳定播放，退出页面后文件也不会立刻丢失。
      this.persistRecording(res.tempFilePath, duration)
    })

    this.recorderManager.onError(err => {
      console.error('[voice] recorder error', err, 'format=', this.recordFormatAttempt)
      if (this.recordStartGuard) { clearTimeout(this.recordStartGuard); this.recordStartGuard = null }
      this.clearRecordTimer()

      // 某些 iOS/微信版本对 WAV 录制兼容性不稳定。
      // 如果 WAV 连 onStart 都没进，自动退回 AAC，保证婚礼现场一定能录下来。
      if (this.data.recordState !== 'recording' && this.recordFormatAttempt === 'wav' && !this.recordFallbackTried) {
        this.recordFallbackTried = true
        this.setData({ recordState: 'arming', recordTimeText: '00:00', recordError: '' })
        setTimeout(() => this.startRecording('aac'), 50)
        return
      }

      this.setData({ recordState: 'idle', recordTimeText: '00:00', recordError: (err && err.errMsg) || '录音失败' })
      wx.showToast({ title: '录音失败，请检查麦克风权限', icon: 'none' })
    })

    // 播放器不在 onLoad 提前创建。录音结束后再按需创建，iOS 更稳定。
  },

  onUnload() {
    this.clearTimeoutTimer()
    this.clearRecordTimer()

    if (this.data.recordState === 'recording' && this.recorderManager) {
      this.discardRecordingOnStop = true
      try { this.recorderManager.stop() } catch (e) {}
    }

    this.stopAudio()
  },

  clearTimeoutTimer() {
    if (this.timeoutTimer) {
      clearTimeout(this.timeoutTimer)
      this.timeoutTimer = null
    }
  },

  clearRecordTimer() {
    if (this.recordTimer) {
      clearInterval(this.recordTimer)
      this.recordTimer = null
    }
  },

  // ---------- 镜头切换 ----------
  onFlipCamera() {
    if (this.data.phase !== 'camera' || this.data.capturing) return

    const next = this.data.cameraPosition === 'back' ? 'front' : 'back'
    this.setData({ cameraPosition: next })
  },

  onShutter() {
    if (this.data.phase !== 'camera' || this.data.capturing) return

    const tShutter = Date.now()
    this.setData({ capturing: true, timeoutHint: '' })

    // 只提示，不销毁 camera。
    this.timeoutTimer = setTimeout(() => {
      this.setData({ timeoutHint: '拍摄时间有点长，请稍候…' })
    }, 5000)

    this.cameraCtx.takePhoto({
      quality: 'high',
      success: res => {
        this.clearTimeoutTimer()
        this.captureMs = Date.now() - tShutter
        this.setData({
          phase: 'developing',
          capturing: false,
          originalPath: res.tempImagePath,
          timeoutHint: '',
          devMsg: '正在显影…',
        })
        this.startProcessTimeout()
        this.develop(res.tempImagePath, tShutter)
      },
      fail: err => {
        this.clearTimeoutTimer()
        console.error('[camera] takePhoto failed', err)
        this.setData({ capturing: false, timeoutHint: '' })
        wx.showToast({ title: '拍摄失败，请再试一次', icon: 'none' })
      },
    })
  },

  startProcessTimeout() {
    this.clearTimeoutTimer()
    this.timeoutTimer = setTimeout(() => {
      this.setData({ timeoutHint: '显影时间比预期长，可以返回重拍。' })
    }, 8000)
  },

  develop(tempPath, tStart) {
    wx.getImageInfo({
      src: tempPath,
      success: info => {
        const ratio = Math.min(LONG_EDGE / Math.max(info.width, info.height), 1)
        const w = Math.round(info.width * ratio)
        const h = Math.round(info.height * ratio)
        const dw = this.screenW
        const dh = Math.round((h / w) * dw)
        this.setData(
          { canvasW: w, canvasH: h, displayW: dw, displayH: dh },
          () => setTimeout(() => this.drawAndProcess(tempPath, w, h, tStart), 35)
        )
      },
      fail: err => {
        console.error('[camera] getImageInfo failed', err)
        this.clearTimeoutTimer()
        this.setData({ timeoutHint: '读取照片失败，请返回重拍。' })
      },
    })
  },

  drawAndProcess(tempPath, w, h, tStart) {
    wx.createSelectorQuery()
      .in(this)
      .select('#filmCanvas')
      .fields({ node: true, size: true })
      .exec(res => {
        if (!res[0] || !res[0].node) {
          this.clearTimeoutTimer()
          this.setData({ timeoutHint: '显影失败，请返回重拍。' })
          return
        }

        const canvas = res[0].node
        const ctx = canvas.getContext('2d')
        canvas.width = w
        canvas.height = h

        const img = canvas.createImage()
        img.onload = () => {
          // 极速显影：原图只绘制一次，不再做整张 JS 逐像素扫描。
          const tDraw = Date.now()
          let f
          try {
            f = film.drawFilm(ctx, img, w, h, this.data.styleKey)
          } catch (err) {
            console.error('[camera] drawFilm failed', err)
            // 极端兼容兜底：直接输出高清原图，也不要让宾客一直等。
            try {
              ctx.clearRect(0, 0, w, h)
              ctx.drawImage(img, 0, 0, w, h)
              f = { soft:0, pixels:0, vignette:0, total:0, nativeFilter:false }
            } catch (fallbackErr) {
              this.clearTimeoutTimer()
              this.setData({ timeoutHint: '显影失败，请返回重拍。' })
              return
            }
          }
          const drawMs = Date.now() - tDraw

          const tExport = Date.now()
          wx.canvasToTempFilePath({
            canvas,
            fileType: 'jpg',
            quality: 0.92,
            destWidth: w,
            destHeight: h,
            success: r => {
              // 成片一导出就立刻结束“显影中”，不要再等缩略图。
              const resultPath = r.tempFilePath
              this.finishDevelop(resultPath, '', drawMs, f, tExport, tStart)

              // 缩略图属于相册性能优化，放到结果页出现以后后台生成。
              // 即使这里失败，也不会影响拍照/显影体验；上传时会 fallback 到成片。
              setTimeout(() => {
                const thumbScale = Math.min((config.THUMB_LONG_EDGE || 420) / Math.max(w, h), 1)
                const tw = Math.max(1, Math.round(w * thumbScale))
                const th = Math.max(1, Math.round(h * thumbScale))
                wx.canvasToTempFilePath({
                  canvas,
                  fileType: 'jpg',
                  quality: 0.76,
                  destWidth: tw,
                  destHeight: th,
                  success: tr => {
                    if (this.data.resultPath === resultPath) this.setData({ thumbPath: tr.tempFilePath })
                  },
                  fail: err => console.warn('[camera] background thumbnail failed', err),
                })
              }, 60)
            },
            fail: err => {
              console.error('[camera] export failed', err)
              this.clearTimeoutTimer()
              this.setData({ timeoutHint: '导出成片失败，请返回重拍。' })
            },
          })
        }

        img.onerror = e => {
          console.error('[camera] image load failed', e)
          this.clearTimeoutTimer()
          this.setData({ timeoutHint: '照片解码失败，请返回重拍。' })
        }
        img.src = tempPath
      })
  },

  finishDevelop(resultPath, thumbPath, drawMs, f, tExport, tStart) {
    const exportMs = Date.now() - tExport
    const total = Date.now() - tStart
    this.clearTimeoutTimer()
    console.log("[camera] developed", {
      scene: this.data.sceneKey,
      style: this.data.styleKey,
      original: "quality=high",
      filmLongEdge: LONG_EDGE,
      capture: this.captureMs || 0,
      draw: drawMs,
      pixels: f.pixels,
      export: exportMs,
      total,
    })
    this.setData({
      phase: "result",
      resultPath,
      thumbPath,
      timeoutHint: "",
      revealReady: true,
    })
  },

  // ---------- 语音 ----------
  onRecordTap() {
    if (this.data.recordState === 'recording') {
      this.stopRecording()
      return
    }
    if (this.data.recordState === 'arming' || this.data.recordState === 'processing' || this.data.recordState === 'recorded') return

    // 立刻给用户反馈，不让按钮看起来像没按到。
    this.setData({ recordError: '', recordState: 'arming', recordTimeText: '00:00' })
    this.ensureRecordPermission(() => this.startRecording())
  },

  ensureRecordPermission(next) {
    if (this.recordPermissionGranted === true) {
      next()
      return
    }

    wx.getSetting({
      success: res => {
        const granted = res.authSetting['scope.record']
        if (granted === true) {
          this.recordPermissionGranted = true
          next()
          return
        }

        if (granted === false) {
          this.recordPermissionGranted = false
          this.setData({ recordState: 'idle', recordError: '麦克风权限已被关闭' })
          wx.showModal({
            title: '需要麦克风权限',
            content: '请在小程序设置里打开麦克风权限。',
            confirmText: '去设置',
            success: modalRes => {
              if (!modalRes.confirm) return
              wx.openSetting({
                success: settingRes => {
                  if (settingRes.authSetting['scope.record']) {
                    this.recordPermissionGranted = true
                    this.setData({ recordError: '' })
                    next()
                  }
                },
              })
            },
          })
          return
        }

        wx.authorize({
          scope: 'scope.record',
          success: () => {
            this.recordPermissionGranted = true
            this.setData({ recordError: '' })
            next()
          },
          fail: err => {
            console.error('[voice] scope.record authorize failed', err)
            const msg = (err && err.errMsg) || '麦克风授权失败'
            this.recordPermissionGranted = false
            this.setData({ recordState: 'idle', recordError: msg })
            wx.showModal({
              title: '需要麦克风权限',
              content: msg,
              showCancel: false,
            })
          },
        })
      },
      fail: err => {
        console.error('[voice] getSetting failed', err)
        this.setData({ recordState: 'idle', recordError: (err && err.errMsg) || '读取麦克风权限失败' })
      },
    })
  },

  startRecording(preferredFormat) {
    if (!this.recorderManager || this.data.recordState === 'recording' || this.data.recordState === 'processing') return
    this.stopAudio()
    this.setData({ recordError: '', recordState: 'arming', recordTimeText: '00:00' })

    // 优先使用这台手机上次成功启动的格式。第一次仍尝试 WAV；如果设备
    // 不喜欢 WAV，700ms 内就自动退回 AAC，并把 AAC 记住，下次直接秒开。
    const format = preferredFormat || this.preferredRecordFormat || 'wav'
    if (!preferredFormat) this.recordFallbackTried = false
    this.recordFormatAttempt = format

    try {
      this.recordStartGuard = setTimeout(() => {
        if (this.data.recordState !== 'recording') {
          if (format === 'wav' && !this.recordFallbackTried) {
            this.recordFallbackTried = true
            console.warn('[voice] WAV start timeout, retrying AAC')
            try { this.recorderManager.stop() } catch (e) {}
            setTimeout(() => this.startRecording('aac'), 50)
            return
          }
          const msg = '录音没有启动，请检查麦克风权限'
          this.setData({ recordState: 'idle', recordError: msg })
          console.error('[voice] start timeout')
          wx.showToast({ title: '录音没有启动', icon: 'none' })
        }
      }, RECORD_START_FALLBACK_MS)

      // 16 kHz 语音录音使用 48 kbps，避免 16 kHz + 128 kbps 的非法参数组合。
      // 优先 WAV 以便本地做老留声机人声处理；不兼容时自动退回 AAC。
      this.recorderManager.start({
        duration: MAX_RECORD_SECONDS * 1000,
        sampleRate: 16000,
        numberOfChannels: 1,
        encodeBitRate: 48000,
        format,
        audioSource: 'auto',
      })
    } catch (err) {
      console.error('[voice] start failed', err, 'format=', format)
      if (format === 'wav' && !this.recordFallbackTried) {
        this.recordFallbackTried = true
        setTimeout(() => this.startRecording('aac'), 50)
        return
      }
      this.setData({ recordState: 'idle' })
      wx.showToast({ title: '无法开始录音', icon: 'none' })
    }
  },

  stopRecording() {
    if (!this.recorderManager || this.data.recordState !== 'recording') return
    try { this.recorderManager.stop() } catch (err) {
      console.error('[voice] stop failed', err)
    }
  },

  persistRecording(tempFilePath, duration) {
    const format = this.recordFormatAttempt || 'wav'
    const ext = format === 'aac' ? 'aac' : 'wav'
    const rawPath = `${wx.env.USER_DATA_PATH}/yume_voice_clean_${Date.now()}.${ext}`
    const fs = wx.getFileSystemManager()

    fs.saveFile({
      tempFilePath,
      filePath: rawPath,
      success: res => {
        const cleanPath = res.savedFilePath || rawPath
        console.log('[voice] clean recording saved', cleanPath, 'format=', format)
        if (format === 'wav') {
          this.processVintageRecording(cleanPath, duration)
        } else {
          // AAC 是兼容兜底：优先保证宾客留言不丢失。
          this.setRecordedVoice(cleanPath, duration, cleanPath)
        }
      },
      fail: err => {
        console.warn('[voice] clean save failed, using temp file', err)
        if (format === 'wav') {
          this.processVintageRecording(tempFilePath, duration)
        } else {
          this.setRecordedVoice(tempFilePath, duration, tempFilePath)
        }
      },
    })
  },

  processVintageRecording(cleanPath, duration) {
    const processedPath = `${wx.env.USER_DATA_PATH}/yume_voice_shellac_${Date.now()}.wav`
    this.setData({
      recordState: 'processing',
      rawAudioPath: cleanPath,
      recordTimeText: formatTime(duration),
      audioPlaying: false,
      recordError: '',
    })

    const t0 = Date.now()
    vintageVoice.processFile(cleanPath, processedPath)
      .then(path => {
        console.log('[voice] shellac processed', Date.now() - t0, 'ms', path)
        this.setRecordedVoice(path, duration, cleanPath)
      })
      .catch(err => {
        // If a specific device returns a non-PCM WAV, never lose the message:
        // fall back to the clean voice and surface a quiet warning in console.
        console.warn('[voice] vintage processing failed, using clean voice', err)
        this.setRecordedVoice(cleanPath, duration, cleanPath)
      })
  },

  setRecordedVoice(path, duration, rawPath) {
    this.setData({
      recordState: 'recorded',
      audioPath: path,
      rawAudioPath: rawPath || '',
      audioDuration: duration,
      audioDurationText: formatTime(duration),
      recordTimeText: formatTime(duration),
      audioPlaying: false,
    })
  },

  createPlaybackContext() {
    if (this.audioCtx) {
      try { this.audioCtx.destroy() } catch (e) {}
      this.audioCtx = null
    }

    const ctx = wx.createInnerAudioContext()
    ctx.autoplay = false
    ctx.loop = false
    ctx.volume = 1

    ctx.onPlay(() => {
      this.playbackStage = 'voice'
      this.setData({ audioPlaying: true })
    })
    ctx.onPause(() => {
      this.playbackStage = 'voice-paused'
      this.setData({ audioPlaying: false })
    })
    ctx.onStop(() => this.setData({ audioPlaying: false }))
    ctx.onEnded(() => {
      this.playbackStage = ''
      this.setData({ audioPlaying: false })
    })
    ctx.onError(err => {
      console.error('[voice] playback error', err, 'src=', this.data.audioPath)
      this.playbackStage = ''
      this.setData({ audioPlaying: false })
      wx.showToast({ title: '播放失败，请重录', icon: 'none' })
    })

    this.audioCtx = ctx
    return ctx
  },

  onPlayVoice() {
    const path = this.data.audioPath
    if (!path) {
      wx.showToast({ title: '还没有录音', icon: 'none' })
      return
    }

    if (this.playbackStage === 'voice-paused' && this.audioCtx) {
      this.audioCtx.play()
      return
    }
    if (this.data.audioPlaying) {
      this.stopAudio()
      return
    }

    const start = () => {
      const ctx = this.createPlaybackContext()
      ctx.src = path
      ctx.autoplay = true
    }

    if (wx.setInnerAudioOption) {
      wx.setInnerAudioOption({
        obeyMuteSwitch: false,
        speakerOn: true,
        mixWithOther: false,
        success: start,
        fail: err => {
          console.warn('[voice] setInnerAudioOption failed', err)
          start()
        },
      })
    } else start()
  },

  onReRecord() {
    this.stopAudio()
    this.setData({
      recordState: 'idle',
      recordSeconds: 0,
      recordTimeText: '00:00',
      audioPath: '',
      rawAudioPath: '',
      audioDuration: 0,
      audioDurationText: '00:00',
      audioPlaying: false,
    }, () => this.ensureRecordPermission(() => this.startRecording()))
  },

  stopAudio() {
    this.playbackStage = ''
    if (this.audioCtx) {
      try { this.audioCtx.stop() } catch (e) {}
      try { this.audioCtx.destroy() } catch (e) {}
      this.audioCtx = null
    }
    this.setData({ audioPlaying: false })
  },

  resetRecording() {
    this.clearRecordTimer()
    this.stopAudio()

    if (this.data.recordState === 'recording' && this.recorderManager) {
      this.discardRecordingOnStop = true
      try { this.recorderManager.stop() } catch (e) {}
    }

    this.setData({
      recordState: 'idle',
      recordSeconds: 0,
      recordTimeText: '00:00',
      audioPath: '',
      rawAudioPath: '',
      audioDuration: 0,
      audioDurationText: '00:00',
      audioPlaying: false,
      recordError: '',
    })
  },

  onRetake() {
    this.clearTimeoutTimer()
    this.resetRecording()
    this.setData({
      phase: 'camera',
      resultPath: '',
      thumbPath: '',
      originalPath: '',
      timeoutHint: '',
      capturing: false,
      uploadState: 'idle',
      uploadProgress: 0,
      uploadText: '',
      uploadedMomentId: '',
      revealReady: false,
    }, () => {
      this.cameraCtx = wx.createCameraContext()
    })
  },

  onChangeScene() {
    if (this.data.recordState === 'arming' || this.data.recordState === 'recording' || this.data.recordState === 'processing') {
      wx.showToast({ title: this.data.recordState === 'arming' ? '录音正在启动，请稍候' : this.data.recordState === 'recording' ? '请先结束录音' : '正在压制声音，请稍候', icon: 'none' })
      return
    }
    wx.navigateBack({ delta: 1 })
  },

  // ---------- shared album ----------
  cloudUpload(localPath, cloudPath, label, progressBase, progressSpan) {
    return new Promise((resolve, reject) => {
      if (!localPath) { resolve(''); return }
      const task = wx.cloud.uploadFile({
        cloudPath,
        filePath: localPath,
        success: res => resolve(res.fileID),
        fail: reject,
      })
      if (task && task.onProgressUpdate) {
        task.onProgressUpdate(p => {
          const progress = Math.min(96, Math.round(progressBase + p.progress * progressSpan / 100))
          this.setData({ uploadProgress: progress, uploadText: label })
        })
      }
    })
  },

  makeCloudPath(kind, ext) {
    const now = new Date()
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const d = String(now.getDate()).padStart(2, '0')
    const random = Math.random().toString(36).slice(2, 9)
    return `${config.EVENT_ID}/${y}${m}${d}/${kind}_${Date.now()}_${random}.${ext}`
  },

  onPublishMoment() {
    if (this.data.uploadState === 'uploading') return
    if (!this.data.resultPath) return
    if (!wx.cloud || !wx.cloud.database) {
      wx.showModal({
        title: '还没有开启云开发',
        content: '请先在微信开发者工具中开通云开发，再创建 moments 集合。',
        showCancel: false,
      })
      return
    }

    const lastPublishAt = wx.getStorageSync('yume_last_publish_at') || 0
    if (Date.now() - lastPublishAt < MIN_PUBLISH_INTERVAL_MS) {
      wx.showToast({ title: '稍等几秒再上传', icon: 'none' })
      return
    }

    this.stopAudio()
    this.setData({ uploadState: 'uploading', uploadProgress: 2, uploadText: '正在保存这一刻…' })

    const photoCloudPath = this.makeCloudPath('photo', 'jpg')
    const thumbCloudPath = this.makeCloudPath('thumb', 'jpg')
    const audioCloudPath = this.data.audioPath ? this.makeCloudPath('voice', 'wav') : ''

    let photoFileID = ''
    let thumbFileID = ''
    let audioFileID = ''

    this.cloudUpload(this.data.resultPath, photoCloudPath, '正在保存照片…', 2, 45)
      .then(id => {
        photoFileID = id
        return this.cloudUpload(this.data.thumbPath || this.data.resultPath, thumbCloudPath, '正在生成相册预览…', 47, 16)
      })
      .then(id => {
        thumbFileID = id
        if (!this.data.audioPath) return ''
        return this.cloudUpload(this.data.audioPath, audioCloudPath, '正在保存这一刻的声音…', 63, 25)
      })
      .then(id => {
        audioFileID = id
        this.setData({ uploadProgress: 94, uploadText: '正在放进 shared album…' })
        const db = wx.cloud.database()
        return db.collection('moments').add({
          data: {
            eventId: config.EVENT_ID,
            status: 'active',
            scene: this.data.sceneKey,
            film: this.data.filmName,
            cameraPosition: this.data.cameraPosition,
            photoFileID,
            thumbFileID,
            originalFileID: '',
            audioFileID,
            audioDuration: audioFileID ? this.data.audioDuration : 0,
            audioStyle: audioFileID ? 'shellac-v1' : '',
            createdAt: db.serverDate(),
            version: 4,
          },
        })
      })
      .then(res => {
        const id = res._id || ''
        try {
          wx.setStorageSync('yume_last_publish_at', Date.now())
          const key = config.OWNED_MOMENTS_KEY || 'yume_owned_moments_v1'
          const owned = wx.getStorageSync(key) || []
          const nextOwned = Array.isArray(owned) ? owned.slice(-199) : []
          if (id && nextOwned.indexOf(id) < 0) nextOwned.push(id)
          wx.setStorageSync(key, nextOwned)
        } catch (e) {}
        this.setData({
          uploadState: 'done',
          uploadProgress: 100,
          uploadText: '已经放进 shared album',
          uploadedMomentId: id,
        })
        wx.showToast({ title: '已经放进 shared album' })

        // 原始高清照片是可选备份，而且不阻塞宾客完成上传。
        // 拍摄本身从始至终都是 quality: high；这里仅决定是否另外上传那份原始文件。
        if (config.BACKUP_ORIGINAL && this.data.originalPath && id) {
          const originalCloudPath = this.makeCloudPath('original', 'jpg')
          this.cloudUpload(this.data.originalPath, originalCloudPath, '后台备份原图…', 100, 0)
            .then(originalFileID => wx.cloud.database().collection('moments').doc(id).update({ data: { originalFileID } }))
            .then(() => console.log('[upload] original backed up'))
            .catch(err => console.warn('[upload] optional original backup failed', err))
        }
      })
      .catch(err => {
        console.error('[upload] publish failed', err)
        this.setData({ uploadState: 'error', uploadText: '保存失败，可以再试一次' })
        wx.showModal({
          title: '没有保存成功',
          content: (err && err.errMsg) || (err && err.message) || '请检查网络、云开发环境和 moments 集合权限。',
          showCancel: false,
        })
      })
  },

  onOpenUploadedMoment() {
    if (!this.data.uploadedMomentId) return
    wx.navigateTo({
      url: '/pages/moment/moment?id=' + encodeURIComponent(this.data.uploadedMomentId),
    })
  },

  onSave() {
    if (!this.data.resultPath) return
    wx.saveImageToPhotosAlbum({
      filePath: this.data.resultPath,
      success: () => wx.showToast({ title: '照片已保存' }),
      fail: () => wx.showToast({ title: '未保存', icon: 'none' }),
    })
  },

  onCameraError(e) {
    console.error('[camera] error', e.detail)
    wx.showModal({
      title: '相机无法启动',
      content: '请确认相机权限，并用真机预览测试。',
      showCancel: false,
    })
  },
})
