/**
 * YUME Wedding Film v2.7.5 — stronger aged Kodak look
 *
 * 目标：
 * - 拍摄预览完全原相机；这里只在拍完后调用。
 * - 做旧感明显：褪色、暖高光、冷/青暗部、轻颗粒、轻漏光、边缘压暗。
 * - 人像仍然讨喜：肤色轻提亮、压泛红，不做人脸识别/磨皮/瘦脸。
 * - 不使用 multiply / canvas self-draw，避免历史横条问题。
 */

const STYLES = {
  yumeDay: {
    name: 'YUME COLOR 400',
    scene: '室外',
    // 更明显的旧彩负：暖、褪色、低饱和、低对比。
    filter: 'brightness(1.055) contrast(0.845) saturate(0.80) sepia(0.22) hue-rotate(-7deg)',
    warmOverlay: 'rgba(255, 220, 166, 0.065)',
    fadeOverlay: 'rgba(235, 223, 197, 0.048)',
    coolShadow: 'rgba(68, 101, 104, 0.050)',
    leakAlpha: 0.085,
    skinLift: 1.070,
    skinAlpha: 0.46,
    redTame: 0.19,
    vignette: 0.105,
    grainAlpha: 0.085,
  },
  yumeNight: {
    name: 'YUME COLOR 800',
    scene: '室内',
    // 室内更像高感光老胶卷：更暖、更褪、更有颗粒。
    filter: 'brightness(1.070) contrast(0.815) saturate(0.76) sepia(0.28) hue-rotate(-10deg)',
    warmOverlay: 'rgba(255, 205, 150, 0.078)',
    fadeOverlay: 'rgba(232, 216, 190, 0.055)',
    coolShadow: 'rgba(58, 88, 94, 0.058)',
    leakAlpha: 0.105,
    skinLift: 1.085,
    skinAlpha: 0.50,
    redTame: 0.25,
    vignette: 0.125,
    grainAlpha: 0.115,
  },
}

function clamp(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v
}

// YCbCr + RGB 双条件，尽量只碰肤色，不碰木头/墙面/婚纱。
function skinConfidence(r, g, b) {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (r < 62 || g < 34 || b < 18 || r <= g || r <= b || max - min < 12) return 0

  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b
  if (cb < 72 || cb > 138 || cr < 128 || cr > 183) return 0

  const cbC = Math.max(0, 1 - Math.abs(cb - 105) / 34)
  const crC = Math.max(0, 1 - Math.abs(cr - 154) / 32)
  return Math.min(1, 0.28 + 0.72 * Math.min(cbC, crC))
}

function addSkinBeautyOverlay(ctx, image, w, h, style) {
  const t0 = Date.now()
  if (!wx.createOffscreenCanvas) return { ok: false, ms: 0 }

  try {
    // 低分辨率做肤色层，速度远快于处理 2048px 全图。
    const longEdge = 560
    const ratio = Math.min(longEdge / Math.max(w, h), 1)
    const sw = Math.max(1, Math.round(w * ratio))
    const sh = Math.max(1, Math.round(h * ratio))

    const small = wx.createOffscreenCanvas({ type: '2d', width: sw, height: sh })
    const sctx = small.getContext('2d')
    sctx.drawImage(image, 0, 0, sw, sh)

    const id = sctx.getImageData(0, 0, sw, sh)
    const d = id.data
    const lift = style.skinLift
    const redTame = style.redTame
    const baseAlpha = style.skinAlpha

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]
      const g = d[i + 1]
      const b = d[i + 2]
      const c = skinConfidence(r, g, b)

      if (c <= 0) {
        d[i + 3] = 0
        continue
      }

      const luma = 0.299 * r + 0.587 * g + 0.114 * b
      const shadowBoost = 1 + (lift - 1) * (1.16 - Math.min(1, luma / 228))

      let nr = r * shadowBoost
      let ng = g * shadowBoost
      let nb = b * shadowBoost

      const redExcess = Math.max(0, nr - (ng * 1.08 + nb * 0.12))
      nr -= redExcess * redTame
      ng += redExcess * redTame * 0.12

      // 奶油一点，但不把人脸做成橙色。
      nr += 3.0
      ng += 1.3
      nb -= 1.8

      d[i] = clamp(nr)
      d[i + 1] = clamp(ng)
      d[i + 2] = clamp(nb)
      d[i + 3] = Math.round(255 * baseAlpha * c)
    }

    sctx.putImageData(id, 0, 0)

    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    ctx.imageSmoothingEnabled = true
    try { ctx.imageSmoothingQuality = 'high' } catch (e) {}
    ctx.drawImage(small, 0, 0, sw, sh, 0, 0, w, h)
    ctx.restore()

    return { ok: true, ms: Date.now() - t0 }
  } catch (e) {
    console.warn('[film] skin overlay unavailable:', e)
    return { ok: false, ms: Date.now() - t0 }
  }
}

