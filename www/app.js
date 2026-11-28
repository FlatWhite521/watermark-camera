(function () {
  'use strict';

  var CFG = window.WM_CONFIG || {};
  var JPEG_Q = typeof CFG.JPEG_QUALITY === 'number' ? CFG.JPEG_QUALITY : 0.95;
  var REQ_W = CFG.REQUEST_WIDTH || 3840;
  var REQ_H = CFG.REQUEST_HEIGHT || 2160;
  var SHOW_INFO = CFG.SHOW_CAMERA_INFO === true;

  var FONT = 'system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';

  /* ---------- DOM ---------- */

  var video = document.getElementById('video');
  var wmCanvas = document.getElementById('wmPreview');
  var shotCanvas = document.getElementById('canvas');
  var statusEl = document.getElementById('status');
  var placeInput = document.getElementById('placeText');
  var noteInput = document.getElementById('noteText');
  var resultEl = document.getElementById('result');
  var previewImg = document.getElementById('preview');
  var toastEl = document.getElementById('toast');

  var chipStyle = document.getElementById('chipStyle');
  var chipPos = document.getElementById('chipPos');
  var chipColor = document.getElementById('chipColor');
  var chipGeo = document.getElementById('chipGeo');
  var chipAuto = document.getElementById('chipAuto');
  var chipBrand = document.getElementById('chipBrand');
  var flashEl = document.getElementById('flash');

  var historyMask = document.getElementById('historyMask');
  var historyList = document.getElementById('historyList');

  var galleryEl = document.getElementById('gallery');
  var galleryGrid = document.getElementById('galleryGrid');
  var galleryEmpty = document.getElementById('galleryEmpty');
  var galleryCount = document.getElementById('galleryCount');
  var photoView = document.getElementById('photoView');
  var photoBig = document.getElementById('photoBig');

  var editorEl = document.getElementById('editor');
  var editCanvas = document.getElementById('editCanvas');
  var editTime = document.getElementById('editTime');
  var editPlace = document.getElementById('editPlace');
  var editNote = document.getElementById('editNote');

  /* ---------- 平台桥接 ---------- */

  var Cap = window.Capacitor;
  var isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  var Native = (Cap && Cap.Plugins && Cap.Plugins.WatermarkNative) || null;

  /* ---------- 状态 ---------- */

  var STYLES = ['punch', 'bar', 'banner', 'card'];
  var POSITIONS = ['lb', 'rb', 'lt', 'rt'];
  var COLORS = ['white', 'yellow'];
  var STYLE_NAME = { punch: '打卡', bar: '竖线', banner: '通栏', card: '卡片' };
  var POS_NAME = { lb: '左下', rb: '右下', lt: '左上', rt: '右上' };
  var COLOR_NAME = { white: '白', yellow: '黄' };

  var state = {
    style: STYLES.indexOf(CFG.DEFAULT_STYLE) >= 0 ? CFG.DEFAULT_STYLE : 'bar',
    pos: POSITIONS.indexOf(CFG.DEFAULT_POS) >= 0 ? CFG.DEFAULT_POS : 'lb',
    color: COLORS.indexOf(CFG.DEFAULT_COLOR) >= 0 ? CFG.DEFAULT_COLOR : 'white',
    geo: false,
    autoStep: false,
    brand: true
  };

  var stream = null;
  var facing = 'environment';
  var lastBlob = null;
  var lastRawBlob = null;
  var lastSaved = false;
  var busy = false;
  var camInfo = { w: 0, h: 0 };
  var geo = { lat: null, lng: null, acc: null };

  var STATE_KEY = 'wm.state.v2';
  var INPUT_KEY = 'wm.inputs.v2';
  var HISTORY_KEY = 'wm.history.v2';

  function loadState() {
    try {
      var s = JSON.parse(localStorage.getItem(STATE_KEY) || '{}');
      if (STYLES.indexOf(s.style) >= 0) state.style = s.style;
      if (POSITIONS.indexOf(s.pos) >= 0) state.pos = s.pos;
      if (COLORS.indexOf(s.color) >= 0) state.color = s.color;
      if (typeof s.auto === 'boolean') state.autoStep = s.auto;
      if (typeof s.brand === 'boolean') state.brand = s.brand;
    } catch (e) {}
  }

  function saveState() {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({
        style: state.style, pos: state.pos, color: state.color
      }));
    } catch (e) {}
  }

  function loadInputs() {
    try {
      var s = JSON.parse(localStorage.getItem(INPUT_KEY) || '{}');
      if (s.place) placeInput.value = s.place;
      if (s.note) noteInput.value = s.note;
    } catch (e) {}
  }

  var saveTimer = null;
  function saveInputsSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        localStorage.setItem(INPUT_KEY, JSON.stringify({
          place: placeInput.value.trim(),
          note: noteInput.value.trim()
        }));
      } catch (e) {}
    }, 350);
  }

  /* ---------- 备注记录 ---------- */

  function readHistory() {
    try {
      var arr = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      return Object.prototype.toString.call(arr) === '[object Array]' ? arr : [];
    } catch (e) { return []; }
  }

  function writeHistory(arr) {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(arr.slice(0, 60))); } catch (e) {}
  }

  /* 拍完照才记入历史：那才代表"真的用过" */
  function rememberNote(text) {
    text = String(text || '').trim();
    if (!text) return;
    var arr = readHistory().filter(function (it) { return it.text !== text; });
    arr.unshift({ text: text, t: Date.now() });
    writeHistory(arr);
  }

  function renderHistory() {
    var arr = readHistory();
    historyList.innerHTML = '';

    if (!arr.length) {
      var empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = '还没有记录。拍过带备注的照片后会出现在这里。';
      historyList.appendChild(empty);
      return;
    }

    arr.forEach(function (it, idx) {
      var row = document.createElement('div');
      row.className = 'history-item';

      var txt = document.createElement('div');
      txt.className = 'history-text';
      txt.textContent = it.text;

      var time = document.createElement('div');
      time.className = 'history-time';
      var d = new Date(it.t);
      time.textContent = (d.getMonth() + 1) + '/' + d.getDate();

      var del = document.createElement('button');
      del.className = 'history-del';
      del.type = 'button';
      del.textContent = '×';
      del.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var next = readHistory();
        next.splice(idx, 1);
        writeHistory(next);
        renderHistory();
      });

      row.appendChild(txt);
      row.appendChild(time);
      row.appendChild(del);
      row.addEventListener('click', function () {
        noteInput.value = it.text;
        onInput();
        historyMask.hidden = true;
      });

      historyList.appendChild(row);
    });
  }

  /* 备注末尾数字 +1，201 → 202，保留位数 */
  function stepNote(silent) {
    var v = noteInput.value;
    var m = v.match(/(\d+)(\D*)$/);
    if (!m) {
      if (!silent) toast('备注末尾没有数字，无法 +1');
      return false;
    }
    var digits = m[1];
    var next = String(parseInt(digits, 10) + 1);
    while (next.length < digits.length) next = '0' + next;
    noteInput.value = v.slice(0, m.index) + next + m[2];
    onInput();
    if (!silent) haptic();
    return true;
  }

  function flash() {
    if (!flashEl) return;
    flashEl.classList.remove('on');
    void flashEl.offsetWidth;
    flashEl.classList.add('on');
  }

  /* ---------- 小工具 ---------- */

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function setStatus(msg, isError) {
    statusEl.textContent = msg || '';
    statusEl.classList.toggle('hidden', !msg);
    statusEl.classList.toggle('error', !!isError);
  }

  var toastTimer = null;
  function toast(msg, isError) {
    toastEl.textContent = msg;
    toastEl.classList.toggle('error', !!isError);
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2200);
  }

  function haptic() {
    if (navigator.vibrate) { try { navigator.vibrate(16); } catch (e) {} }
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ---------- WGS-84 → GCJ-02 ---------- */

  var PI = Math.PI, AXIS = 6378245.0, EE = 0.00669342162296594323;

  function outOfChina(lng, lat) {
    return !(lng > 73.66 && lng < 135.05 && lat > 3.86 && lat < 53.55);
  }

  function tLat(x, y) {
    var r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    r += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    r += (20.0 * Math.sin(y * PI) + 40.0 * Math.sin(y / 3.0 * PI)) * 2.0 / 3.0;
    r += (160.0 * Math.sin(y / 12.0 * PI) + 320 * Math.sin(y * PI / 30.0)) * 2.0 / 3.0;
    return r;
  }

  function tLng(x, y) {
    var r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    r += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    r += (20.0 * Math.sin(x * PI) + 40.0 * Math.sin(x / 3.0 * PI)) * 2.0 / 3.0;
    r += (150.0 * Math.sin(x / 12.0 * PI) + 300.0 * Math.sin(x / 30.0 * PI)) * 2.0 / 3.0;
    return r;
  }

  function wgs84ToGcj02(lng, lat) {
    if (outOfChina(lng, lat)) return [lng, lat];
    var dLat = tLat(lng - 105.0, lat - 35.0);
    var dLng = tLng(lng - 105.0, lat - 35.0);
    var radLat = lat / 180.0 * PI;
    var magic = Math.sin(radLat);
    magic = 1 - EE * magic * magic;
    var sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180.0) / ((AXIS * (1 - EE)) / (magic * sqrtMagic) * PI);
    dLng = (dLng * 180.0) / (AXIS / sqrtMagic * Math.cos(radLat) * PI);
    return [lng + dLng, lat + dLat];
  }

  /* ---------- 相机 ---------- */

  function stopCamera() {
    if (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
    }
  }

  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('此环境不支持摄像头调用', true);
      return;
    }
    stopCamera();

    navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facing },
        width: { ideal: REQ_W },
        height: { ideal: REQ_H },
        frameRate: { ideal: 30 },
        advanced: [{ focusMode: 'continuous' }]
      },
      audio: false
    }).then(function (s) {
      stream = s;
      video.srcObject = s;
      return video.play();
    }).then(function () {
      camInfo.w = video.videoWidth || 0;
      camInfo.h = video.videoHeight || 0;
      if (SHOW_INFO && camInfo.w) {
        setStatus('画面 ' + camInfo.w + '×' + camInfo.h);
      } else {
        setStatus('');
      }
      syncPreviewCanvas();
      scheduleDraw();
    }).catch(function (err) {
      var map = {
        NotAllowedError: '相机权限被拒绝，请在系统设置里允许本应用使用相机',
        PermissionDeniedError: '相机权限被拒绝，请在系统设置里允许本应用使用相机',
        NotFoundError: '没有找到可用的摄像头',
        DevicesNotFoundError: '没有找到可用的摄像头',
        NotReadableError: '摄像头被其他程序占用，请关闭其他相机应用后重试',
        OverconstrainedError: '摄像头不支持所需的分辨率'
      };
      setStatus(map[err && err.name] || ('相机启动失败：' + (err && err.message)), true);
    });
  }

  /* ---------- 坐标 ---------- */

  function enableGeo() {
    if (!isNative || !Native || typeof Native.getLocation !== 'function') {
      toast('当前环境不支持获取坐标');
      return;
    }
    setStatus('正在获取坐标…');
    Native.getLocation().then(function (r) {
      if (r && typeof r.latitude === 'number' && r.latitude !== 0) {
        var g = wgs84ToGcj02(r.longitude, r.latitude);
        geo.lng = g[0];
        geo.lat = g[1];
        geo.acc = typeof r.accuracy === 'number' ? r.accuracy : null;
        state.geo = true;
        saveState();
        updateChips();
        scheduleDraw();
        setStatus('');
        toast('坐标已获取');
      } else {
        state.geo = false;
        updateChips();
        setStatus('没拿到坐标：' + ((r && r.message) || '定位失败'), true);
        setTimeout(function () { setStatus(''); }, 3200);
      }
    }).catch(function (e) {
      state.geo = false;
      updateChips();
      setStatus('坐标获取失败：' + ((e && e.message) || '未知错误'), true);
      setTimeout(function () { setStatus(''); }, 3200);
    });
  }

  /* ---------- 水印内容 ---------- */

  function formatStamp(d) {
    if (CFG.TEXT && CFG.TEXT.dateFormat === 'iso') {
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
             ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
    }
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
           ' 星期' + '日一二三四五六'.charAt(d.getDay()) +
           ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function formatCoord(lat, lng) {
    return Math.abs(lat).toFixed(5) + '°' + (lat >= 0 ? 'N' : 'S') + '  ' +
           Math.abs(lng).toFixed(5) + '°' + (lng >= 0 ? 'E' : 'W');
  }

  /* 绘制时的内容来源：正常拍照读输入框，编辑器里读临时内容 */
  var contentSource = null;

  function curPlace() {
    return contentSource ? (contentSource.place || '') : placeInput.value.trim();
  }
  function curNote() {
    return contentSource ? (contentSource.note || '') : noteInput.value.trim();
  }
  function curNow() {
    return contentSource && contentSource.now ? contentSource.now : new Date();
  }

  function buildLines() {
    var out = [{ type: 'time', text: formatStamp(curNow()), level: 0 }];

    var place = curPlace();
    if (place) out.push({ type: 'place', text: place, level: 1 });

    if (state.geo && geo.lat !== null) {
      out.push({ type: 'coord', text: formatCoord(geo.lat, geo.lng), level: 2 });
    }

    var note = curNote();
    if (note) out.push({ type: 'note', text: note, level: 1 });

    return out;
  }

  /* ---------- 水印绘制 ---------- */
  /* 所有尺寸按画布宽度等比计算，所以预览与成片完全一致 */

  function sizeOf(lv, S) { return Math.round(S * (lv === 0 ? 1 : (lv === 1 ? 0.86 : 0.72))); }
  function gapOf(lv, S) { return Math.round(S * (lv === 0 ? 1.85 : (lv === 1 ? 1.62 : 1.45))); }
  function fontOf(lv, S) { return (lv === 0 ? '600 ' : '400 ') + sizeOf(lv, S) + 'px ' + FONT; }

  /* 按字符折行，中文逐字断，够用且不会漏字 */
  function wrapText(ctx, text, maxW) {
    var out = [], cur = '';
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (cur && ctx.measureText(cur + ch).width > maxW) {
        out.push(cur);
        cur = ch;
      } else {
        cur += ch;
      }
    }
    if (cur) out.push(cur);
    return out;
  }

  /* 打卡版式的日期：2026.11.27 星期五 */
  function formatDateDot(d) {
    return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()) +
           ' 星期' + '日一二三四五六'.charAt(d.getDay());
  }

  function formatClock(d) {
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /* ---------- 打卡版式 ---------- */
  /* 结构：黄色标签 + 大号时间 / 地址(自动折行) / 日期 / 备注(黄底黑字) / 坐标 */

  function drawPunch(ctx, W, H) {
    var pos = state.pos;
    var alignRight = (pos === 'rb' || pos === 'rt');
    var atTop = (pos === 'lt' || pos === 'rt');

    /* 以短边为基准：横拍、竖拍的字号观感一致，横版里也不会撑得过大 */
    var S = Math.min(W, H);

    var pad = Math.round(S * 0.037);
    var barW = Math.max(3, Math.round(S * 0.0055));
    var barGap = Math.round(S * 0.014);

    var fsTime = Math.round(S * 0.072);
    var fsTag = Math.round(S * 0.036);
    var fsPlace = Math.round(S * 0.031);
    var fsDate = Math.round(S * 0.026);
    var fsNote = Math.round(S * 0.026);
    var fsCoord = Math.round(S * 0.021);

    var now = curNow();
    var timeStr = formatClock(now);
    var dateStr = formatDateDot(now);
    var place = curPlace();
    var note = curNote();
    var coord = (state.geo && geo.lat !== null) ? formatCoord(geo.lat, geo.lng) : '';

    var contentLeft = pad + barW + barGap;
    var contentRight = W - pad - barW - barGap;
    var maxTextW = W - pad * 2 - barW - barGap;

    /* 标签块 */
    ctx.save();
    ctx.font = '600 ' + fsTag + 'px ' + FONT;
    var tagTextW = ctx.measureText('打卡').width;
    var tagPadX = Math.round(fsTag * 0.32);
    var tagW = tagTextW + tagPadX * 2;
    var tagH = Math.round(fsTag * 1.62);

    /* 时间 */
    ctx.font = '600 ' + fsTime + 'px ' + FONT;
    var timeW = ctx.measureText(timeStr).width;

    /* 地址折行 */
    ctx.font = '400 ' + fsPlace + 'px ' + FONT;
    var placeLines = place ? wrapText(ctx, place, maxTextW) : [];

    ctx.font = '400 ' + fsDate + 'px ' + FONT;
    var dateW = ctx.measureText(dateStr).width;

    ctx.font = '400 ' + fsNote + 'px ' + FONT;
    var noteW = note ? ctx.measureText(note).width : 0;
    ctx.restore();

    /* 行高与间距 */
    var gapTagTime = Math.round(fsTag * 0.85);
    var rowTimeH = Math.max(tagH, Math.round(fsTime * 1.16));
    var rowPlaceH = Math.round(fsPlace * 1.58);
    var rowDateH = Math.round(fsDate * 1.6);
    var rowNoteH = Math.round(fsNote * 1.55);
    var rowCoordH = Math.round(fsCoord * 1.5);

    var gapAfterTime = Math.round(fsPlace * 1.05);
    var gapBeforeDate = Math.round(fsDate * 0.95);
    var gapBeforeNote = Math.round(fsNote * 1.15);
    var gapBeforeCoord = Math.round(fsCoord * 0.45);

    var blockH = rowTimeH + gapAfterTime + placeLines.length * rowPlaceH;
    blockH += gapBeforeDate + rowDateH;
    if (note) blockH += gapBeforeNote + rowNoteH;
    if (coord) blockH += gapBeforeCoord + rowCoordH;

    var boxTop = atTop ? pad : (H - pad - blockH);

    /* 竖线贯穿整块 */
    var barX = alignRight ? (W - pad - barW) : pad;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.fillRect(barX, boxTop, barW, blockH);
    ctx.restore();

    var y = boxTop;
    var cx;   /* 文字锚点 */

    /* 第一行：标签 + 时间 */
    var rowW = tagW + gapTagTime + timeW;
    var rowLeft = alignRight ? (contentRight - rowW) : contentLeft;

    var tagTop = y + (rowTimeH - tagH) / 2;
    ctx.save();
    ctx.fillStyle = '#F7D046';
    roundRect(ctx, rowLeft, tagTop, tagW, tagH, Math.round(fsTag * 0.16));
    ctx.fill();

    ctx.fillStyle = '#141414';
    ctx.font = '600 ' + fsTag + 'px ' + FONT;
    ctx.textBaseline = 'middle';
    ctx.fillText('打卡', rowLeft + tagPadX, tagTop + tagH / 2 + Math.round(fsTag * 0.04));
    ctx.restore();

    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 ' + fsTime + 'px ' + FONT;
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = Math.round(S * 0.012);
    var timeX = rowLeft + tagW + gapTagTime;
    var timeCy = tagTop + tagH / 2;
    ctx.fillText(timeStr, timeX, timeCy);
    ctx.restore();

    y += rowTimeH + gapAfterTime;

    /* 地址（可能多行） */
    ctx.save();
    ctx.font = '400 ' + fsPlace + 'px ' + FONT;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = 'rgba(0,0,0,0.72)';
    ctx.shadowBlur = Math.round(S * 0.012);
    for (var i = 0; i < placeLines.length; i++) {
      var pw = ctx.measureText(placeLines[i]).width;
      var px = alignRight ? (contentRight - pw) : contentLeft;
      ctx.fillText(placeLines[i], px, y + rowPlaceH / 2);
      y += rowPlaceH;
    }
    ctx.restore();

    y += gapBeforeDate;

    /* 日期 */
    ctx.save();
    ctx.font = '400 ' + fsDate + 'px ' + FONT;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = Math.round(S * 0.010);
    var dx = alignRight ? (contentRight - dateW) : contentLeft;
    ctx.fillText(dateStr, dx, y + rowDateH / 2);
    ctx.restore();

    y += rowDateH;

    /* 备注：黄底黑字 */
    if (note) {
      y += gapBeforeNote;
      ctx.save();
      ctx.font = '400 ' + fsNote + 'px ' + FONT;
      ctx.textBaseline = 'middle';
      var qx = Math.round(fsNote * 0.24);
      var qh = Math.round(fsNote * 1.42);
      var nx = alignRight ? (contentRight - noteW) : contentLeft;
      ctx.fillStyle = '#F7D046';
      roundRect(ctx, nx - qx, y + (rowNoteH - qh) / 2, noteW + qx * 2, qh, Math.round(fsNote * 0.18));
      ctx.fill();
      ctx.fillStyle = '#141414';
      ctx.fillText(note, nx, y + rowNoteH / 2 + Math.round(fsNote * 0.04));
      ctx.restore();
      y += rowNoteH;
    }

    /* 坐标：小字 */
    if (coord) {
      y += gapBeforeCoord;
      ctx.save();
      ctx.font = '400 ' + fsCoord + 'px ' + FONT;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.shadowColor = 'rgba(0,0,0,0.7)';
      ctx.shadowBlur = Math.round(S * 0.008);
      var cw = ctx.measureText(coord).width;
      var cxp = alignRight ? (contentRight - cw) : contentLeft;
      ctx.fillText(coord, cxp, y + rowCoordH / 2);
      ctx.restore();
    }
  }

  /* 右下角品牌角标：竖线 + 两条横杠 + 名字 */
  function drawBrandMark(ctx, W, H) {
    if (!state.brand) return;

    var S = Math.min(W, H);
    var pad = Math.round(S * 0.037);
    var fs = Math.max(9, Math.round(S * 0.020));
    var text = '水印相机';

    ctx.save();
    ctx.font = '400 ' + fs + 'px ' + FONT;
    var tw = ctx.measureText(text).width;

    var barW = Math.max(1.5, Math.round(fs * 0.11));
    var markH = Math.round(fs * 1.45);
    var markW = Math.round(fs * 0.95);
    var gap = Math.round(fs * 0.42);

    var x0 = W - pad - (markW + gap + tw);
    /* 主水印也在右下时，角标让到右上角，避免叠在一起 */
    var topEdge = (state.pos === 'rb') ? pad : (H - pad - markH);
    var cy = topEdge + markH / 2;

    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fillRect(x0, topEdge, barW, markH);

    var bx = x0 + barW + Math.round(fs * 0.18);
    var bw = x0 + markW - bx;
    var rowH = Math.max(1.5, Math.round(fs * 0.15));
    ctx.fillRect(bx, topEdge + Math.round(markH * 0.18), bw, rowH);
    ctx.fillRect(bx, topEdge + Math.round(markH * 0.52), Math.round(bw * 0.72), rowH);

    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = Math.round(fs * 0.5);
    ctx.fillText(text, x0 + markW + gap, cy);
    ctx.restore();
  }

  function drawWatermark(ctx, W, H) {
    drawBody(ctx, W, H);
    drawBrandMark(ctx, W, H);
  }

  function drawBody(ctx, W, H) {
    if (state.style === 'punch') {
      drawPunch(ctx, W, H);
      return;
    }

    var lines = buildLines();
    if (!lines.length) return;

    var S = Math.max(9, Math.round(Math.min(W, H) * 0.040));
    var pad = Math.round(S * 0.045);
    var style = state.style;
    var pos = state.pos;
    var alignRight = (pos === 'rb' || pos === 'rt');
    var atTop = (pos === 'lt' || pos === 'rt');

    /* 量宽 */
    var widths = [], gaps = [], blockH = 0, i, lv;
    for (i = 0; i < lines.length; i++) {
      lv = lines[i].level;
      ctx.save();
      ctx.font = fontOf(lv, S);
      widths.push(ctx.measureText(lines[i].text).width);
      ctx.restore();
      var g = gapOf(lv, S);
      gaps.push(g);
      blockH += g;
    }
    var maxW = 0;
    for (i = 0; i < widths.length; i++) if (widths[i] > maxW) maxW = widths[i];

    var barW = Math.max(3, Math.round(S * 0.005));
    var textGap = Math.round(S * 0.022);

    var hPad, vPad, boxW, boxH;
    if (style === 'card') {
      hPad = Math.round(S * 0.8);
      vPad = Math.round(S * 0.7);
      boxW = maxW + hPad * 2;
      boxH = blockH + vPad * 2;
    } else if (style === 'banner') {
      hPad = pad;
      vPad = Math.round(S * 0.65);
      boxW = W;
      boxH = blockH + vPad * 2;
    } else {
      hPad = barW + textGap;
      vPad = 0;
      boxW = barW + textGap + maxW;
      boxH = blockH;
    }

    var boxLeft;
    if (style === 'banner') {
      boxLeft = 0;
    } else if (alignRight) {
      boxLeft = W - pad - boxW;
    } else {
      boxLeft = pad;
    }
    var boxTop = atTop ? pad : (H - pad - boxH);
    /* 通栏版式的语义是贴边，不留外边距 */
    if (style === 'banner') boxTop = atTop ? 0 : (H - boxH);

    /* 容器 */
    if (style === 'banner') {
      ctx.save();
      ctx.fillStyle = 'rgba(16,16,16,0.72)';
      ctx.fillRect(boxLeft, boxTop, boxW, boxH);
      ctx.restore();
    } else if (style === 'card') {
      ctx.save();
      /* 卡片版式下「字色」改为控制卡片底色，保证这个选项在任何版式下都有可见效果 */
      ctx.fillStyle = (state.color === 'yellow') ? 'rgba(255,247,222,0.96)' : 'rgba(255,255,255,0.94)';
      roundRect(ctx, boxLeft, boxTop, boxW, boxH, Math.round(S * 0.45));
      ctx.fill();
      ctx.restore();
    } else {
      var barX = alignRight ? (boxLeft + boxW - barW) : boxLeft;
      ctx.save();
      ctx.fillStyle = (state.color === 'yellow')
        ? 'rgba(247,208,70,0.95)'
        : 'rgba(255,255,255,0.92)';
      ctx.fillRect(barX, boxTop, barW, boxH);
      ctx.restore();
    }

    var textColor = (style === 'card')
      ? '#141414'
      : (state.color === 'yellow' ? '#FFD84D' : '#FFFFFF');

    /* 逐行 */
    var y = boxTop + vPad;
    for (i = 0; i < lines.length; i++) {
      lv = lines[i].level;
      var fs = sizeOf(lv, S);
      var cy = y + gaps[i] / 2;
      var tx = alignRight
        ? (boxLeft + boxW - hPad - widths[i])
        : (boxLeft + hPad);

      ctx.save();
      ctx.font = fontOf(lv, S);
      ctx.textBaseline = 'middle';

      if (lines[i].type === 'note') {
        /* 备注：黄底黑字，一眼能看见 */
        var qx = Math.round(fs * 0.22);
        ctx.fillStyle = '#F7D046';
        roundRect(ctx, tx - qx, cy - fs * 0.70, widths[i] + qx * 2, fs * 1.40, Math.round(fs * 0.18));
        ctx.fill();
        ctx.fillStyle = '#141414';
        ctx.fillText(lines[i].text, tx, cy);
      } else {
        ctx.fillStyle = textColor;
        if (style !== 'card') {
          ctx.shadowColor = 'rgba(0,0,0,0.78)';
          ctx.shadowBlur = Math.round(S * 0.35);
          ctx.shadowOffsetY = Math.round(S * 0.06);
        }
        ctx.fillText(lines[i].text, tx, cy);
      }
      ctx.restore();

      y += gaps[i];
    }
  }

  /* ---------- 取景预览 ---------- */

  var drawQueued = false;

  function syncPreviewCanvas() {
    var w = video.clientWidth;
    var h = video.clientHeight;
    if (!w || !h) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    wmCanvas.width = Math.round(w * dpr);
    wmCanvas.height = Math.round(h * dpr);
  }

  function drawPreview() {
    drawQueued = false;
    var ctx = wmCanvas.getContext('2d');
    ctx.clearRect(0, 0, wmCanvas.width, wmCanvas.height);
    if (wmCanvas.width && wmCanvas.height) drawWatermark(ctx, wmCanvas.width, wmCanvas.height);
  }

  function scheduleDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(drawPreview);
  }

  /* ---------- 拍照 ---------- */

  var rawCanvas = document.createElement('canvas');

  function canvasToJpeg(canvas, quality) {
    var q = typeof quality === 'number' ? quality : JPEG_Q;
    return new Promise(function (resolve) {
      if (canvas.toBlob) {
        canvas.toBlob(resolve, 'image/jpeg', q);
        return;
      }
      try {
        var dataUrl = canvas.toDataURL('image/jpeg', q);
        var bin = atob(dataUrl.split(',')[1]);
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        resolve(new Blob([arr], { type: 'image/jpeg' }));
      } catch (e) {
        resolve(null);
      }
    });
  }

  function capture() {
    if (busy) return;
    var vw = video.videoWidth;
    var vh = video.videoHeight;
    if (!vw || !vh) {
      setStatus('画面还没准备好，稍等一下再按', true);
      return;
    }

    var viewRatio = video.clientWidth / video.clientHeight;
    var srcRatio = vw / vh;
    var sx = 0, sy = 0, sw = vw, sh = vh;
    if (srcRatio > viewRatio) {
      sw = Math.round(vh * viewRatio);
      sx = Math.round((vw - sw) / 2);
    } else {
      sh = Math.round(vw / viewRatio);
      sy = Math.round((vh - sh) / 2);
    }

    flash();

    /* 先存一份无水印原图，之后可能要用它重制 */
    rawCanvas.width = sw;
    rawCanvas.height = sh;
    rawCanvas.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);

    shotCanvas.width = sw;
    shotCanvas.height = sh;
    var ctx = shotCanvas.getContext('2d');
    ctx.drawImage(rawCanvas, 0, 0);
    drawWatermark(ctx, sw, sh);

    setBusy(true);
    Promise.all([
      canvasToJpeg(shotCanvas, JPEG_Q),
      canvasToJpeg(rawCanvas, 0.92)
    ]).then(function (res) {
      setBusy(false);
      var blob = res[0];
      if (!blob) {
        setStatus('生成图片失败，请重试', true);
        return;
      }
      if (lastBlob && previewImg.src) URL.revokeObjectURL(previewImg.src);
      lastBlob = blob;
      lastRawBlob = res[1] || null;
      lastSaved = false;
      previewImg.src = URL.createObjectURL(blob);
      resultEl.hidden = false;
      haptic();
      if (SHOW_INFO) toast(camInfo.w + '×' + camInfo.h + ' → ' + sw + '×' + sh);
    });
  }

  /* ---------- 保存 ---------- */

  function fileName() {
    var d = new Date();
    return 'WM_' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) +
           '_' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()) + '.jpg';
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var s = String(fr.result);
        resolve(s.substring(s.indexOf(',') + 1));
      };
      fr.onerror = function () { reject(new Error('读取图片数据失败')); };
      fr.readAsDataURL(blob);
    });
  }

  function download(name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(lastBlob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    toast('已下载');
  }

  /* 关键操作加时限保护：任何一步卡住都不能把界面锁死 */
  var busyTimer = null;
  function setBusy(v) {
    busy = v;
    clearTimeout(busyTimer);
    if (v) {
      busyTimer = setTimeout(function () {
        busy = false;
        setStatus('');
        toast('操作超时了。照片可能已经在相册里，去相册看一眼。', true);
      }, 20000);
    }
  }

  function closeResult() {
    resultEl.hidden = true;
    if (previewImg.src) {
      URL.revokeObjectURL(previewImg.src);
      previewImg.removeAttribute('src');
    }
    lastBlob = null;
    lastRawBlob = null;
    lastSaved = false;
    if (!stream && editorEl.hidden) startCamera();
  }

  function save() {
    if (!lastBlob || busy) return;
    setBusy(true);
    setStatus('正在保存…');
    doSave().then(function (r) {
      setBusy(false);
      setStatus('');
      toast((r && r.message) ? r.message : '已保存到相册');
      closeResult();
      if (state.autoStep) stepNote(true);
    }).catch(function (e) {
      setBusy(false);
      setStatus('');
      toast('保存失败：' + ((e && e.message) || '未知错误'), true);
    });
  }

  /* 真正落盘：先存成片（必须成功），原图随后单独补存（失败不影响照片） */
  function doSave(name) {
    name = name || fileName();
    var place = placeInput.value.trim();
    var note = noteInput.value.trim();

    if (isNative && Native && typeof Native.saveImage === 'function') {
      return blobToBase64(lastBlob).then(function (b64) {
        return Native.saveImage({
          base64: b64,
          fileName: name,
          place: place,
          note: note,
          time: String(Date.now())
        });
      }).then(function (r) {
        lastSaved = true;
        galleryLoaded = false;
        rememberNote(note);

        /* 原图异步补存，失败就算了，只是这张暂时不能重制 */
        if (lastRawBlob && r && r.uri) {
          return blobToBase64(lastRawBlob).then(function (rawB64) {
            return Native.saveRaw({ base64: rawB64, uri: r.uri, fileName: name });
          }).catch(function () {
            return null;
          }).then(function () {
            galleryLoaded = false;
            return r;
          });
        }
        return r;
      });
    }

    download(name);
    lastSaved = true;
    galleryLoaded = false;
    rememberNote(note);
    return Promise.resolve({ message: '已下载' });
  }

  /* 分享：走系统分享面板，里面选微信 → 选群 */
  function share() {
    if (!lastBlob || busy) return;
    var name = fileName();
    setBusy(true);
    setStatus('准备分享…');

    var prep;

    if (isNative && Native && typeof Native.shareImage === 'function') {
      prep = Promise.resolve()
        .then(function () { return lastSaved ? null : doSave(name); })
        .then(function () { return blobToBase64(lastBlob); })
        .then(function (b64) { return Native.shareImage({ base64: b64, fileName: name }); });
    } else {
      var file = new File([lastBlob], name, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        prep = navigator.share({ files: [file] }).catch(function (e) {
          if (e && e.name === 'AbortError') return;
          download(name);
        });
      } else {
        download(name);
        prep = Promise.resolve();
      }
    }

    prep.then(function () {
      setBusy(false);
      setStatus('');
      /* 分享完也回到取景，方便接着拍 */
      closeResult();
    }).catch(function (e) {
      setBusy(false);
      setStatus('');
      toast('分享失败：' + ((e && e.message) || '未知错误'), true);
    });
  }

  /* ---------- 我的照片 ---------- */

  var galleryLoaded = false;
  var metaMap = {};
  var currentPhotoUri = '';

  function openGallery() {
    galleryEl.hidden = false;

    /* 每次都重新拉：新拍的照片才能立刻出现 */
    galleryGrid.innerHTML = '';
    galleryCount.textContent = '';

    if (!isNative || !Native || typeof Native.listPhotos !== 'function') {
      galleryEmpty.hidden = false;
      galleryEmpty.textContent = '只有装到手机上才能看相册';
      return;
    }

    galleryEmpty.hidden = false;
    galleryEmpty.textContent = '正在读取…';

    Native.listPhotos().then(function (r) {
      var items = (r && r.photos) || [];
      galleryEmpty.hidden = items.length > 0;
      galleryEmpty.textContent = '还没有拍过照片';
      galleryCount.textContent = items.length ? items.length + ' 张' : '';
      galleryLoaded = true;
      metaMap = {};

      items.forEach(function (it) {
        metaMap[it.uri] = { raw: it.raw || '', place: it.place || '', note: it.note || '', time: it.time || 0 };

        var cell = document.createElement('div');
        cell.className = 'gallery-cell';
        var img = document.createElement('img');
        img.alt = '';
        if (it.thumb) img.src = 'data:image/jpeg;base64,' + it.thumb;
        cell.appendChild(img);

        var t = it.time ? new Date(Number(it.time)) : null;
        var capText = it.note || (t && !isNaN(t.getTime())
          ? pad2(t.getMonth() + 1) + '/' + pad2(t.getDate()) + ' ' + pad2(t.getHours()) + ':' + pad2(t.getMinutes())
          : '');
        if (capText) {
          var cap = document.createElement('div');
          cap.className = 'cap';
          cap.textContent = capText;
          cell.appendChild(cap);
        }
        cell.addEventListener('click', function () { showPhoto(it.uri); });
        galleryGrid.appendChild(cell);
      });
    }).catch(function (e) {
      galleryEmpty.hidden = false;
      galleryEmpty.textContent = '读取失败：' + ((e && e.message) || '未知错误');
    });
  }

  function showPhoto(uri) {
    currentPhotoUri = uri;
    photoView.hidden = false;
    photoBig.removeAttribute('src');
    if (!Native || typeof Native.getPhotoData !== 'function') return;
    Native.getPhotoData({ uri: uri }).then(function (r) {
      if (r && r.data) photoBig.src = 'data:image/jpeg;base64,' + r.data;
    }).catch(function (e) {
      toast('打不开这张图：' + ((e && e.message) || ''), true);
    });
  }

  /* ---------- 重制水印 ---------- */
  /* 用拍照时留下的无水印原图重新叠水印，存成一张新照片，旧的不动 */

  var editImg = null;
  var editRawName = '';
  var editFallbackTime = new Date();

  function toLocalInput(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
           'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function openEditor(uri) {
    var meta = metaMap[uri];
    if (!meta || !meta.raw) {
      toast('这张照片没有留下原始图，无法重制。从这版开始拍的照片可以。');
      return;
    }
    if (!isNative || !Native || typeof Native.getRawPhoto !== 'function') {
      toast('当前环境不支持重制');
      return;
    }

    photoView.hidden = true;
    setStatus('正在读取原图…');

    Native.getRawPhoto({ name: meta.raw }).then(function (r) {
      if (!r || !r.data) {
        setStatus('');
        toast('读不到原始图', true);
        return;
      }
      var img = new Image();
      img.onload = function () {
        setStatus('');
        stopCamera();
        editImg = img;
        editRawName = meta.raw;
        editFallbackTime = new Date(meta.time || Date.now());

        editPlace.value = meta.place || '';
        editNote.value = meta.note || '';
        editTime.value = toLocalInput(editFallbackTime);

        editorEl.hidden = false;
        renderEdit();
      };
      img.onerror = function () {
        setStatus('');
        toast('原图解析失败', true);
      };
      img.src = 'data:image/jpeg;base64,' + r.data;
    }).catch(function (e) {
      setStatus('');
      toast('读取失败：' + ((e && e.message) || ''), true);
    });
  }

  function editContent() {
    var t = editTime.value ? new Date(editTime.value) : editFallbackTime;
    if (isNaN(t.getTime())) t = editFallbackTime;
    return {
      place: editPlace.value.trim(),
      note: editNote.value.trim(),
      now: t
    };
  }

  function renderEdit() {
    if (!editImg) return;
    var box = editCanvas.parentNode;
    var bw = box.clientWidth - 20;
    var bh = box.clientHeight - 20;
    if (bw <= 0 || bh <= 0) return;

    var iw = editImg.width;
    var ih = editImg.height;
    var scale = Math.min(bw / iw, bh / ih);
    var dw = Math.max(1, Math.round(iw * scale));
    var dh = Math.max(1, Math.round(ih * scale));

    editCanvas.style.width = dw + 'px';
    editCanvas.style.height = dh + 'px';
    editCanvas.width = dw;
    editCanvas.height = dh;

    var ctx = editCanvas.getContext('2d');
    ctx.drawImage(editImg, 0, 0, dw, dh);

    contentSource = editContent();
    drawWatermark(ctx, dw, dh);
    contentSource = null;
  }

  function closeEditor() {
    editorEl.hidden = true;
    contentSource = null;
    if (editCanvas.width && editCanvas.height) {
      editCanvas.getContext('2d').clearRect(0, 0, editCanvas.width, editCanvas.height);
    }
    editCanvas.width = 0;
    editCanvas.height = 0;
    editImg = null;
    editRawName = '';
    if (!stream && resultEl.hidden) startCamera();
  }

  function saveAsNew() {
    if (!editImg || busy) return;
    setBusy(true);
    setStatus('正在生成…');

    var c = editContent();

    /* 按原图分辨率重新合成，不缩水 */
    shotCanvas.width = editImg.width;
    shotCanvas.height = editImg.height;
    var ctx = shotCanvas.getContext('2d');
    ctx.drawImage(editImg, 0, 0);
    contentSource = c;
    drawWatermark(ctx, shotCanvas.width, shotCanvas.height);
    contentSource = null;

    canvasToJpeg(shotCanvas, JPEG_Q).then(function (blob) {
      if (!blob) throw new Error('生成失败');
      return blobToBase64(blob);
    }).then(function (b64) {
      return Native.saveImage({
        base64: b64,
        rawRef: editRawName,
        fileName: fileName(),
        place: c.place,
        note: c.note,
        time: String(c.now.getTime())
      });
    }).then(function () {
      setBusy(false);
      setStatus('');
      closeEditor();
      galleryLoaded = false;
      toast('已存为新照片');
    }).catch(function (e) {
      setBusy(false);
      setStatus('');
      toast('生成失败：' + ((e && e.message) || '未知错误'), true);
    });
  }

  /* ---------- 方块按钮 ---------- */

  function updateChips() {
    chipStyle.textContent = '版式 ' + STYLE_NAME[state.style];
    chipPos.textContent = '位置 ' + POS_NAME[state.pos];
    chipColor.textContent = '字色 ' + COLOR_NAME[state.color];
    chipGeo.textContent = '坐标 ' + (state.geo ? '开' : '关');
    chipGeo.classList.toggle('on', state.geo);
    chipAuto.textContent = '自增 ' + (state.autoStep ? '开' : '关');
    chipAuto.classList.toggle('on', state.autoStep);
    chipBrand.textContent = '角标 ' + (state.brand ? '开' : '关');
    chipBrand.classList.toggle('on', state.brand);
  }

  function nextIn(list, cur) {
    var i = list.indexOf(cur);
    return list[(i + 1) % list.length];
  }

  /* ---------- 事件 ---------- */

  document.getElementById('btnShutter').addEventListener('click', capture);

  document.getElementById('btnFlip').addEventListener('click', function () {
    facing = facing === 'environment' ? 'user' : 'environment';
    startCamera();
  });

  document.getElementById('btnGallery').addEventListener('click', openGallery);
  document.getElementById('btnGalleryBack').addEventListener('click', function () {
    galleryEl.hidden = true;
  });

  document.getElementById('btnHistory').addEventListener('click', function () {
    renderHistory();
    historyMask.hidden = false;
  });
  document.getElementById('btnHistoryClose').addEventListener('click', function () {
    historyMask.hidden = true;
  });
  historyMask.addEventListener('click', function (e) {
    if (e.target === historyMask) historyMask.hidden = true;
  });

  document.getElementById('btnStep').addEventListener('click', function () { stepNote(false); });

  document.getElementById('btnPhotoClose').addEventListener('click', function () {
    photoView.hidden = true;
    photoBig.removeAttribute('src');
  });

  document.getElementById('btnPhotoEdit').addEventListener('click', function () {
    if (currentPhotoUri) openEditor(currentPhotoUri);
  });

  document.getElementById('btnEditCancel').addEventListener('click', closeEditor);
  document.getElementById('btnEditSave').addEventListener('click', saveAsNew);

  editTime.addEventListener('input', renderEdit);
  editPlace.addEventListener('input', renderEdit);
  editNote.addEventListener('input', renderEdit);

  document.getElementById('btnRetake').addEventListener('click', closeResult);

  document.getElementById('btnSave').addEventListener('click', save);
  document.getElementById('btnShare').addEventListener('click', share);

  chipStyle.addEventListener('click', function () {
    state.style = nextIn(STYLES, state.style);
    saveState(); updateChips(); scheduleDraw();
  });

  chipPos.addEventListener('click', function () {
    state.pos = nextIn(POSITIONS, state.pos);
    saveState(); updateChips(); scheduleDraw();
  });

  chipColor.addEventListener('click', function () {
    state.color = nextIn(COLORS, state.color);
    saveState(); updateChips(); scheduleDraw();
  });

  chipGeo.addEventListener('click', function () {
    if (state.geo) {
      state.geo = false;
      updateChips();
      scheduleDraw();
      toast('坐标已关闭');
    } else {
      enableGeo();
    }
  });

  chipBrand.addEventListener('click', function () {
    state.brand = !state.brand;
    saveState();
    updateChips();
    scheduleDraw();
  });

  chipAuto.addEventListener('click', function () {
    state.autoStep = !state.autoStep;
    saveState();
    updateChips();
    toast(state.autoStep
      ? '自增已开：每存一张，备注末尾的数字自动 +1'
      : '自增已关');
  });

  function onInput() {
    scheduleDraw();
    saveInputsSoon();
  }
  placeInput.addEventListener('input', onInput);
  noteInput.addEventListener('input', onInput);

  window.addEventListener('resize', function () {
    syncPreviewCanvas();
    scheduleDraw();
    if (!editorEl.hidden) renderEdit();
  });

  window.addEventListener('orientationchange', function () {
    setTimeout(function () { syncPreviewCanvas(); scheduleDraw(); }, 260);
  });

  video.addEventListener('loadedmetadata', function () {
    syncPreviewCanvas();
    scheduleDraw();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      stopCamera();
    } else if (resultEl.hidden && galleryEl.hidden && editorEl.hidden) {
      startCamera();
    }
  });

  setInterval(function () {
    if (!resultEl.hidden || !galleryEl.hidden || !editorEl.hidden || !stream) return;
    scheduleDraw();
  }, 1000);

  /* ---------- 返回键 ---------- */
  /* 逐层关闭，任何时候都不直接把人踢回桌面 */

  var lastBackAt = 0;
  var AppPlugin = (Cap && Cap.Plugins) ? Cap.Plugins.App : null;

  if (AppPlugin && typeof AppPlugin.addListener === 'function') {
    AppPlugin.addListener('backButton', function () {
      if (!editorEl.hidden) { closeEditor(); return; }

      if (!photoView.hidden) {
        photoView.hidden = true;
        photoBig.removeAttribute('src');
        return;
      }

      if (!galleryEl.hidden) { galleryEl.hidden = true; return; }
      if (!historyMask.hidden) { historyMask.hidden = true; return; }
      if (!resultEl.hidden) { closeResult(); return; }

      if (Date.now() - lastBackAt < 2000) {
        if (typeof AppPlugin.exitApp === 'function') AppPlugin.exitApp();
      } else {
        lastBackAt = Date.now();
        toast('再按一次退出');
      }
    });
  }

  /* ---------- 启动 ---------- */

  if (CFG.DEBUG) {
    window.__wm = {
      set: function (k, v) { state[k] = v; scheduleDraw(); },
      read: function () { return { style: state.style, pos: state.pos, color: state.color, geo: state.geo }; }
    };
  }

  function boot() {
    loadState();
    loadInputs();
    updateChips();
    setStatus('正在启动相机…');

    var ask = (isNative && Native && typeof Native.ensurePermissions === 'function')
      ? Native.ensurePermissions().catch(function () { return null; })
      : Promise.resolve(null);

    ask.then(function () {
      startCamera();
    });
  }

  boot();
})();
