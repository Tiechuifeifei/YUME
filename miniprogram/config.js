/**
 * YUME Wedding Camera - event config
 */
module.exports = {
  EVENT_ID: 'yume-demo-event',
  EVENT_NAME: 'YUME Wedding',
  CLOUD_ENV: '',

  // 婚礼入口口令。这里只是轻量门槛，不是服务器级安全认证。
  WEDDING_CODE: 'CHANGE_ME',
  ACCESS_STORAGE_KEY: 'yume_wedding_access_v1',
  PENDING_PATH_KEY: 'yume_pending_path_v1',
  OWNED_MOMENTS_KEY: 'yume_owned_moments_v1',

  // 婚礼当天默认只传：滤镜成片 + 缩略图 + 可选语音。
  // 原始高清照片仍在本机临时路径中；如果确认现场 Wi-Fi 很稳，可以改为 true 做云端原图备份。
  BACKUP_ORIGINAL: false,

  // 拍照本身始终 quality: high；滤镜是在拍完以后才套。
  FILM_LONG_EDGE: 2048,
  THUMB_LONG_EDGE: 420,
  HOME_PREVIEW_SIZE: 6,
}