function addAgedFilmTexture(ctx, w, h, style) {
  // 1) 整体褪色 + 暖高光。
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = style.fadeOverlay
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = style.warmOverlay
  ctx.fillRect(0, 0, w, h)

  // 2) 暗部轻微偏青，模拟旧胶片 shadow cast。
  const shadow = ctx.createLinearGradient(0, h, w, 0)
  shadow.addColorStop(0, style.coolShadow)
  shadow.addColorStop(0.45, 'rgba(50, 82, 86, 0.015)')
  shadow.addColorStop(1, 'rgba(50, 82, 86, 0)')
  ctx.fillStyle = shadow
  ctx.fillRect(0, 0, w, h)

  // 3) 很轻的暖色漏光，不要像 Instagram 特效。
  const leak = ctx.createRadialGradient(w * 0.08, h * 0.16, 0, w * 0.08, h * 0.16, Math.max(w, h) * 0.55)
  leak.addColorStop(0, `rgba(255, 183, 94, ${style.leakAlpha})`)
  leak.addColorStop(0.42, `rgba(255, 197, 118, ${style.leakAlpha * 0.40})`)
  leak.addColorStop(1, 'rgba(255, 197, 118, 0)')
  ctx.fillStyle = leak
  ctx.fillRect(0, 0, w, h)

  // 4) source-over 暗角。
  const cx = w / 2
  const cy = h / 2
  const outer = Math.sqrt(cx * cx + cy * cy)
  const vig = ctx.createRadialGradient(cx, cy, outer * 0.54, cx, cy, outer)
  vig.addColorStop(0, 'rgba(35, 24, 14, 0)')
  vig.addColorStop(1, `rgba(35, 24, 14, ${style.vignette})`)
  ctx.fillStyle = vig
  ctx.fillRect(0, 0, w, h)
  ctx.restore()
}

function addGrain(ctx, w, h, style) {
  if (!wx.createOffscreenCanvas || style.grainAlpha <= 0) return { ok: false, ms: 0 }
  const t0 = Date.now()
  try {
    // 颗粒只在低分辨率上生成，然后放大；更像胶片颗粒，也更快。
    const longEdge = 320
    const ratio = Math.min(longEdge / Math.max(w, h), 1)
    const gw = Math.max(1, Math.round(w * ratio))
    const gh = Math.max(1, Math.round(h * ratio))
    const grainCanvas = wx.createOffscreenCanvas({ type: '2d', width: gw, height: gh })
    const gctx = grainCanvas.getContext('2d')
    const id = gctx.createImageData(gw, gh)
    const d = id.data

    for (let i = 0; i < d.length; i += 4) {
      // 大部分非常轻，偶尔稍明显，避免“均匀数码噪点”。
      const u = Math.random()
      const n = u > 0.965 ? 185 + Math.random() * 50 : 105 + Math.random() * 70
      d[i] = n
      d[i + 1] = n
      d[i + 2] = n
      d[i + 3] = Math.round(255 * style.grainAlpha * (u > 0.965 ? 1.3 : 0.55))
    }
    gctx.putImageData(id, 0, 0)

    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(grainCanvas, 0, 0, gw, gh, 0, 0, w, h)
    ctx.restore()
    return { ok: true, ms: Date.now() - t0 }
  } catch (e) {
    console.warn('[film] grain unavailable:', e)
    return { ok: false, ms: Date.now() - t0 }
  }
}

function drawFilm(ctx, image, w, h, styleKey) {
  const t0 = Date.now()
  const s = STYLES[styleKey] || STYLES.yumeDay
  let nativeFilter = false

  ctx.save()
  try {
    ctx.filter = s.filter
    nativeFilter = true
  } catch (e) {
    nativeFilter = false
  }
  ctx.drawImage(image, 0, 0, w, h)
  try { ctx.filter = 'none' } catch (e) {}
  ctx.restore()

  const beauty = addSkinBeautyOverlay(ctx, image, w, h, s)
  addAgedFilmTexture(ctx, w, h, s)
  const grain = addGrain(ctx, w, h, s)

  return {
    soft: beauty.ok ? beauty.ms : 0,
    pixels: grain.ok ? grain.ms : 0,
    vignette: 0,
    total: Date.now() - t0,
    nativeFilter,
    beautyOk: beauty.ok,
    grainOk: grain.ok,
    softOk: true,
    vignetteOk: true,
  }
}

function applyFilm() {
  return {
    soft: 0,
    pixels: 0,
    vignette: 0,
    total: 0,
    nativeFilter: false,
    beautyOk: false,
    grainOk: false,
    softOk: true,
    vignetteOk: true,
  }
}

module.exports = {
  STYLES,
  drawFilm,
  applyFilm,
  styleKeys: Object.keys(STYLES),
}
