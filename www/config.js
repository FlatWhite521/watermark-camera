/* 全局配置：改这里即可，不需要改 app.js */
window.WM_CONFIG = {
  /* 成片 JPEG 质量，0–1，越高越清晰、文件越大 */
  JPEG_QUALITY: 0.95,

  /* 向摄像头申请的分辨率。手机支持多少就给多少，不支持会自动降低 */
  REQUEST_WIDTH: 3840,
  REQUEST_HEIGHT: 2160,

  /* 调试用：在界面上显示实际取流分辨率与成片尺寸。
     摸清画质问题后改成 false 即可隐藏 */
  SHOW_CAMERA_INFO: true,

  /* 水印文字格式
     'cn'  = 2026-11-28 星期六 11:20
     'iso' = 2026-11-28 11:20:35 */
  TEXT: {
    dateFormat: 'cn'
  }
};
