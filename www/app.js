(function () {
  'use strict';

  var CFG = window.WM_CONFIG || {};
  var AMAP_KEY = String(CFG.AMAP_KEY || '').trim();
  var JPEG_Q = typeof CFG.JPEG_QUALITY === 'number' ? CFG.JPEG_QUALITY : 0.93;
  var REFRESH_MS = CFG.LOCATION_REFRESH_MS || 60000;
  var MOVE_M = CFG.ADDRESS_MOVE_THRESHOLD_M || 50;

  var video = document.getElementById('video');
  var wmCanvas = document.getElementById('wmPreview');
  var shotCanvas = document.getElementById('canvas');
  var statusEl = document.getElementById('status');
  var customText = document.getElementById('customText');
  var resultEl = document.getElementById('result');
  var previewImg = document.getElementById('preview');
  var toastEl = document.getElementById('toast');

  var stream = null;
  var facing = 'environment';
  var lastBlob = null;
  var busy = false;

  /* 坐标一律保存为 GCJ-02（高德/腾讯地图坐标系），与国内地图显示一致 */
  var geo = { lat: null, lng: null, acc: null, address: '', addressAt: 0, pending: false };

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

  function distanceM(lat1, lng1, lat2, lng2) {
    var R = 6371000;
    var dLat = (lat2 - lat1) * PI / 180;
    var dLng = (lng2 - lng1) * PI / 180;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * PI / 180) * Math.cos(lat2 * PI / 180) *
            Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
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
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      },
      audio: false
    }).then(function (s) {
      stream = s;
      video.srcObject = s;
      return video.play();
    }).then(function () {
      setStatus('');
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

  /* ---------- 定位 + 地址 ---------- */

  function readNativeLocation() {
    return new Promise(function (resolve, reject) {
      if (!Native || typeof Native.getLocation !== 'function') {
        reject(new Error('native-unavailable'));
        return;
      }
      Native.getLocation().then(function (r) {
        if (r && typeof r.latitude === 'number' && r.latitude !== 0) {
          resolve({
            lng: r.longitude,
            lat: r.latitude,
            acc: typeof r.accuracy === 'number' ? r.accuracy : null
          });
        } else {
          reject(new Error((r && r.message) || '定位无结果'));
        }
      }).catch(reject);
    });
  }

  function readWebLocation() {
    return new Promise(function (resolve, reject) {
      if (!navigator.geolocation) {
        reject(new Error('此设备不支持定位'));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        function (pos) {
          resolve({
            lng: pos.coords.longitude,
            lat: pos.coords.latitude,
            acc: pos.coords.accuracy
          });
        },
        function (err) { reject(new Error(err.message || '定位失败')); },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
      );
    });
  }

  function fetchAddress(lng, lat) {
    if (!AMAP_KEY) return Promise.resolve('');

    /* 原生优先：不受 WebView 跨域限制 */
    if (isNative && Native && typeof Native.reverseGeocode === 'function') {
      return Native.reverseGeocode({
        key: AMAP_KEY,
        longitude: lng,
        latitude: lat,
        radius: CFG.AMAP_RADIUS || 200
      }).then(function (r) {
        return (r && r.address) ? r.address : '';
      }).catch(function () { return ''; });
    }

    var url = 'https://restapi.amap.com/v3/geocode/regeo' +
      '?key=' + encodeURIComponent(AMAP_KEY) +
      '&location=' + lng.toFixed(6) + ',' + lat.toFixed(6) +
      '&extensions=base&radius=' + (CFG.AMAP_RADIUS || 200) +
      '&roadlevel=0';
    return fetch(url, { mode: 'cors' }).then(function (res) {
      return res.json();
    }).then(function (json) {
      if (!json || json.status !== '1' || !json.regeocode) return '';
      var a = json.regeocode.formatted_address;
      if (typeof a === 'string' && a) return a;
      if (a && typeof a === 'object') {
        return ['province', 'city', 'district', 'street']
          .map(function (k) { return a[k]; }).filter(Boolean).join('');
      }
      return '';
    }).catch(function () { return ''; });
  }

  function locate(manual) {
    if (geo.pending) return;
    geo.pending = true;
    setStatus('正在定位…');

    var read = (isNative && Native)
      ? readNativeLocation().catch(readWebLocation)
      : readWebLocation();

    read.then(function (raw) {
      var gcj = wgs84ToGcj02(raw.lng, raw.lat);
      var moved = geo.lat === null ? Infinity : distanceM(geo.lat, geo.lng, gcj[1], gcj[0]);

      geo.lng = gcj[0];
      geo.lat = gcj[1];
      geo.acc = raw.acc;

      /* 地址缓存：没明显移动就不重复调接口，省额度 */
      if (moved < MOVE_M && geo.address && !manual) {
        geo.pending = false;
        setStatus('');
        scheduleDraw();
        return null;
      }

      return fetchAddress(geo.lng, geo.lat).then(function (addr) {
        geo.address = addr;
        geo.addressAt = Date.now();
        geo.pending = false;
        if (!AMAP_KEY) {
          setStatus('已定位 · 未配置地图 key，水印显示经纬度');
        } else if (!addr) {
          setStatus('已定位 · 地址解析失败，水印显示经纬度');
        } else {
          setStatus('');
        }
        scheduleDraw();
      });
    }).catch(function (err) {
      geo.pending = false;
      setStatus('定位失败（' + err.message + '），照片不含地点');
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

  /* 返回 [{text, level}]，level 0 最大 */
  function buildLines() {
    var out = [];
    out.push({ text: formatStamp(new Date()), level: 0 });

    if (geo.address) out.push({ text: geo.address, level: 1 });
    if (geo.lat !== null) out.push({ text: formatCoord(geo.lat, geo.lng), level: 2 });

    var custom = customText.value.trim();
    if (custom) out.push({ text: custom, level: 1 });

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
      var fs = lv === 0 ? base : (lv === 1 ? Math.round(base * 0.82) : Math.round(base * 0.70));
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

  document.getElementById('btnLocate').addEventListener('click', function () {
    locate(true);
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

  customText.addEventListener('input', scheduleDraw);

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
      if (geo.lat === null) locate(false);
    }
  });

  /* 预览里的时间每秒走一格 */
  setInterval(function () {
    if (!resultEl.hidden || !stream) return;
    scheduleDraw();
  }, 1000);

  /* ---------- 启动 ---------- */

  function boot() {
    setStatus('正在启动相机…');
    var ask = (isNative && Native && typeof Native.ensurePermissions === 'function')
      ? Native.ensurePermissions().catch(function () { return null; })
      : Promise.resolve(null);

    ask.then(function () {
      startCamera();
      locate(false);
    });
  }

  boot();
})();
