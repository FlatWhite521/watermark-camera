/* 全局配置：改这里即可，不需要改 app.js */
window.WM_CONFIG = {
  /* 成片 JPEG 质量，0–1，0.90 兼顾清晰度与保存速度 */
  JPEG_QUALITY: 0.90,

  /* 向摄像头申请的分辨率。手机支持多少就给多少，不支持会自动降低 */
  REQUEST_WIDTH: 3840,
  REQUEST_HEIGHT: 2160,

  /* 调试用：在界面上显示实际取流分辨率。排查画质时改成 true */
  SHOW_CAMERA_INFO: false,

  /* 调试用：暴露 window.__wm 以便自动化验证水印版式。正式包保持 false */
  DEBUG: false,

  /* 首次启动的默认样式，之后会记住用户在界面上改的选择 */
  DEFAULT_STYLE: 'punch',    /* punch 打卡 / bar 竖线 / banner 通栏 / card 卡片 */
  DEFAULT_POS: 'lb',       /* lb 左下 / rb 右下 / lt 左上 / rt 右上 */
  DEFAULT_COLOR: 'white',  /* white 白 / yellow 黄 */

  /* 水印文字格式
     'cn'  = 2026-11-28 星期六 11:20
     'iso' = 2026-11-28 11:20:35 */
  TEXT: {
    dateFormat: 'cn'
  }
};
