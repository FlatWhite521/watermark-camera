/* 全局配置：改这里即可，不需要改 app.js */
window.WM_CONFIG = {
  /* 高德 Web 服务 key（不是 JS API key）。
     留空时 App 仍可正常工作，只是水印上显示经纬度而不是中文地址。 */
  AMAP_KEY: '',

  /* 逆地理编码搜索半径（米），影响地址精细程度 */
  AMAP_RADIUS: 200,

  /* 定位与地址的自动刷新间隔（毫秒）。移动超过 50 米也会立即刷新 */
  LOCATION_REFRESH_MS: 60000,
  ADDRESS_MOVE_THRESHOLD_M: 50,

  /* 成片 JPEG 质量 */
  JPEG_QUALITY: 0.93,

  /* 水印文字（可改，改完需要重新打包） */
  TEXT: {
    dateFormat: 'cn'   // 'cn' = 2026-11-27 星期五 22:15 / 'iso' = 2026-11-27 22:15:03
  }
};
