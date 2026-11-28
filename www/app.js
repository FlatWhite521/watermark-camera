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

  var historyMask = document.getElementById('historyMask');
  var historyList = document.getElementById('historyList');

  var galleryEl = document.getElementById('gallery');
  var galleryGrid = document.getElementById('galleryGrid');
  var galleryEmpty = document.getElementById('galleryEmpty');
  var galleryCount = document.getElementById('galleryCount');
  var photoView = document.getElementById('photoView');
  var photoBig = document.getElementById('photoBig');

  /* ---------- 平台桥接 ---------- */

  var Cap = window.Capacitor;
  var isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  var Native = (Cap && Cap.Plugins && Cap.Plugins.WatermarkNative) || null;

  /* ---------- 状态 ---------- */

  var STYLES = ['bar', 'banner', 'card'];
  var POSITIONS = ['lb', 'rb', 'lt', 'rt'];
  var COLORS = ['white', 'yellow'];
  var STYLE_NAME = { bar: '竖线', banner: '通栏', card: '卡片' };
  var POS_NAME = { lb: '左下', rb: '右下', lt: '左上', rt: '右上' };
  var COLOR_NAME = { white: '白', yellow: '黄' };

  var state = {
    style: STYLES.indexOf(CFG.DEFAULT_STYLE) >= 0 ? CFG.DEFAULT_STYLE : 'bar',
    pos: POSITIONS.indexOf(CFG.DEFAULT_POS) >= 0 ? CFG.DEFAULT_POS : 'lb',
    color: COLORS.indexOf(CFG.DEFAULT_COLOR) >= 0 ? CFG.DEFAULT_COLOR : 'white',
    geo: false
  };

  var stream = null;
  var facing = 'environment';
  var lastBlob = null;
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
  function stepNote() {
    var v = noteInput.value;
    var m = v.match(/(\d+)(\D*)$/);
    if (!m) {
      toast('备注末尾没有数字，无法 +1');
      return;
    }
    var digits = m[1];
    var next = String(parseInt(digits, 10) + 1);
    while (next.length < digits.length) next = '0' + next;
    noteInput.value = v.slice(0, m.index) + next + m[2];
    onInput();
    haptic();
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

  function buildLines() {
    var out = [{ type: 'time', text: formatStamp(new Date()), level: 0 }];

    var place = placeInput.value.trim();
    if (place) out.push({ type: 'place', text: place, level: 1 });

    if (state.geo && geo.lat !== null) {
      out.push({ type: 'coord', text: formatCoord(geo.lat, geo.lng), level: 2 });
    }

    var note = noteInput.value.trim();
    if (note) out.push({ type: 'note', text: note, level: 1 });

    return out;
  }

  /* ---------- 水印绘制 ---------- */
  /* 所有尺寸按画布宽度等比计算，所以预览与成片完全一致 */

  function sizeOf(lv, S) { return Math.round(S * (lv === 0 ? 1 : (lv === 1 ? 0.86 : 0.72))); }
  function gapOf(lv, S) { return Math.round(S * (lv === 0 ? 1.85 : (lv === 1 ? 1.62 : 1.45))); }
  function fontOf(lv, S) { return (lv === 0 ? '600 ' : '400 ') + sizeOf(lv, S) + 'px ' + FONT; }

  function drawWatermark(ctx, W, H) {
    var lines = buildLines();
    if (!lines.length) return;

    var S = Math.max(9, Math.round(W * 0.040));
    var pad = Math.round(W * 0.045);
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

    var barW = Math.max(3, Math.round(W * 0.005));
    var textGap = Math.round(W * 0.022);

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

  function canvasToJpeg(canvas, cb) {
    if (canvas.toBlob) { canvas.toBlob(cb, 'image/jpeg', JPEG_Q); return; }
    try {
      var dataUrl = canvas.toDataURL('image/jpeg', JPEG_Q);
      var bin = atob(dataUrl.split(',')[1]);
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      cb(new Blob([arr], { type: 'image/jpeg' }));
    } catch (e) { cb(null); }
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

    shotCanvas.width = sw;
    shotCanvas.height = sh;
    var ctx = shotCanvas.getContext('2d');
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
    drawWatermark(ctx, sw, sh);

    busy = true;
    canvasToJpeg(shotCanvas, function (blob) {
      busy = false;
      if (!blob) {
        setStatus('生成图片失败，请重试', true);
        return;
      }
      if (lastBlob && previewImg.src) URL.revokeObjectURL(previewImg.src);
      lastBlob = blob;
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

  function save() {
    if (!lastBlob || busy) return;
    busy = true;
    setStatus('正在保存…');
    doSave().then(function (r) {
      busy = false;
      setStatus('');
      toast((r && r.message) ? r.message : '已保存到相册');
    }).catch(function (e) {
      busy = false;
      setStatus('');
      toast('保存失败：' + ((e && e.message) || '未知错误'), true);
    });
  }

  /* 真正落盘。分享前也复用它，保证相册里有底 */
  function doSave(name) {
    name = name || fileName();

    if (isNative && Native && typeof Native.saveImage === 'function') {
      return blobToBase64(lastBlob).then(function (b64) {
        return Native.saveImage({ base64: b64, fileName: name });
      }).then(function (r) {
        lastSaved = true;
        rememberNote(noteInput.value);
        return r;
      });
    }

    download(name);
    lastSaved = true;
    rememberNote(noteInput.value);
    return Promise.resolve({ message: '已下载' });
  }

  /* 分享：走系统分享面板，里面选微信 → 选群 */
  function share() {
    if (!lastBlob || busy) return;
    var name = fileName();
    busy = true;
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
      busy = false;
      setStatus('');
    }).catch(function (e) {
      busy = false;
      setStatus('');
      toast('分享失败：' + ((e && e.message) || '未知错误'), true);
    });
  }

  /* ---------- 我的照片 ---------- */

  var galleryLoaded = false;

  function openGallery() {
    galleryEl.hidden = false;
    if (galleryLoaded) return;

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

      items.forEach(function (it) {
        var cell = document.createElement('div');
        cell.className = 'gallery-cell';
        var img = document.createElement('img');
        img.alt = '';
        if (it.thumb) img.src = 'data:image/jpeg;base64,' + it.thumb;
        cell.appendChild(img);
        cell.addEventListener('click', function () { showPhoto(it.uri); });
        galleryGrid.appendChild(cell);
      });
    }).catch(function (e) {
      galleryEmpty.hidden = false;
      galleryEmpty.textContent = '读取失败：' + ((e && e.message) || '未知错误');
    });
  }

  function showPhoto(uri) {
    photoView.hidden = false;
    photoBig.removeAttribute('src');
    if (!Native || typeof Native.getPhotoData !== 'function') return;
    Native.getPhotoData({ uri: uri }).then(function (r) {
      if (r && r.data) photoBig.src = 'data:image/jpeg;base64,' + r.data;
    }).catch(function (e) {
      toast('打不开这张图：' + ((e && e.message) || ''), true);
    });
  }

  /* ---------- 方块按钮 ---------- */

  function updateChips() {
    chipStyle.textContent = '版式 ' + STYLE_NAME[state.style];
    chipPos.textContent = '位置 ' + POS_NAME[state.pos];
    chipColor.textContent = '字色 ' + COLOR_NAME[state.color];
    chipGeo.textContent = '坐标 ' + (state.geo ? '开' : '关');
    chipGeo.classList.toggle('on', state.geo);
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

  document.getElementById('btnStep').addEventListener('click', stepNote);

  document.getElementById('btnPhotoClose').addEventListener('click', function () {
    photoView.hidden = true;
    photoBig.removeAttribute('src');
  });

  document.getElementById('btnRetake').addEventListener('click', function () {
    resultEl.hidden = true;
    if (previewImg.src) {
      URL.revokeObjectURL(previewImg.src);
      previewImg.removeAttribute('src');
    }
    lastBlob = null;
    lastSaved = false;
    if (!stream) startCamera();
  });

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

  function onInput() {
    scheduleDraw();
    saveInputsSoon();
  }
  placeInput.addEventListener('input', onInput);
  noteInput.addEventListener('input', onInput);

  window.addEventListener('resize', function () {
    syncPreviewCanvas();
    scheduleDraw();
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
    } else if (resultEl.hidden && galleryEl.hidden) {
      startCamera();
    }
  });

  setInterval(function () {
    if (!resultEl.hidden || !galleryEl.hidden || !stream) return;
    scheduleDraw();
  }, 1000);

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
