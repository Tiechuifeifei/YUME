/**
 * YUME vintage voice processor
 *
 * Goal: keep speech clear, but make the voice itself feel like an old shellac/phonograph recording.
 * The clean recording is kept separately. This module writes a processed PCM16 WAV.
 *
 * Processing:
 *   1) gentle high-pass (~120 Hz)
 *   2) gentle low-pass (~4.5 kHz)
 *   3) mild mid-forward mix + soft saturation
 *   4) sparse, irregular micro-crackle pops mixed into the waveform
 *
 * No continuous loud hiss; no heavy telephone effect.
 */

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v }

function readAscii(view, offset, length) {
  let s = ''
  for (let i = 0; i < length; i++) s += String.fromCharCode(view.getUint8(offset + i))
  return s
}

function parseWav(arrayBuffer) {
  const view = new DataView(arrayBuffer)
  if (view.byteLength < 44 || readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') {
    throw new Error('不是可识别的 WAV 文件')
  }

  let offset = 12
  let fmt = null
  let dataOffset = -1
  let dataSize = 0

  while (offset + 8 <= view.byteLength) {
    const id = readAscii(view, offset, 4)
    const size = view.getUint32(offset + 4, true)
    const payload = offset + 8
    if (id === 'fmt ') {
      fmt = {
        audioFormat: view.getUint16(payload, true),
        channels: view.getUint16(payload + 2, true),
        sampleRate: view.getUint32(payload + 4, true),
        byteRate: view.getUint32(payload + 8, true),
        blockAlign: view.getUint16(payload + 12, true),
        bitsPerSample: view.getUint16(payload + 14, true),
      }
    } else if (id === 'data') {
      dataOffset = payload
      dataSize = Math.min(size, view.byteLength - payload)
      break
    }
    offset = payload + size + (size & 1)
  }

  if (!fmt || dataOffset < 0) throw new Error('WAV 缺少 fmt/data chunk')
  if (fmt.audioFormat !== 1 || fmt.bitsPerSample !== 16) {
    throw new Error('当前只支持 PCM 16-bit WAV')
  }
  if (fmt.channels < 1 || fmt.channels > 2) throw new Error('不支持的声道数')

  return { view, fmt, dataOffset, dataSize }
}

function makePrng(seed) {
  let x = seed >>> 0 || 0x6d2b79f5
  return function () {
    x += 0x6d2b79f5
    let t = x
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function writeWav(samples, sampleRate, channels) {
  const bytesPerSample = 2
  const dataBytes = samples.length * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const write = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)) }

  write(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * bytesPerSample, true)
  view.setUint16(32, channels * bytesPerSample, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true)
  return buffer
}

function processBuffer(arrayBuffer) {
  const parsed = parseWav(arrayBuffer)
  const { view, fmt, dataOffset, dataSize } = parsed
  const channels = fmt.channels
  const sampleRate = fmt.sampleRate
  const totalSamples = Math.floor(dataSize / 2)
  const frames = Math.floor(totalSamples / channels)

  const input = new Float32Array(frames)
  let peak = 0
  let sumSq = 0
  for (let f = 0; f < frames; f++) {
    let acc = 0
    for (let c = 0; c < channels; c++) {
      const idx = f * channels + c
      acc += view.getInt16(dataOffset + idx * 2, true) / 32768
    }
    const v = acc / channels
    input[f] = v
    const av = Math.abs(v)
    if (av > peak) peak = av
    sumSq += v * v
  }

  // Gentle normalisation, never aggressive.
  const rms = frames ? Math.sqrt(sumSq / frames) : 0
  let gain = 1
  if (rms > 0.001) gain = clamp(0.105 / rms, 0.9, 1.45)
  if (peak * gain > 0.92) gain = 0.92 / Math.max(peak, 1e-6)

  const out = new Float32Array(frames)

  // One-pole filters. These are intentionally gentle: old, not muffled.
  const hpFc = 120
  const lpFc = 4550
  const hpRC = 1 / (2 * Math.PI * hpFc)
  const lpRC = 1 / (2 * Math.PI * lpFc)
  const dt = 1 / sampleRate
  const hpA = hpRC / (hpRC + dt)
  const lpA = dt / (lpRC + dt)

  let hpPrevY = 0
  let hpPrevX = 0
  let lpY = 0
  for (let i = 0; i < frames; i++) {
    const x = input[i] * gain
    const hp = hpA * (hpPrevY + x - hpPrevX)
    hpPrevY = hp
    hpPrevX = x
    lpY = lpY + lpA * (hp - lpY)

    // Keep a little dry signal for intelligibility and make mids feel closer.
    let y = lpY * 0.91 + x * 0.09
    // Gentle shellac-like saturation; far below obvious distortion.
    y = Math.tanh(y * 1.12) / Math.tanh(1.12)
    out[i] = y * 0.96
  }

  // Sparse micro-pops: irregular, tiny, no obvious loop and almost no hiss.
  const rng = makePrng((frames ^ sampleRate ^ 0x59f37a) >>> 0)
  let pos = Math.floor(sampleRate * (0.20 + rng() * 0.35))
  while (pos < frames) {
    const cluster = rng() < 0.18 ? 2 + Math.floor(rng() * 2) : 1
    for (let k = 0; k < cluster; k++) {
      const start = pos + Math.floor(k * sampleRate * (0.014 + rng() * 0.028))
      const len = Math.max(3, Math.floor(sampleRate * (0.0007 + rng() * 0.0022)))
      const amp = 0.010 + rng() * 0.026
      const polarity = rng() < 0.5 ? -1 : 1
      for (let j = 0; j < len && start + j < frames; j++) {
        const env = 1 - j / len
        const click = polarity * amp * env * (0.70 + rng() * 0.60)
        out[start + j] = clamp(out[start + j] + click, -0.985, 0.985)
      }
    }
    // 0.45–2.15 seconds between events, highly irregular.
    pos += Math.floor(sampleRate * (0.45 + rng() * 1.70))
  }

  const pcm = new Int16Array(frames)
  for (let i = 0; i < frames; i++) pcm[i] = Math.round(clamp(out[i], -1, 1) * 32767)
  return writeWav(pcm, sampleRate, 1)
}

function processFile(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const fs = wx.getFileSystemManager()
    fs.readFile({
      filePath: inputPath,
      success: res => {
        try {
          const processed = processBuffer(res.data)
          fs.writeFile({
            filePath: outputPath,
            data: processed,
            success: () => resolve(outputPath),
            fail: reject,
          })
        } catch (err) {
          reject(err)
        }
      },
      fail: reject,
    })
  })
}

module.exports = { processBuffer, processFile }
