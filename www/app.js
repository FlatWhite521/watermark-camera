(function () {
  'use strict';

  var CFG = window.WM_CONFIG || {};
  var JPEG_Q = typeof CFG.JPEG_QUALITY === 'number' ? CFG.JPEG_QUALITY : 0.95;
  var REQ_W = CFG.REQUEST_WIDTH || 3840;
  var REQ_H = CFG.REQUEST_HEIGHT || 2160;
  var SHOW_INFO = CFG.SHOW_CAMERA_INFO !== false;

  var video = document.getElementById('video');
  var wmCanvas = document.getElementById('wmPreview');
  var shotCanvas = document.getElementById('canvas');
  var statusEl = document.getElementById('status');
  var placeInput = document.getElementById('placeText');
  var noteInput = document.getElementById('noteText');
  var resultEl = document.getElementById('result');
  var previewImg = document.getElementById('preview');
  var toastEl = document.getElementById('toast');

  var stream = null;
  var facing = 'environment';
  var lastBlob = null;
  var busy = false;
  /* 实际拿到的取流参数，用于诊断画质 */
  var camInfo = { w: 0, h: 0, hasTakePhoto: false };

  /* ---------- 平台桥接 ---------- */

  var Cap = window.Capacitor;
  var isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  var Native = (Cap && Cap.Plugins && Cap.Plugins.WatermarkNative) || null;

  /* ---------- 通用工具 ---------- */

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
    if (navigator.vibrate) { try { navigator.vibrate(18); } catch (e) {} }
  }

  /* ---------- 输入记忆 ---------- */
  /* 地点和备注存在本机，下次打开还是上次那份，不用重打 */

  var STORE_KEY = 'wm.inputs.v1';

  function loadInputs() {
    try {
      var s = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      if (s.place) placeInput.value = s.place;
      if (s.note) noteInput.value = s.note;
    } catch (e) {}
  }

  var saveTimer = null;
  function saveInputsSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify({
          place: placeInput.value.trim(),
          note: noteInput.value.trim()
        }));
      } catch (e) {}
    }, 400);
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
        /* 让摄像头持续自动对焦；不支持的机型会被忽略，不影响取流 */
        advanced: [{ focusMode: 'continuous' }]
      },
      audio: false
    }).then(function (s) {
      stream = s;
      video.srcObject = s;

      var track = s.getVideoTracks && s.getVideoTracks()[0];
      var st = (track && track.getSettings) ? track.getSettings() : {};
      camInfo.w = st.width || 0;
      camInfo.h = st.height || 0;

      /* ImageCapture 能拿到传感器全分辨率照片，比从视频流抓帧清晰得多。
         Android WebView 不一定支持，先探一下再决定用不用 */
      camInfo.hasTakePhoto = false;
      try {
        if (track && typeof window.ImageCapture === 'function') {
          var ic = new window.ImageCapture(track);
          camInfo.hasTakePhoto = typeof ic.takePhoto === 'function';
        }
      } catch (e) {}

      return video.play();
    }).then(function () {
      /* 播放后 video 元素上的尺寸更可靠，用它覆盖一次 */
      if (video.videoWidth) {
        camInfo.w = video.videoWidth;
        camInfo.h = video.videoHeight;
      }
      if (SHOW_INFO && camInfo.w) {
        setStatus('画面 ' + camInfo.w + '×' + camInfo.h +
                  (camInfo.hasTakePhoto ? ' · 支持高清抓图' : ''));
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

  /* 返回 [{text, level}]，level 0 最大 */
  function buildLines() {
    var out = [{ text: formatStamp(new Date()), level: 0 }];

    var place = placeInput.value.trim();
    if (place) out.push({ text: place, level: 1 });

    var note = noteInput.value.trim();
    if (note) out.push({ text: note, level: 2 });

    return out;
  }

  /* ---------- 水印绘制 ---------- */
  /* 所有尺寸都以画布宽度为基准，因此预览与成片比例完全一致 */

  function drawWatermark(ctx, w, h) {
    var lines = buildLines();
    if (!lines.length) return;

    var pad = Math.round(w * 0.045);
    var base = Math.round(w * 0.040);
    var barW = Math.max(4, Math.round(w * 0.005));

    function gapFor(lv) { return Math.round(base * (lv === 0 ? 1.75 : 1.5)); }

    var blockH = 0;
    for (var k = 0; k < lines.length; k++) blockH += gapFor(lines[k].level);

    var top = h - pad - blockH;
    var textX = pad + barW + Math.round(w * 0.022);

    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillRect(pad, top, barW, blockH);
    ctx.restore();

    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = Math.round(base * 0.35);
    ctx.shadowOffsetY = Math.round(base * 0.06);
    ctx.fillStyle = '#ffffff';

    var y = top;
    for (var i = 0; i < lines.length; i++) {
      var lv = lines[i].level;
      var fs = lv === 0 ? base : (lv === 1 ? Math.round(base * 0.88) : Math.round(base * 0.76));
      var gap = gapFor(lv);
      ctx.font = (lv === 0 ? '600 ' : '400 ') + fs +
        'px system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(lines[i].text, textX, y + gap / 2);
      y += gap;
    }
    ctx.restore();
  }

  /* ---------- 取景界面实时水印 ---------- */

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
    if (wmCanvas.width && wmCanvas.height) {
      drawWatermark(ctx, wmCanvas.width, wmCanvas.height);
    }
  }

  function scheduleDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(drawPreview);
  }

  /* ---------- 拍照 ---------- */

  function canvasToJpeg(canvas, cb) {
    if (canvas.toBlob) {
      canvas.toBlob(cb, 'image/jpeg', JPEG_Q);
      return;
    }
    try {
      var dataUrl = canvas.toDataURL('image/jpeg', JPEG_Q);
      var bin = atob(dataUrl.split(',')[1]);
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      cb(new Blob([arr], { type: 'image/jpeg' }));
    } catch (e) {
      cb(null);
    }
  }

  function capture() {
    if (busy) return;
    var vw = video.videoWidth;
    var vh = video.videoHeight;
    if (!vw || !vh) {
      setStatus('画面还没准备好，稍等一下再按', true);
      return;
    }

    /* 按预览显示比例裁切，所见即所得 */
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
      previewImg.src = URL.createObjectURL(blob);
      resultEl.hidden = false;
      haptic();

      /* 诊断用：源分辨率 → 成片分辨率。数字小说明是裁切损失，数字虚说明是对焦问题 */
      if (SHOW_INFO) {
        toast(camInfo.w + '×' + camInfo.h + ' → ' + sw + '×' + sh);
      }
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
    var name = fileName();

    /* 原生：直接写 MediaStore，进系统相册 */
    if (isNative && Native && typeof Native.saveImage === 'function') {
      busy = true;
      setStatus('正在保存…');
      blobToBase64(lastBlob).then(function (b64) {
        return Native.saveImage({ base64: b64, fileName: name });
      }).then(function (r) {
        busy = false;
        setStatus('');
        toast((r && r.message) ? r.message : '已保存到相册');
      }).catch(function (e) {
        busy = false;
        setStatus('');
        toast('保存失败：' + ((e && e.message) || '未知错误'), true);
      });
      return;
    }

    /* 网页：优先系统分享 */
    var file = new File([lastBlob], name, { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).then(function () {
        toast('已发送');
      }).catch(function (e) {
        if (!e || e.name !== 'AbortError') download(name);
      });
      return;
    }
    download(name);
  }

  /* ---------- 事件 ---------- */

  document.getElementById('btnShutter').addEventListener('click', capture);

  document.getElementById('btnFlip').addEventListener('click', function () {
    facing = facing === 'environment' ? 'user' : 'environment';
    startCamera();
  });

  /* 右侧按钮：把光标送进地点框，方便换个地方就改 */
  document.getElementById('btnPlace').addEventListener('click', function () {
    placeInput.focus();
    try {
      placeInput.setSelectionRange(placeInput.value.length, placeInput.value.length);
    } catch (e) {}
  });

  document.getElementById('btnRetake').addEventListener('click', function () {
    resultEl.hidden = true;
    if (previewImg.src) {
      URL.revokeObjectURL(previewImg.src);
      previewImg.removeAttribute('src');
    }
    lastBlob = null;
    if (!stream) startCamera();
  });

  document.getElementById('btnSave').addEventListener('click', save);

  function onInput() {
    scheduleDraw();
    saveInputsSoon();
  }
  placeInput.addEventListener('input', onInput);
  noteInput.addEventListener('input', onInput);

  /* 键盘弹出/收起、旋转都会改变取景区尺寸，跟着重算 */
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
    } else if (resultEl.hidden) {
      startCamera();
    }
  });

  /* 预览里的时间每秒走一格 */
  setInterval(function () {
    if (!resultEl.hidden || !stream) return;
    scheduleDraw();
  }, 1000);

  /* ---------- 启动 ---------- */

  function boot() {
    loadInputs();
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
