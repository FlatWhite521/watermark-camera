(function () {
  'use strict';

  var CFG = window.WM_CONFIG || {};
  var JPEG_Q = typeof CFG.JPEG_QUALITY === 'number' ? CFG.JPEG_QUALITY : 0.95;
  var REQ_W = CFG.REQUEST_WIDTH || 3840;
  var REQ_H = CFG.REQUEST_HEIGHT || 2160;
  var SHOW_INFO = CFG.SHOW_CAMERA_INFO === true;

  var FONT = 'system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';

  /* ---------- DOM ---------- */

  var stageEl = document.getElementById('stage');
  var video = document.getElementById('video');
  var wmCanvas = document.getElementById('wmPreview');
  var gridOverlay = document.getElementById('gridOverlay');
  var focusRingEl = document.getElementById('focusRing');
  var zoomBadgeEl = document.getElementById('zoomBadge');
  var splashMask = document.getElementById('splashMask');
  var btnOrient = document.getElementById('btnOrient');
  var btnFlash = document.getElementById('btnFlash');
  var btnShutter = document.getElementById('btnShutter');
  var btnGallery = document.getElementById('btnGallery');
  var galleryThumbImg = document.getElementById('galleryThumbImg');
  var galleryThumbIcon = document.getElementById('galleryThumbIcon');
  var btnSettings = document.getElementById('btnSettings');
  var notePill = document.getElementById('notePill');
  var btnPillDown = document.getElementById('btnPillDown');
  var btnPillText = document.getElementById('btnPillText');
  var btnPillUp = document.getElementById('btnPillUp');
  var btnFlip = document.getElementById('btnFlip');
  var settingsMask = document.getElementById('settingsMask');
  var setTagInput = document.getElementById('setTagInput');
  var setScaleGroup = document.getElementById('setScaleGroup');
  var btnSetSec = document.getElementById('btnSetSec');
  var btnSetGrid = document.getElementById('btnSetGrid');
  var btnSetDirect = document.getElementById('btnSetDirect');
  var btnSetVol = document.getElementById('btnSetVol');
  var shotCanvas = document.getElementById('canvas');
  var statusEl = document.getElementById('status');
  var placeInput = document.getElementById('placeText');
  var noteInput = document.getElementById('noteText');
  var resultEl = document.getElementById('result');
  var previewCanvas = document.getElementById('preview');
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
  var galleryTitle = document.getElementById('galleryTitle');
  var btnGalleryBack = document.getElementById('btnGalleryBack');
  var btnGalleryImport = document.getElementById('btnGalleryImport');
  var btnGallerySelect = document.getElementById('btnGallerySelect');
  var gallerySearch = document.getElementById('gallerySearch');
  var btnSearchClear = document.getElementById('btnSearchClear');
  var galleryBar = document.getElementById('galleryBar');
  var btnGalleryAll = document.getElementById('btnGalleryAll');
  var btnGalleryCollage = document.getElementById('btnGalleryCollage');
  var btnGalleryDelete = document.getElementById('btnGalleryDelete');
  var importInput = document.getElementById('importInput');
  var collageMask = document.getElementById('collageMask');
  var photoView = document.getElementById('photoView');
  var photoBig = document.getElementById('photoBig');
  var confirmMask = document.getElementById('confirmMask');
  var confirmTitle = document.getElementById('confirmTitle');
  var confirmDesc = document.getElementById('confirmDesc');

  var editorEl = document.getElementById('editor');
  var editCanvas = document.getElementById('editCanvas');
  var editTime = document.getElementById('editTime');
  var editPlace = document.getElementById('editPlace');
  var editNote = document.getElementById('editNote');

  /* ---------- 平台桥接 ---------- */

  var Cap = window.Capacitor;
  var isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  var Native = (Cap && Cap.Plugins && Cap.Plugins.WatermarkNative) || null;
  var useNativeCamera = !!(isNative && Native && typeof Native.startNativeCamera === 'function');

  /* ---------- 状态 ---------- */

  var STYLES = ['punch', 'bar', 'banner', 'card', 'frame'];
  var POSITIONS = ['lb', 'rb', 'lt', 'rt'];
  var COLORS = ['white', 'yellow'];
  var STYLE_NAME = { punch: '打卡', bar: '竖线', banner: '通栏', card: '卡片', frame: '白框' };
  var POS_NAME = { lb: '左下', rb: '右下', lt: '左上', rt: '右上' };
  var COLOR_NAME = { white: '白', yellow: '黄' };

  var SCALE_MAP = { s: 0.84, m: 1.0, l: 1.18 };

  var state = {
    style: STYLES.indexOf(CFG.DEFAULT_STYLE) >= 0 ? CFG.DEFAULT_STYLE : 'bar',
    pos: POSITIONS.indexOf(CFG.DEFAULT_POS) >= 0 ? CFG.DEFAULT_POS : 'lb',
    color: COLORS.indexOf(CFG.DEFAULT_COLOR) >= 0 ? CFG.DEFAULT_COLOR : 'white',
    geo: false,
    autoStep: false,
    brand: true,
    tag: '打卡',
    scale: 'm',
    showSec: false,
    grid: false,
    directSave: false,
    volShutter: true
  };

  function scaleFactor() {
    return SCALE_MAP[state.scale] || 1.0;
  }

  var stream = null;
  var nativeCamActive = false;
  var facing = 'environment';
  var orientMode = 'portrait';
  var FLASH_MODES = ['off', 'auto', 'on', 'torch'];
  var FLASH_NAME = { off: '闪光 关', auto: '闪光 自动', on: '闪光 开', torch: '补光 常亮' };
  var flashMode = 'off';
  var minZoom = 1;
  var maxZoom = 1;
  var zoomRatio = 1;
  var hasShot = false;
  var shotIsCollage = false;
  var nativeShotActive = false;
  var nativeShotImg = null;
  var nativeShotW = 0;
  var nativeShotH = 0;
  var nativeShotSnap = null;
  var nativeOverlayB64 = '';
  var shotSeq = 0;
  var shotBlobPromise = null;
  var shotB64Promise = null;
  var rawBlobPromise = null;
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
      if (typeof s.tag === 'string' && s.tag.trim()) state.tag = s.tag.trim().slice(0, 6);
      if (SCALE_MAP[s.scale]) state.scale = s.scale;
      if (typeof s.showSec === 'boolean') state.showSec = s.showSec;
      if (typeof s.grid === 'boolean') state.grid = s.grid;
      if (typeof s.directSave === 'boolean') state.directSave = s.directSave;
      if (typeof s.volShutter === 'boolean') state.volShutter = s.volShutter;
    } catch (e) {}
  }

  function saveState() {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({
        style: state.style,
        pos: state.pos,
        color: state.color,
        auto: state.autoStep,
        brand: state.brand,
        tag: state.tag,
        scale: state.scale,
        showSec: state.showSec,
        grid: state.grid,
        directSave: state.directSave,
        volShutter: state.volShutter
      }));
    } catch (e) {}
  }

  function applyCameraIndicators() {
    if (gridOverlay) gridOverlay.hidden = !state.grid;
    if (btnShutter) btnShutter.classList.toggle('direct-on', !!state.directSave);
  }

  function setGalleryThumb(b64) {
    if (!galleryThumbImg || !galleryThumbIcon || !btnGallery) return;
    if (b64) {
      galleryThumbImg.src = 'data:image/jpeg;base64,' + b64;
      galleryThumbImg.hidden = false;
      galleryThumbIcon.hidden = true;
      btnGallery.classList.add('has-thumb');
    } else {
      galleryThumbImg.removeAttribute('src');
      galleryThumbImg.hidden = true;
      galleryThumbIcon.hidden = false;
      btnGallery.classList.remove('has-thumb');
    }
  }

  function refreshLatestThumb() {
    if (!isNative || !Native || typeof Native.listPhotos !== 'function') return;
    Native.listPhotos({ offset: 0, limit: 1, query: '' }).then(function (r) {
      var list = (r && r.photos) || [];
      setGalleryThumb(list.length && list[0].thumb ? list[0].thumb : '');
    }).catch(function () {});
  }

  function openSheet(mask) {
    if (!mask) return;
    mask.hidden = false;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        mask.classList.add('open');
      });
    });
    syncVolumeShutter();
  }

  function closeSheet(mask) {
    if (!mask || mask.hidden) return;
    mask.classList.remove('open');
    setTimeout(function () {
      if (!mask.classList.contains('open')) {
        mask.hidden = true;
        syncVolumeShutter();
      }
    }, 200);
  }

  function syncVolumeShutter() {
    if (!isNative || !Native || typeof Native.setVolumeShutter !== 'function') return;
    var active = !!(state.volShutter &&
      resultEl.hidden && galleryEl.hidden && editorEl.hidden &&
      settingsMask.hidden && historyMask.hidden && confirmMask.hidden && collageMask.hidden);
    Native.setVolumeShutter({ enabled: active }).catch(function () {});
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

  function updateNotePill() {
    if (!notePill) return;
    var v = noteInput.value.trim();
    if (!v) {
      notePill.hidden = true;
      return;
    }
    btnPillText.textContent = v;
    notePill.hidden = false;
  }

  function updateOrientBtn() {
    if (!btnOrient) return;
    var isLand = (orientMode === 'landscape');
    btnOrient.classList.toggle('on', isLand);
    document.documentElement.classList.toggle('is-landscape', isLand);
  }

  function toggleOrientation() {
    orientMode = (orientMode === 'landscape') ? 'portrait' : 'landscape';
    updateOrientBtn();
    if (isNative && Native && typeof Native.setOrientation === 'function') {
      Native.setOrientation({ mode: orientMode }).then(function () {
        setTimeout(function () {
          syncPreviewCanvas();
          syncNativeBounds();
          scheduleDraw();
        }, 280);
      }).catch(function () {});
    }
  }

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
        closeSheet(historyMask);
      });

      historyList.appendChild(row);
    });
  }

  /* 备注末尾数字步进（+1 / -1），保留前导零位数 */
  function stepNote(delta, silent) {
    var d = typeof delta === 'number' ? delta : 1;
    var v = noteInput.value;
    var m = v.match(/(\d+)(\D*)$/);
    if (!m) {
      if (!silent) toast('备注末尾没有数字，无法 ' + (d > 0 ? '+1' : '-1'));
      return false;
    }
    var digits = m[1];
    var num = parseInt(digits, 10) + d;
    if (num < 0) {
      if (!silent) toast('备注数字已经是 0');
      return false;
    }
    var next = String(num);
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

  function isCameraRunning() {
    return useNativeCamera ? nativeCamActive : !!stream;
  }

  var FLASH_SVG = {
    off: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" opacity="0.45"/><line x1="3" y1="3" x2="21" y2="21"/></svg>',
    auto: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L4 13h6l-1 9 8-11h-6l1-9z"/><text x="16.5" y="21" font-size="8" font-weight="700" fill="currentColor" stroke="none">A</text></svg>',
    on: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
    torch: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>'
  };

  function updateFlashBtn() {
    if (!btnFlash) return;
    btnFlash.innerHTML = FLASH_SVG[flashMode] || FLASH_SVG.off;
    btnFlash.classList.toggle('on', flashMode !== 'off');
  }

  var splashDismissed = false;
  function dismissSplash() {
    if (splashDismissed || !splashMask) return;
    splashDismissed = true;
    splashMask.classList.add('out');
    setTimeout(function () {
      if (splashMask && splashMask.parentNode) {
        splashMask.parentNode.removeChild(splashMask);
      }
      splashMask = null;
    }, 300);
  }

  function getStageBounds() {
    var r = stageEl.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }

  function syncNativeBounds() {
    if (!useNativeCamera || !nativeCamActive) return;
    var b = getStageBounds();
    if (b.width > 0 && b.height > 0 && typeof Native.setCameraBounds === 'function') {
      Native.setCameraBounds(b).catch(function () {});
    }
  }

  function stopCamera() {
    if (useNativeCamera) {
      nativeCamActive = false;
      document.documentElement.classList.remove('native-cam');
      if (typeof Native.stopNativeCamera === 'function') {
        Native.stopNativeCamera().catch(function () {});
      }
      return;
    }
    if (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
    }
  }

  function startCamera() {
    if (useNativeCamera) {
      var b = getStageBounds();
      Native.startNativeCamera({
        facing: facing,
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height
      }).then(function (r) {
        nativeCamActive = true;
        document.documentElement.classList.add('native-cam');
        minZoom = (r && typeof r.minZoom === 'number') ? r.minZoom : 1;
        maxZoom = (r && typeof r.maxZoom === 'number') ? r.maxZoom : 1;
        zoomRatio = Math.max(minZoom, Math.min(maxZoom, 1));
        if (btnFlash) {
          btnFlash.hidden = !(r && r.hasFlash);
          updateFlashBtn();
        }
        setStatus('');
        syncPreviewCanvas();
        scheduleDraw();
        setTimeout(syncNativeBounds, 120);
        setTimeout(dismissSplash, 80);
      }).catch(function (err) {
        nativeCamActive = false;
        document.documentElement.classList.remove('native-cam');
        setStatus((err && err.message) || '相机启动失败', true);
        dismissSplash();
      });
      return;
    }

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
      video.classList.toggle('mirror', facing === 'user');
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
    var hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes()) +
             (state.showSec ? (':' + pad2(d.getSeconds())) : '');
    if (CFG.TEXT && CFG.TEXT.dateFormat === 'iso') {
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
             ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
    }
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
           ' 星期' + '日一二三四五六'.charAt(d.getDay()) + ' ' + hm;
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
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) +
           (state.showSec ? (':' + pad2(d.getSeconds())) : '');
  }

  /* ---------- 打卡版式 ---------- */
  /* 结构：黄色标签 + 大号时间 / 地址(自动折行) / 日期 / 备注(黄底黑字) / 坐标 */

  function drawPunch(ctx, W, H) {
    var pos = state.pos;
    var alignRight = (pos === 'rb' || pos === 'rt');
    var atTop = (pos === 'lt' || pos === 'rt');

    /* 以短边为基准，叠加用户字号档位 */
    var S = Math.min(W, H);
    var k = scaleFactor();

    var pad = Math.round(S * 0.037);
    var barW = Math.max(3, Math.round(S * 0.0055));
    var barGap = Math.round(S * 0.014);

    var fsTime = Math.round(S * 0.072 * k);
    var fsTag = Math.round(S * 0.036 * k);
    var fsPlace = Math.round(S * 0.031 * k);
    var fsDate = Math.round(S * 0.026 * k);
    var fsNote = Math.round(S * 0.026 * k);
    var fsCoord = Math.round(S * 0.021 * k);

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
    var tagLabel = (state.tag && state.tag.trim()) ? state.tag.trim() : '打卡';
    ctx.save();
    ctx.font = '600 ' + fsTag + 'px ' + FONT;
    var tagTextW = ctx.measureText(tagLabel).width;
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

    var notePadX = Math.round(fsNote * 0.24);
    ctx.font = '400 ' + fsNote + 'px ' + FONT;
    var noteLines = note ? wrapText(ctx, note, Math.max(40, maxTextW - notePadX * 2)) : [];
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
    if (noteLines.length) blockH += gapBeforeNote + noteLines.length * rowNoteH;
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
    ctx.fillText(tagLabel, rowLeft + tagPadX, tagTop + tagH / 2 + Math.round(fsTag * 0.04));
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

    /* 备注：黄底黑字（超长自动折行） */
    if (noteLines.length) {
      y += gapBeforeNote;
      ctx.save();
      ctx.font = '400 ' + fsNote + 'px ' + FONT;
      ctx.textBaseline = 'middle';
      var qh = Math.round(fsNote * 1.42);
      for (var ni = 0; ni < noteLines.length; ni++) {
        var nw = ctx.measureText(noteLines[ni]).width;
        var nx = alignRight ? (contentRight - nw) : contentLeft;
        ctx.fillStyle = '#F7D046';
        roundRect(ctx, nx - notePadX, y + (rowNoteH - qh) / 2, nw + notePadX * 2, qh, Math.round(fsNote * 0.18));
        ctx.fill();
        ctx.fillStyle = '#141414';
        ctx.fillText(noteLines[ni], nx, y + rowNoteH / 2 + Math.round(fsNote * 0.04));
        y += rowNoteH;
      }
      ctx.restore();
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

  /* ---------- 白框版式（徕卡/影展风格底部信息栏） ---------- */

  function drawFrame(ctx, W, H) {
    var S = Math.min(W, H);
    var k = scaleFactor();
    var barH = Math.round(S * 0.145 * k);
    var padX = Math.round(S * 0.042);
    var topY = H - barH;

    var now = curNow();
    var timeStr = formatClock(now);
    var dateStr = formatDateDot(now);
    var place = curPlace();
    var note = curNote();
    var coord = (state.geo && geo.lat !== null) ? formatCoord(geo.lat, geo.lng) : '';

    ctx.save();
    ctx.fillStyle = (state.color === 'yellow') ? '#FFFBF0' : '#FFFFFF';
    ctx.fillRect(0, topY, W, barH);

    ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
    ctx.fillRect(0, topY, W, Math.max(1, Math.round(S * 0.0018)));

    var fsTime = Math.round(S * 0.044 * k);
    var fsDate = Math.round(S * 0.021 * k);
    var fsPlace = Math.round(S * 0.028 * k);
    var fsNote = Math.round(S * 0.022 * k);

    /* 右侧：时间 + 日期 */
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#141414';
    ctx.font = '600 ' + fsTime + 'px ' + FONT;
    var timeW = ctx.measureText(timeStr).width;
    ctx.fillText(timeStr, W - padX, topY + barH * 0.37);

    ctx.fillStyle = '#666666';
    ctx.font = '400 ' + fsDate + 'px ' + FONT;
    var dateW = ctx.measureText(dateStr).width;
    ctx.fillText(dateStr, W - padX, topY + barH * 0.72);

    var rightBlockW = Math.max(timeW, dateW);
    var leftMaxW = Math.max(60, W - padX * 2 - rightBlockW - Math.round(S * 0.04));

    /* 左侧：地点 + 备注标签/坐标 */
    ctx.textAlign = 'left';
    var titleText = place || (state.brand ? '水印相机' : '');
    if (titleText) {
      ctx.fillStyle = '#141414';
      ctx.font = '600 ' + fsPlace + 'px ' + FONT;
      var tLines = wrapText(ctx, titleText, leftMaxW);
      var shownTitle = tLines[0] + (tLines.length > 1 ? '…' : '');
      var titleY = (note || coord) ? (topY + barH * 0.35) : (topY + barH * 0.5);
      ctx.fillText(shownTitle, padX, titleY);
    }

    var subX = padX;
    var subY = titleText ? (topY + barH * 0.72) : (topY + barH * 0.5);
    if (note) {
      ctx.font = '600 ' + fsNote + 'px ' + FONT;
      var nw = Math.min(ctx.measureText(note).width, leftMaxW - 12);
      var qx = Math.round(fsNote * 0.32);
      var qh = Math.round(fsNote * 1.42);
      ctx.fillStyle = '#F7D046';
      roundRect(ctx, subX, subY - qh / 2, nw + qx * 2, qh, Math.round(fsNote * 0.22));
      ctx.fill();
      ctx.fillStyle = '#141414';
      ctx.fillText(note, subX + qx, subY + Math.round(fsNote * 0.03), leftMaxW - qx * 2);
      subX += nw + qx * 2 + Math.round(fsNote * 0.5);
    }

    if (coord && subX < padX + leftMaxW - 40) {
      ctx.fillStyle = '#777777';
      ctx.font = '400 ' + Math.round(fsDate * 0.9) + 'px ' + FONT;
      ctx.fillText(coord, subX, subY, Math.max(40, padX + leftMaxW - subX));
    }
    ctx.restore();
  }

  /* 右下角品牌角标：竖线 + 两条横杠 + 名字 */
  function drawBrandMark(ctx, W, H) {
    if (!state.brand || state.style === 'frame') return;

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
    if (state.style === 'frame') {
      drawFrame(ctx, W, H);
      return;
    }

    var lines = buildLines();
    if (!lines.length) return;

    var shortSide = Math.min(W, H);
    var S = Math.max(9, Math.round(shortSide * 0.040 * scaleFactor()));
    var pad = Math.round(shortSide * 0.037);
    var style = state.style;
    var pos = state.pos;
    var alignRight = (pos === 'rb' || pos === 'rt');
    var atTop = (pos === 'lt' || pos === 'rt');

    var barW = Math.max(3, Math.round(shortSide * 0.0055));
    var textGap = Math.round(shortSide * 0.018);

    var hPad, vPad, maxTextW;
    if (style === 'card') {
      hPad = Math.round(S * 0.8);
      vPad = Math.round(S * 0.7);
      maxTextW = W - pad * 2 - hPad * 2;
    } else if (style === 'banner') {
      hPad = pad;
      vPad = Math.round(S * 0.65);
      maxTextW = W - hPad * 2;
    } else {
      hPad = barW + textGap;
      vPad = 0;
      maxTextW = W - pad * 2 - hPad;
    }

    /* 超长文本折行并量宽 */
    var drawLines = [], widths = [], gaps = [], blockH = 0, i, lv;
    for (i = 0; i < lines.length; i++) {
      lv = lines[i].level;
      var lineFs = sizeOf(lv, S);
      var noteExtra = (lines[i].type === 'note') ? Math.round(lineFs * 0.22) * 2 : 0;
      var lineMaxW = Math.max(40, maxTextW - noteExtra);
      ctx.save();
      ctx.font = fontOf(lv, S);
      var parts = wrapText(ctx, lines[i].text, lineMaxW);
      for (var j = 0; j < parts.length; j++) {
        drawLines.push({ type: lines[i].type, text: parts[j], level: lv });
        widths.push(ctx.measureText(parts[j]).width);
        var g = gapOf(lv, S);
        gaps.push(g);
        blockH += g;
      }
      ctx.restore();
    }
    var maxW = 0;
    for (i = 0; i < widths.length; i++) if (widths[i] > maxW) maxW = widths[i];

    var boxW, boxH;
    if (style === 'card') {
      boxW = maxW + hPad * 2;
      boxH = blockH + vPad * 2;
    } else if (style === 'banner') {
      boxW = W;
      boxH = blockH + vPad * 2;
    } else {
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
    for (i = 0; i < drawLines.length; i++) {
      lv = drawLines[i].level;
      var fs = sizeOf(lv, S);
      var cy = y + gaps[i] / 2;
      var tx = alignRight
        ? (boxLeft + boxW - hPad - widths[i])
        : (boxLeft + hPad);

      ctx.save();
      ctx.font = fontOf(lv, S);
      ctx.textBaseline = 'middle';

      if (drawLines[i].type === 'note') {
        /* 备注：黄底黑字，一眼能看见 */
        var qx = Math.round(fs * 0.22);
        ctx.fillStyle = '#F7D046';
        roundRect(ctx, tx - qx, cy - fs * 0.70, widths[i] + qx * 2, fs * 1.40, Math.round(fs * 0.18));
        ctx.fill();
        ctx.fillStyle = '#141414';
        ctx.fillText(drawLines[i].text, tx, cy);
      } else {
        ctx.fillStyle = textColor;
        if (style !== 'card') {
          ctx.shadowColor = 'rgba(0,0,0,0.78)';
          ctx.shadowBlur = Math.round(S * 0.35);
          ctx.shadowOffsetY = Math.round(S * 0.06);
        }
        ctx.fillText(drawLines[i].text, tx, cy);
      }
      ctx.restore();

      y += gaps[i];
    }
  }

  /* ---------- 取景预览 ---------- */

  var drawQueued = false;

  function syncPreviewCanvas() {
    var w = stageEl.clientWidth || video.clientWidth;
    var h = stageEl.clientHeight || video.clientHeight;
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
  var overlayCanvas = document.createElement('canvas');

  function buildOverlayBase64(w, h, snap) {
    var maxSide = 1440;
    var ow = w;
    var oh = h;
    if (Math.max(ow, oh) > maxSide) {
      var r = maxSide / Math.max(ow, oh);
      ow = Math.max(1, Math.round(ow * r));
      oh = Math.max(1, Math.round(oh * r));
    }
    overlayCanvas.width = ow;
    overlayCanvas.height = oh;
    var octx = overlayCanvas.getContext('2d');
    octx.clearRect(0, 0, ow, oh);
    contentSource = snap;
    drawWatermark(octx, ow, oh);
    contentSource = null;
    var url = overlayCanvas.toDataURL('image/png');
    return url.substring(url.indexOf(',') + 1);
  }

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

  function renderResultPreview() {
    if (!hasShot) return;
    var box = previewCanvas.parentNode;
    var bw = box.clientWidth;
    var bh = box.clientHeight;
    if (bw <= 0 || bh <= 0) return;

    var sw = nativeShotActive ? (nativeShotImg ? nativeShotImg.width : nativeShotW) : shotCanvas.width;
    var sh = nativeShotActive ? (nativeShotImg ? nativeShotImg.height : nativeShotH) : shotCanvas.height;
    if (!sw || !sh) return;

    var scale = Math.min(bw / sw, bh / sh);
    var cssW = Math.max(1, Math.round(sw * scale));
    var cssH = Math.max(1, Math.round(sh * scale));
    var dpr = Math.min(window.devicePixelRatio || 1, 2);

    previewCanvas.style.width = cssW + 'px';
    previewCanvas.style.height = cssH + 'px';
    previewCanvas.width = Math.max(1, Math.round(cssW * dpr));
    previewCanvas.height = Math.max(1, Math.round(cssH * dpr));

    var pctx = previewCanvas.getContext('2d');
    if (nativeShotActive && nativeShotImg) {
      pctx.drawImage(nativeShotImg, 0, 0, previewCanvas.width, previewCanvas.height);
      contentSource = nativeShotSnap;
      drawWatermark(pctx, previewCanvas.width, previewCanvas.height);
      contentSource = null;
    } else if (shotCanvas.width && shotCanvas.height) {
      pctx.drawImage(shotCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
    }
  }

  function finishCapture(sw, sh) {
    shotCanvas.width = sw;
    shotCanvas.height = sh;
    var ctx = shotCanvas.getContext('2d');
    ctx.drawImage(rawCanvas, 0, 0);
    drawWatermark(ctx, sw, sh);

    var seq = ++shotSeq;
    hasShot = true;
    shotIsCollage = false;
    lastSaved = false;
    shotBlobPromise = null;
    shotB64Promise = null;
    rawBlobPromise = null;

    /* 连拍直存模式：不弹出预览确认，直接写入相册 */
    if (state.directSave) {
      setBusy(true);
      setStatus('正在直存…');
      doSave().then(function () {
        setBusy(false);
        setStatus('');
        hasShot = false;
        shotBlobPromise = null;
        shotB64Promise = null;
        rawBlobPromise = null;
        toast('已直存到相册');
        if (state.autoStep) stepNote(1, true);
      }).catch(function (e) {
        setBusy(false);
        setStatus('');
        toast('直存失败：' + ((e && e.message) || '未知错误'), true);
      });
      return;
    }

    /* 立即显示预览，不再阻塞等待大图编码 */
    resultEl.hidden = false;
    syncVolumeShutter();
    renderResultPreview();
    if (SHOW_INFO) toast(sw + '×' + sh);

    /* 后台预热成片 Base64；原生 CameraX 模式下原图已由原生缓存，无需前端再编码 */
    setTimeout(function () {
      if (seq !== shotSeq || resultEl.hidden) return;
      shotBlobPromise = canvasToJpeg(shotCanvas, JPEG_Q);
      shotB64Promise = shotBlobPromise.then(function (blob) {
        return blob ? blobToBase64(blob) : '';
      });
      if (!useNativeCamera) {
        shotBlobPromise.then(function () {
          if (seq !== shotSeq || resultEl.hidden || rawBlobPromise) return;
          rawBlobPromise = canvasToJpeg(rawCanvas, 0.90);
        });
      }
    }, 30);
  }

  function capture() {
    if (busy) return;

    if (useNativeCamera && typeof Native.saveWithOverlay === 'function') {
      if (!nativeCamActive) {
        setStatus('相机还没准备好，稍等一下再按', true);
        return;
      }
      var snap = {
        place: placeInput.value.trim(),
        note: noteInput.value.trim(),
        now: new Date()
      };
      flash();
      haptic();
      setBusy(true);
      Native.takeNativePhoto().then(function (r) {
        if (!r || !r.preview || !r.width || !r.height) throw new Error('拍照数据为空');
        nativeShotW = r.width;
        nativeShotH = r.height;
        nativeShotSnap = snap;
        nativeOverlayB64 = buildOverlayBase64(r.width, r.height, snap);

        /* 连拍直存模式：不解码预览图，直接传 ~35KB 透明水印层给原生合成落盘 */
        if (state.directSave) {
          return Native.saveWithOverlay({
            overlayBase64: nativeOverlayB64,
            fileName: fileName(),
            place: snap.place,
            note: snap.note,
            time: String(snap.now.getTime()),
            share: false,
            skipSave: false
          }).then(function () {
            setBusy(false);
            galleryLoaded = false;
            rememberNote(snap.note);
            if (r.preview) setGalleryThumb(r.preview);
            toast('已直存到相册');
            if (state.autoStep) stepNote(1, true);
            return null;
          });
        }

        return new Promise(function (resolve, reject) {
          var img = new Image();
          img.onload = function () { resolve(img); };
          img.onerror = function () { reject(new Error('预览解析失败')); };
          img.src = 'data:image/jpeg;base64,' + r.preview;
        });
      }).then(function (img) {
        if (!img) return;
        setBusy(false);
        ++shotSeq;
        hasShot = true;
        shotIsCollage = false;
        nativeShotActive = true;
        nativeShotImg = img;
        lastSaved = false;
        resultEl.hidden = false;
        syncVolumeShutter();
        renderResultPreview();
        if (SHOW_INFO) toast(nativeShotW + '×' + nativeShotH);
      }).catch(function (e) {
        setBusy(false);
        toast('拍照失败：' + ((e && e.message) || '未知错误'), true);
      });
      return;
    }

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
    haptic();

    /* 先存一份无水印原图，之后可能要用它重制 */
    rawCanvas.width = sw;
    rawCanvas.height = sh;
    var rawCtx = rawCanvas.getContext('2d');
    rawCtx.save();
    if (facing === 'user') {
      rawCtx.translate(sw, 0);
      rawCtx.scale(-1, 1);
    }
    rawCtx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
    rawCtx.restore();

    finishCapture(sw, sh);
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

  function download(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    toast('已下载');
  }

  function getShotBlob() {
    if (!shotBlobPromise) shotBlobPromise = canvasToJpeg(shotCanvas, JPEG_Q);
    return shotBlobPromise;
  }

  function getShotBase64() {
    if (!shotB64Promise) {
      shotB64Promise = getShotBlob().then(function (blob) {
        if (!blob) throw new Error('生成图片失败');
        return blobToBase64(blob);
      });
    }
    return shotB64Promise;
  }

  function getRawBlob() {
    if (!rawBlobPromise) rawBlobPromise = canvasToJpeg(rawCanvas, 0.92);
    return rawBlobPromise;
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
    ++shotSeq;
    resultEl.hidden = true;
    if (previewCanvas.width && previewCanvas.height) {
      previewCanvas.getContext('2d').clearRect(0, 0, previewCanvas.width, previewCanvas.height);
    }
    previewCanvas.width = 0;
    previewCanvas.height = 0;
    hasShot = false;
    shotIsCollage = false;
    nativeShotActive = false;
    nativeShotImg = null;
    nativeShotSnap = null;
    nativeOverlayB64 = '';
    shotBlobPromise = null;
    shotB64Promise = null;
    rawBlobPromise = null;
    lastSaved = false;
    syncVolumeShutter();
    if (!isCameraRunning() && editorEl.hidden) startCamera();
  }

  function save() {
    if (!hasShot || busy) return;
    var wasCollage = shotIsCollage;
    setBusy(true);
    setStatus('正在保存…');
    doSave().then(function (r) {
      setBusy(false);
      setStatus('');
      toast((r && r.message) ? r.message : '已保存到相册');
      closeResult();
      if (!wasCollage && state.autoStep) stepNote(1, true);
    }).catch(function (e) {
      setBusy(false);
      setStatus('');
      toast('保存失败：' + ((e && e.message) || '未知错误'), true);
    });
  }

  /* 真正落盘：原生拍照直接传几十 KB 透明水印层给原生合成；拼图/降级走原通道 */
  function doSave(name) {
    name = name || fileName();
    if (nativeShotActive && !shotIsCollage && isNative && Native && typeof Native.saveWithOverlay === 'function') {
      var snap = nativeShotSnap || { place: placeInput.value.trim(), note: noteInput.value.trim(), now: new Date() };
      var overlay = nativeOverlayB64 || buildOverlayBase64(nativeShotW || 1080, nativeShotH || 1440, snap);
      return Native.saveWithOverlay({
        overlayBase64: overlay,
        fileName: name,
        place: snap.place,
        note: snap.note,
        time: String(snap.now.getTime()),
        share: false,
        skipSave: false
      }).then(function (r) {
        lastSaved = true;
        galleryLoaded = false;
        rememberNote(snap.note);
        setTimeout(refreshLatestThumb, 450);
        return r;
      });
    }

    var place = shotIsCollage ? '' : placeInput.value.trim();
    var note = shotIsCollage ? '拼图' : noteInput.value.trim();

    if (isNative && Native && typeof Native.saveImage === 'function') {
      var useCachedRaw = !!(useNativeCamera && !shotIsCollage);
      return getShotBase64().then(function (b64) {
        if (!b64) throw new Error('生成图片失败');
        return Native.saveImage({
          base64: b64,
          fileName: name,
          usePendingRaw: useCachedRaw,
          fastReturn: useCachedRaw || shotIsCollage,
          place: place,
          note: note,
          time: String(Date.now())
        });
      }).then(function (r) {
        lastSaved = true;
        galleryLoaded = false;
        if (!shotIsCollage) rememberNote(note);

        /* 仅降级 WebView 模式需要前端补存原图；原生 CameraX 已在 saveImage 内一并落盘 */
        if (!shotIsCollage && !useCachedRaw && r && r.uri) {
          return getRawBlob().then(function (rawBlob) {
            if (!rawBlob) return null;
            return blobToBase64(rawBlob).then(function (rawB64) {
              return Native.saveRaw({ base64: rawB64, uri: r.uri, fileName: name });
            });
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

    return getShotBlob().then(function (blob) {
      if (!blob) throw new Error('生成图片失败');
      download(blob, name);
      lastSaved = true;
      galleryLoaded = false;
      rememberNote(note);
      return { message: '已下载' };
    });
  }

  /* 分享：走系统分享面板，里面选微信 → 选群 */
  function share() {
    if (!hasShot || busy) return;
    var name = fileName();
    setBusy(true);
    setStatus('准备分享…');

    var prep;

    if (nativeShotActive && !shotIsCollage && isNative && Native && typeof Native.saveWithOverlay === 'function') {
      var snap = nativeShotSnap || { place: placeInput.value.trim(), note: noteInput.value.trim(), now: new Date() };
      var overlay = nativeOverlayB64 || buildOverlayBase64(nativeShotW || 1080, nativeShotH || 1440, snap);
      prep = Native.saveWithOverlay({
        overlayBase64: overlay,
        fileName: name,
        place: snap.place,
        note: snap.note,
        time: String(snap.now.getTime()),
        share: true,
        skipSave: lastSaved
      }).then(function () {
        lastSaved = true;
        galleryLoaded = false;
        rememberNote(snap.note);
      });
    } else if (isNative && Native && typeof Native.shareImage === 'function') {
      prep = Promise.resolve()
        .then(function () { return lastSaved ? null : doSave(name); })
        .then(function () { return getShotBlob(); })
        .then(function (blob) {
          if (!blob) throw new Error('生成图片失败');
          return blobToBase64(blob);
        })
        .then(function (b64) { return Native.shareImage({ base64: b64, fileName: name }); });
    } else {
      prep = getShotBlob().then(function (blob) {
        if (!blob) throw new Error('生成图片失败');
        var file = new File([blob], name, { type: 'image/jpeg' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          return navigator.share({ files: [file] }).catch(function (e) {
            if (e && e.name === 'AbortError') return;
            download(blob, name);
          });
        }
        download(blob, name);
      });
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
  var selectMode = false;
  var selectedUris = {};
  var confirmAction = null;
  var galleryOffset = 0;
  var galleryTotal = 0;
  var galleryHasMore = false;
  var galleryLoading = false;
  var galleryQuery = '';
  var galleryReqSeq = 0;
  var lastDateLabel = '';

  function showConfirm(title, desc, onOk) {
    confirmTitle.textContent = title;
    confirmDesc.textContent = desc;
    confirmAction = onOk;
    confirmMask.hidden = false;
    syncVolumeShutter();
  }

  function closeConfirm() {
    confirmMask.hidden = true;
    confirmAction = null;
    syncVolumeShutter();
  }

  function selectedList() {
    return Object.keys(selectedUris);
  }

  function galleryCells() {
    return galleryGrid.querySelectorAll('.gallery-cell');
  }

  function dateGroupLabel(ts) {
    var n = Number(ts);
    if (!n || isNaN(n)) return '更早';
    var d = new Date(n);
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    var diff = Math.round((today - day) / 86400000);
    if (diff === 0) return '今天';
    if (diff === 1) return '昨天';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function updateGalleryHeader() {
    var cells = galleryCells();
    var loaded = cells.length;
    var shownTotal = Math.max(galleryTotal, loaded);
    if (selectMode) {
      var n = selectedList().length;
      btnGalleryBack.textContent = '取消';
      galleryTitle.textContent = n ? ('已选 ' + n + ' 张') : '选择照片';
      btnGalleryImport.hidden = true;
      btnGallerySelect.hidden = true;
      galleryBar.hidden = false;
      btnGalleryAll.textContent = (loaded > 0 && n === loaded) ? '取消全选' : '全选';
      btnGalleryCollage.disabled = (n < 2);
      btnGalleryCollage.textContent = (n >= 2) ? ('拼图 (' + n + ')') : '拼图';
      btnGalleryDelete.disabled = (n === 0);
      btnGalleryDelete.textContent = n ? ('删除 (' + n + ')') : '删除';
    } else {
      btnGalleryBack.textContent = '返回';
      galleryTitle.textContent = shownTotal ? ('我的照片 (' + shownTotal + ')') : '我的照片';
      btnGalleryImport.hidden = false;
      btnGallerySelect.hidden = (loaded === 0);
      galleryBar.hidden = true;
    }
    if (!galleryLoading) {
      galleryEmpty.hidden = loaded > 0;
      if (loaded === 0) {
        galleryEmpty.textContent = galleryQuery ? '没有匹配的照片' : '还没有拍过照片';
      }
    }
  }

  function setSelectMode(on) {
    selectMode = !!on;
    selectedUris = {};
    galleryEl.classList.toggle('selecting', selectMode);
    var cells = galleryCells();
    for (var i = 0; i < cells.length; i++) {
      cells[i].classList.remove('selected');
      var mk = cells[i].querySelector('.check-mark');
      if (mk) mk.textContent = '';
    }
    updateGalleryHeader();
  }

  function toggleCellSelect(cell, uri) {
    if (selectedUris[uri]) {
      delete selectedUris[uri];
      cell.classList.remove('selected');
      var mk = cell.querySelector('.check-mark');
      if (mk) mk.textContent = '';
    } else {
      selectedUris[uri] = true;
      cell.classList.add('selected');
      var mk2 = cell.querySelector('.check-mark');
      if (mk2) mk2.textContent = '✓';
    }
    updateGalleryHeader();
  }

  function updateMoreHint() {
    var old = galleryGrid.querySelector('.gallery-more');
    if (old) old.parentNode.removeChild(old);
    if (!galleryHasMore && !galleryLoading) return;
    if (galleryCells().length === 0) return;
    var el = document.createElement('div');
    el.className = 'gallery-more';
    el.textContent = galleryLoading ? '正在加载更多…' : '上滑加载更多';
    galleryGrid.appendChild(el);
  }

  function appendGalleryItems(items) {
    var oldMore = galleryGrid.querySelector('.gallery-more');
    if (oldMore) oldMore.parentNode.removeChild(oldMore);

    items.forEach(function (it) {
      metaMap[it.uri] = { raw: it.raw || '', place: it.place || '', note: it.note || '', time: it.time || 0 };

      var label = dateGroupLabel(it.time);
      if (label !== lastDateLabel) {
        lastDateLabel = label;
        var hdr = document.createElement('div');
        hdr.className = 'gallery-date';
        hdr.textContent = label;
        galleryGrid.appendChild(hdr);
      }

      var cell = document.createElement('div');
      cell.className = 'gallery-cell';
      cell.dataset.uri = it.uri;
      var img = document.createElement('img');
      img.alt = '';
      if (it.thumb) img.src = 'data:image/jpeg;base64,' + it.thumb;
      cell.appendChild(img);

      var mark = document.createElement('div');
      mark.className = 'check-mark';
      cell.appendChild(mark);

      var t = it.time ? new Date(Number(it.time)) : null;
      var capText = it.note || (t && !isNaN(t.getTime())
        ? pad2(t.getHours()) + ':' + pad2(t.getMinutes())
        : '');
      if (capText) {
        var cap = document.createElement('div');
        cap.className = 'cap';
        cap.textContent = capText;
        cell.appendChild(cap);
      }

      /* 长按直接进入多选模式并勾选当前照片 */
      var holdTimer = null;
      var holdFired = false;
      cell.addEventListener('touchstart', function () {
        if (selectMode) return;
        holdFired = false;
        holdTimer = setTimeout(function () {
          holdFired = true;
          setSelectMode(true);
          toggleCellSelect(cell, it.uri);
          haptic();
        }, 420);
      }, { passive: true });
      cell.addEventListener('touchmove', function () {
        clearTimeout(holdTimer);
      }, { passive: true });
      cell.addEventListener('touchend', function () {
        clearTimeout(holdTimer);
      }, { passive: true });
      cell.addEventListener('touchcancel', function () {
        clearTimeout(holdTimer);
      }, { passive: true });

      cell.addEventListener('click', function () {
        if (holdFired) { holdFired = false; return; }
        if (selectMode) {
          toggleCellSelect(cell, it.uri);
        } else {
          showPhoto(it.uri);
        }
      });
      galleryGrid.appendChild(cell);
    });
  }

  function loadGalleryPage(reset) {
    if (reset) {
      galleryOffset = 0;
      galleryTotal = 0;
      galleryHasMore = false;
      lastDateLabel = '';
      metaMap = {};
      galleryGrid.innerHTML = '';
      galleryEmpty.hidden = false;
      galleryEmpty.textContent = '正在读取…';
    } else if (galleryLoading || !galleryHasMore) {
      return;
    }

    if (!isNative || !Native || typeof Native.listPhotos !== 'function') {
      galleryEmpty.hidden = false;
      galleryEmpty.textContent = '只有装到手机上才能看相册';
      return;
    }

    var reqId = ++galleryReqSeq;
    galleryLoading = true;
    updateMoreHint();

    Native.listPhotos({
      offset: galleryOffset,
      limit: 30,
      query: galleryQuery
    }).then(function (r) {
      if (reqId !== galleryReqSeq) return;
      galleryLoading = false;
      var items = (r && r.photos) || [];
      galleryTotal = (r && typeof r.total === 'number') ? r.total : (galleryOffset + items.length);
      galleryHasMore = !!(r && r.hasMore);
      galleryOffset += items.length;
      galleryLoaded = true;

      appendGalleryItems(items);
      updateGalleryHeader();
      updateMoreHint();
    }).catch(function (e) {
      if (reqId !== galleryReqSeq) return;
      galleryLoading = false;
      if (galleryCells().length === 0) {
        galleryEmpty.hidden = false;
        galleryEmpty.textContent = '读取失败：' + ((e && e.message) || '未知错误');
      }
      updateMoreHint();
    });
  }

  function openGallery() {
    galleryEl.hidden = false;
    syncVolumeShutter();
    setSelectMode(false);
    galleryQuery = '';
    gallerySearch.value = '';
    btnSearchClear.hidden = true;
    loadGalleryPage(true);
  }

  function closeGallery() {
    setSelectMode(false);
    galleryEl.hidden = true;
    syncVolumeShutter();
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

  function cleanupEmptyDateHeaders() {
    var nodes = Array.prototype.slice.call(galleryGrid.children);
    for (var i = 0; i < nodes.length; i++) {
      if (!nodes[i].classList.contains('gallery-date')) continue;
      var next = nodes[i + 1];
      if (!next || !next.classList.contains('gallery-cell')) {
        galleryGrid.removeChild(nodes[i]);
      }
    }
  }

  function removeCellsByUris(uris) {
    var map = {};
    for (var i = 0; i < uris.length; i++) {
      map[uris[i]] = true;
      delete metaMap[uris[i]];
      delete selectedUris[uris[i]];
    }
    var cells = galleryCells();
    var removed = 0;
    for (var j = cells.length - 1; j >= 0; j--) {
      if (cells[j].dataset && map[cells[j].dataset.uri]) {
        galleryGrid.removeChild(cells[j]);
        removed++;
      }
    }
    galleryTotal = Math.max(0, galleryTotal - removed);
    galleryOffset = Math.max(0, galleryOffset - removed);
    cleanupEmptyDateHeaders();
    if (galleryCells().length === 0 && selectMode) {
      setSelectMode(false);
    } else {
      updateGalleryHeader();
    }
    refreshLatestThumb();
  }

  /* ---------- 相册多选拼图 ---------- */

  function loadImageFromUri(uri) {
    return Native.getPhotoData({ uri: uri }).then(function (r) {
      if (!r || !r.data) throw new Error('读不到照片');
      return new Promise(function (resolve, reject) {
        var img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () { reject(new Error('照片解析失败')); };
        img.src = 'data:image/jpeg;base64,' + r.data;
      });
    });
  }

  function buildCollage(mode) {
    collageMask.hidden = true;
    var uris = selectedList();
    if (uris.length < 2) return;
    if (uris.length > 9) {
      toast('单次最多拼 9 张照片');
      return;
    }
    if (!isNative || !Native || typeof Native.getPhotoData !== 'function') {
      toast('当前环境不支持拼图');
      return;
    }

    setBusy(true);
    setStatus('正在拼图…');

    var imgs = [];
    var chain = Promise.resolve();
    uris.forEach(function (u) {
      chain = chain.then(function () {
        return loadImageFromUri(u).then(function (img) { imgs.push(img); });
      });
    });

    chain.then(function () {
      var gap = 12;
      var pad = 12;
      var ctx;
      if (mode === 'stack') {
        /* 竖排长图：完整保留每张画面与水印 */
        var colW = 1280;
        var heights = [];
        var totalH = pad;
        for (var i = 0; i < imgs.length; i++) {
          var h = Math.max(1, Math.round(colW * (imgs[i].height / imgs[i].width)));
          heights.push(h);
          totalH += h + (i < imgs.length - 1 ? gap : pad);
        }
        shotCanvas.width = colW + pad * 2;
        shotCanvas.height = totalH;
        ctx = shotCanvas.getContext('2d');
        ctx.fillStyle = '#111111';
        ctx.fillRect(0, 0, shotCanvas.width, shotCanvas.height);
        var y = pad;
        for (var j = 0; j < imgs.length; j++) {
          ctx.drawImage(imgs[j], pad, y, colW, heights[j]);
          y += heights[j] + gap;
        }
      } else {
        /* 两列网格 */
        var cols = 2;
        var rows = Math.ceil(imgs.length / cols);
        var cellW = 780;
        var ratio = (imgs[0].width > imgs[0].height) ? (3 / 4) : (4 / 3);
        var cellH = Math.round(cellW * ratio);
        shotCanvas.width = pad * 2 + cellW * cols + gap * (cols - 1);
        shotCanvas.height = pad * 2 + cellH * rows + gap * (rows - 1);
        ctx = shotCanvas.getContext('2d');
        ctx.fillStyle = '#111111';
        ctx.fillRect(0, 0, shotCanvas.width, shotCanvas.height);

        for (var k = 0; k < imgs.length; k++) {
          var rIdx = Math.floor(k / cols);
          var cIdx = k % cols;
          var x = pad + cIdx * (cellW + gap);
          /* 最后一行仅剩一张时居中 */
          if (rIdx === rows - 1 && imgs.length % cols === 1) {
            x = Math.round((shotCanvas.width - cellW) / 2);
          }
          var cy = pad + rIdx * (cellH + gap);
          var im = imgs[k];
          var srcR = im.width / im.height;
          var dstR = cellW / cellH;
          var sx = 0, sy = 0, sw = im.width, sh = im.height;
          if (srcR > dstR) {
            sw = Math.round(im.height * dstR);
            sx = Math.round((im.width - sw) / 2);
          } else {
            sh = Math.round(im.width / dstR);
            sy = Math.round((im.height - sh) / 2);
          }
          ctx.drawImage(im, sx, sy, sw, sh, x, cy, cellW, cellH);
        }
      }

      setBusy(false);
      setStatus('');
      closeGallery();

      var seq = ++shotSeq;
      hasShot = true;
      shotIsCollage = true;
      lastSaved = false;
      shotBlobPromise = null;
      shotB64Promise = null;
      rawBlobPromise = null;
      resultEl.hidden = false;
      syncVolumeShutter();
      renderResultPreview();
      setTimeout(function () {
        if (seq !== shotSeq || resultEl.hidden) return;
        shotBlobPromise = canvasToJpeg(shotCanvas, JPEG_Q);
        shotB64Promise = shotBlobPromise.then(function (blob) {
          return blob ? blobToBase64(blob) : '';
        });
      }, 30);
    }).catch(function (e) {
      setBusy(false);
      setStatus('');
      toast('拼图失败：' + ((e && e.message) || '未知错误'), true);
    });
  }

  function deleteCurrentPhoto() {
    var uri = currentPhotoUri;
    if (!uri || busy) return;
    if (!isNative || !Native || typeof Native.deletePhoto !== 'function') {
      toast('当前环境不支持删除');
      return;
    }

    setBusy(true);
    Native.deletePhoto({ uri: uri }).then(function () {
      setBusy(false);
      photoView.hidden = true;
      photoBig.removeAttribute('src');
      currentPhotoUri = '';
      removeCellsByUris([uri]);
      toast('已删除');
    }).catch(function (e) {
      setBusy(false);
      toast('删除失败：' + ((e && e.message) || '未知错误'), true);
    });
  }

  function deleteSelectedPhotos() {
    var uris = selectedList();
    if (!uris.length || busy) return;
    if (!isNative || !Native || typeof Native.deletePhotos !== 'function') {
      toast('当前环境不支持批量删除');
      return;
    }

    setBusy(true);
    Native.deletePhotos({ uris: uris }).then(function (r) {
      setBusy(false);
      var n = (r && typeof r.deleted === 'number') ? r.deleted : uris.length;
      removeCellsByUris(uris);
      setSelectMode(false);
      toast('已删除 ' + n + ' 张照片');
    }).catch(function (e) {
      setBusy(false);
      toast('批量删除失败：' + ((e && e.message) || '未知错误'), true);
    });
  }

  /* ---------- 重制水印 ---------- */
  /* 用拍照时留下的无水印原图重新叠水印，存成一张新照片，旧的不动 */

  var editImg = null;
  var editRawName = '';
  var editFromImport = false;
  var editFallbackTime = new Date();

  function openEditorWithImage(img, opts) {
    stopCamera();
    editImg = img;
    editRawName = (opts && opts.rawName) || '';
    editFromImport = !!(opts && opts.fromImport);
    editFallbackTime = (opts && opts.time) || new Date();

    editPlace.value = (opts && opts.place) || '';
    editNote.value = (opts && opts.note) || '';
    editTime.value = toLocalInput(editFallbackTime);

    editorEl.hidden = false;
    syncVolumeShutter();
    renderEdit();
  }

  function openImportFile(file) {
    if (!file) return;
    setStatus('正在载入照片…');
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        setStatus('');
        closeGallery();
        openEditorWithImage(img, {
          rawName: '',
          fromImport: true,
          place: placeInput.value.trim(),
          note: noteInput.value.trim(),
          time: file.lastModified ? new Date(file.lastModified) : new Date()
        });
      };
      img.onerror = function () {
        setStatus('');
        toast('无法解析这张图片', true);
      };
      img.src = String(fr.result);
    };
    fr.onerror = function () {
      setStatus('');
      toast('读取图片失败', true);
    };
    fr.readAsDataURL(file);
  }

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
        var ts = Number(meta.time);
        openEditorWithImage(img, {
          rawName: meta.raw,
          fromImport: false,
          place: meta.place || '',
          note: meta.note || '',
          time: (ts && !isNaN(ts)) ? new Date(ts) : new Date()
        });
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
    editFromImport = false;
    syncVolumeShutter();
    if (!isCameraRunning() && resultEl.hidden) startCamera();
  }

  function saveAsNew() {
    if (!editImg || busy) return;
    setBusy(true);
    setStatus('正在生成…');

    var c = editContent();
    var outName = fileName();

    /* 按原图分辨率重新合成，超大图限制最长边 2560 防内存溢出 */
    var sw = editImg.width;
    var sh = editImg.height;
    var maxSide = 2560;
    if (Math.max(sw, sh) > maxSide) {
      var ratio = maxSide / Math.max(sw, sh);
      sw = Math.max(1, Math.round(sw * ratio));
      sh = Math.max(1, Math.round(sh * ratio));
    }

    shotCanvas.width = sw;
    shotCanvas.height = sh;
    var ctx = shotCanvas.getContext('2d');
    ctx.drawImage(editImg, 0, 0, sw, sh);
    contentSource = c;
    drawWatermark(ctx, sw, sh);
    contentSource = null;

    var saveRawNeeded = editFromImport;
    if (saveRawNeeded) {
      rawCanvas.width = sw;
      rawCanvas.height = sh;
      rawCanvas.getContext('2d').drawImage(editImg, 0, 0, sw, sh);
    }

    canvasToJpeg(shotCanvas, JPEG_Q).then(function (blob) {
      if (!blob) throw new Error('生成失败');
      return blobToBase64(blob);
    }).then(function (b64) {
      return Native.saveImage({
        base64: b64,
        rawRef: editRawName,
        fileName: outName,
        place: c.place,
        note: c.note,
        time: String(c.now.getTime())
      });
    }).then(function (r) {
      if (saveRawNeeded && r && r.uri && typeof Native.saveRaw === 'function') {
        return canvasToJpeg(rawCanvas, 0.92).then(function (rb) {
          if (!rb) return null;
          return blobToBase64(rb).then(function (rawB64) {
            return Native.saveRaw({ base64: rawB64, uri: r.uri, fileName: outName });
          });
        }).catch(function () { return null; });
      }
      return null;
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

  btnFlip.addEventListener('click', function () {
    facing = facing === 'environment' ? 'user' : 'environment';
    renderSettingsUI();
    startCamera();
  });

  if (btnOrient) {
    btnOrient.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleOrientation();
    });
  }

  if (notePill) {
    notePill.addEventListener('click', function (e) { e.stopPropagation(); });
    btnPillDown.addEventListener('click', function (e) {
      e.stopPropagation();
      stepNote(-1, false);
    });
    btnPillUp.addEventListener('click', function (e) {
      e.stopPropagation();
      stepNote(1, false);
    });
    btnPillText.addEventListener('click', function (e) {
      e.stopPropagation();
      openSettings();
      setTimeout(function () { noteInput.focus(); }, 120);
    });
  }

  document.getElementById('btnGallery').addEventListener('click', openGallery);
  btnGalleryBack.addEventListener('click', function () {
    if (selectMode) {
      setSelectMode(false);
    } else {
      closeGallery();
    }
  });
  btnGalleryImport.addEventListener('click', function () {
    importInput.value = '';
    importInput.click();
  });
  importInput.addEventListener('change', function () {
    var f = importInput.files && importInput.files[0];
    if (f) openImportFile(f);
  });
  btnGallerySelect.addEventListener('click', function () {
    setSelectMode(true);
  });
  btnGalleryAll.addEventListener('click', function () {
    var cells = galleryCells();
    var allSelected = (cells.length > 0 && selectedList().length === cells.length);
    selectedUris = {};
    for (var i = 0; i < cells.length; i++) {
      var u = cells[i].dataset && cells[i].dataset.uri;
      var mk = cells[i].querySelector('.check-mark');
      if (!allSelected && u) {
        selectedUris[u] = true;
        cells[i].classList.add('selected');
        if (mk) mk.textContent = '✓';
      } else {
        cells[i].classList.remove('selected');
        if (mk) mk.textContent = '';
      }
    }
    updateGalleryHeader();
  });
  btnGalleryCollage.addEventListener('click', function () {
    var n = selectedList().length;
    if (n < 2) return;
    if (n > 9) {
      toast('单次最多拼 9 张照片');
      return;
    }
    collageMask.hidden = false;
    syncVolumeShutter();
  });
  document.getElementById('btnCollageGrid').addEventListener('click', function () {
    buildCollage('grid');
  });
  document.getElementById('btnCollageStack').addEventListener('click', function () {
    buildCollage('stack');
  });
  document.getElementById('btnCollageCancel').addEventListener('click', function () {
    collageMask.hidden = true;
    syncVolumeShutter();
  });
  collageMask.addEventListener('click', function (e) {
    if (e.target === collageMask) {
      collageMask.hidden = true;
      syncVolumeShutter();
    }
  });
  btnGalleryDelete.addEventListener('click', function () {
    var n = selectedList().length;
    if (!n) return;
    showConfirm(
      '删除选中的 ' + n + ' 张照片？',
      '系统相册中的对应照片也会一并删除，无法恢复。',
      deleteSelectedPhotos
    );
  });

  var searchTimer = null;
  gallerySearch.addEventListener('input', function () {
    var q = gallerySearch.value.trim();
    btnSearchClear.hidden = !q;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      galleryQuery = q;
      setSelectMode(false);
      loadGalleryPage(true);
    }, 220);
  });
  btnSearchClear.addEventListener('click', function () {
    gallerySearch.value = '';
    btnSearchClear.hidden = true;
    galleryQuery = '';
    setSelectMode(false);
    loadGalleryPage(true);
  });

  galleryGrid.addEventListener('scroll', function () {
    if (galleryLoading || !galleryHasMore) return;
    if (galleryGrid.scrollTop + galleryGrid.clientHeight >= galleryGrid.scrollHeight - 260) {
      loadGalleryPage(false);
    }
  });

  /* ---------- 设置抽屉 ---------- */

  function setSwitchUI(el, on) {
    if (!el) return;
    el.classList.toggle('on', !!on);
    el.setAttribute('aria-checked', on ? 'true' : 'false');
  }

  function renderSettingsUI() {
    setTagInput.value = state.tag || '打卡';
    var presets = document.querySelectorAll('.preset-btn');
    for (var i = 0; i < presets.length; i++) {
      presets[i].classList.toggle('on', presets[i].dataset.tag === state.tag);
    }
    var segs = setScaleGroup.querySelectorAll('.seg-btn');
    for (var j = 0; j < segs.length; j++) {
      segs[j].classList.toggle('on', segs[j].dataset.scale === state.scale);
    }
    setSwitchUI(btnSetSec, state.showSec);
    setSwitchUI(btnSetGrid, state.grid);
    setSwitchUI(btnSetDirect, state.directSave);
    setSwitchUI(btnSetVol, state.volShutter);
    if (btnFlip) {
      btnFlip.textContent = (facing === 'user') ? '前置' : '后置';
      btnFlip.classList.toggle('on', facing === 'user');
    }
  }

  function openSettings() {
    renderSettingsUI();
    openSheet(settingsMask);
  }

  function closeSettings() {
    closeSheet(settingsMask);
  }

  btnSettings.addEventListener('click', function (e) {
    e.stopPropagation();
    openSettings();
  });
  document.getElementById('btnSettingsClose').addEventListener('click', closeSettings);
  settingsMask.addEventListener('click', function (e) {
    if (e.target === settingsMask) closeSettings();
  });

  setTagInput.addEventListener('input', function () {
    state.tag = setTagInput.value.trim().slice(0, 6) || '打卡';
    saveState();
    renderSettingsUI();
    scheduleDraw();
  });

  var presetBtns = document.querySelectorAll('.preset-btn');
  for (var pi = 0; pi < presetBtns.length; pi++) {
    presetBtns[pi].addEventListener('click', function () {
      state.tag = this.dataset.tag || '打卡';
      saveState();
      renderSettingsUI();
      scheduleDraw();
    });
  }

  var segBtns = setScaleGroup.querySelectorAll('.seg-btn');
  for (var si = 0; si < segBtns.length; si++) {
    segBtns[si].addEventListener('click', function () {
      var sc = this.dataset.scale;
      if (!SCALE_MAP[sc]) return;
      state.scale = sc;
      saveState();
      renderSettingsUI();
      scheduleDraw();
    });
  }

  btnSetSec.addEventListener('click', function () {
    state.showSec = !state.showSec;
    saveState();
    renderSettingsUI();
    scheduleDraw();
  });

  if (btnSetGrid) {
    btnSetGrid.addEventListener('click', function () {
      state.grid = !state.grid;
      saveState();
      renderSettingsUI();
      applyCameraIndicators();
    });
  }

  btnSetDirect.addEventListener('click', function () {
    state.directSave = !state.directSave;
    saveState();
    renderSettingsUI();
    applyCameraIndicators();
    toast(state.directSave ? '已开启连拍直存：按下快门直接存相册' : '已关闭连拍直存');
  });

  btnSetVol.addEventListener('click', function () {
    state.volShutter = !state.volShutter;
    saveState();
    renderSettingsUI();
    syncVolumeShutter();
  });

  document.getElementById('btnHistory').addEventListener('click', function () {
    renderHistory();
    openSheet(historyMask);
  });
  document.getElementById('btnHistoryClose').addEventListener('click', function () {
    closeSheet(historyMask);
  });
  historyMask.addEventListener('click', function (e) {
    if (e.target === historyMask) {
      closeSheet(historyMask);
    }
  });

  document.getElementById('btnStepDown').addEventListener('click', function () { stepNote(-1, false); });
  document.getElementById('btnStep').addEventListener('click', function () { stepNote(1, false); });

  document.getElementById('btnPhotoClose').addEventListener('click', function () {
    photoView.hidden = true;
    photoBig.removeAttribute('src');
  });

  document.getElementById('btnPhotoEdit').addEventListener('click', function () {
    if (currentPhotoUri) openEditor(currentPhotoUri);
  });

  document.getElementById('btnPhotoDelete').addEventListener('click', function () {
    if (!currentPhotoUri) return;
    showConfirm(
      '删除这张照片？',
      '系统相册中的对应照片也会一并删除，无法恢复。',
      deleteCurrentPhoto
    );
  });

  document.getElementById('btnConfirmCancel').addEventListener('click', closeConfirm);

  confirmMask.addEventListener('click', function (e) {
    if (e.target === confirmMask) closeConfirm();
  });

  document.getElementById('btnConfirmOk').addEventListener('click', function () {
    var fn = confirmAction;
    closeConfirm();
    if (typeof fn === 'function') fn();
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
    updateNotePill();
    scheduleDraw();
    saveInputsSoon();
  }
  placeInput.addEventListener('input', onInput);
  noteInput.addEventListener('input', onInput);

  /* ---------- 原生取景交互：点按对焦 / 双指变焦 / 闪光灯 ---------- */

  if (btnFlash) {
    btnFlash.addEventListener('click', function (e) {
      e.stopPropagation();
      flashMode = nextIn(FLASH_MODES, flashMode);
      updateFlashBtn();
      toast(FLASH_NAME[flashMode] || '闪光 关');
      if (useNativeCamera && typeof Native.setFlashMode === 'function') {
        Native.setFlashMode({ mode: flashMode }).catch(function () {});
      }
    });
  }

  function showFocusRing(x, y) {
    if (!focusRingEl) return;
    focusRingEl.style.left = x + 'px';
    focusRingEl.style.top = y + 'px';
    focusRingEl.classList.remove('show');
    void focusRingEl.offsetWidth;
    focusRingEl.classList.add('show');
  }

  var zoomBadgeTimer = null;
  function showZoomBadge(ratio) {
    if (!zoomBadgeEl) return;
    zoomBadgeEl.textContent = ratio.toFixed(1) + 'x';
    zoomBadgeEl.hidden = false;
    clearTimeout(zoomBadgeTimer);
    zoomBadgeTimer = setTimeout(function () { zoomBadgeEl.hidden = true; }, 1200);
  }

  var pinchStartDist = 0;
  var pinchStartZoom = 1;
  var pinchActive = false;
  var lastZoomSentAt = 0;

  function touchDist(t1, t2) {
    var dx = t1.clientX - t2.clientX;
    var dy = t1.clientY - t2.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  stageEl.addEventListener('touchstart', function (e) {
    if (!useNativeCamera || !nativeCamActive) return;
    if (e.touches.length === 2) {
      pinchActive = true;
      pinchStartDist = touchDist(e.touches[0], e.touches[1]) || 1;
      pinchStartZoom = zoomRatio;
    }
  }, { passive: true });

  stageEl.addEventListener('touchmove', function (e) {
    if (!useNativeCamera || !nativeCamActive || !pinchActive || e.touches.length !== 2) return;
    if (maxZoom <= minZoom) return;
    var dist = touchDist(e.touches[0], e.touches[1]);
    var nextZoom = Math.max(minZoom, Math.min(maxZoom, pinchStartZoom * (dist / pinchStartDist)));
    zoomRatio = nextZoom;
    showZoomBadge(zoomRatio);
    var now = Date.now();
    if (now - lastZoomSentAt >= 40 && typeof Native.setZoom === 'function') {
      lastZoomSentAt = now;
      Native.setZoom({ ratio: zoomRatio }).catch(function () {});
    }
  }, { passive: true });

  stageEl.addEventListener('touchend', function (e) {
    if (pinchActive && e.touches.length === 0) {
      setTimeout(function () { pinchActive = false; }, 120);
      if (useNativeCamera && nativeCamActive && typeof Native.setZoom === 'function') {
        Native.setZoom({ ratio: zoomRatio }).catch(function () {});
      }
    }
  }, { passive: true });

  stageEl.addEventListener('click', function (e) {
    if (!useNativeCamera || !nativeCamActive || pinchActive) return;
    if (e.target === btnFlash || e.target === btnOrient ||
        (btnFlash && btnFlash.contains(e.target)) ||
        (btnOrient && btnOrient.contains(e.target)) ||
        (notePill && notePill.contains(e.target))) return;
    var r = stageEl.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    var lx = e.clientX - r.left;
    var ly = e.clientY - r.top;
    showFocusRing(lx, ly);
    if (typeof Native.focusAt === 'function') {
      Native.focusAt({ x: lx / r.width, y: ly / r.height }).catch(function () {});
    }
  });

  window.addEventListener('resize', function () {
    syncPreviewCanvas();
    syncNativeBounds();
    scheduleDraw();
    if (!resultEl.hidden) renderResultPreview();
    if (!editorEl.hidden) renderEdit();
  });

  window.addEventListener('orientationchange', function () {
    setTimeout(function () {
      syncPreviewCanvas();
      syncNativeBounds();
      scheduleDraw();
    }, 260);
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
    if (!resultEl.hidden || !galleryEl.hidden || !editorEl.hidden || !isCameraRunning()) return;
    scheduleDraw();
  }, 1000);

  /* ---------- 返回键 ---------- */
  /* 逐层关闭，任何时候都不直接把人踢回桌面 */

  var lastBackAt = 0;
  var AppPlugin = (Cap && Cap.Plugins) ? Cap.Plugins.App : null;

  if (AppPlugin && typeof AppPlugin.addListener === 'function') {
    AppPlugin.addListener('backButton', function () {
      if (!confirmMask.hidden) { closeConfirm(); return; }
      if (!collageMask.hidden) { collageMask.hidden = true; syncVolumeShutter(); return; }
      if (!settingsMask.hidden) { closeSettings(); return; }
      if (!editorEl.hidden) { closeEditor(); return; }

      if (!photoView.hidden) {
        photoView.hidden = true;
        photoBig.removeAttribute('src');
        return;
      }

      if (!galleryEl.hidden) {
        if (selectMode) { setSelectMode(false); return; }
        closeGallery();
        return;
      }
      if (!historyMask.hidden) { closeSheet(historyMask); return; }
      if (!resultEl.hidden) { closeResult(); return; }

      if (Date.now() - lastBackAt < 2000) {
        if (typeof AppPlugin.exitApp === 'function') AppPlugin.exitApp();
      } else {
        lastBackAt = Date.now();
        toast('再按一次退出');
      }
    });
  }

  if (isNative && Native && typeof Native.addListener === 'function') {
    Native.addListener('volumeShutter', function () {
      if (resultEl.hidden && galleryEl.hidden && editorEl.hidden && settingsMask.hidden && historyMask.hidden) {
        capture();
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
    updateNotePill();
    updateOrientBtn();
    applyCameraIndicators();
    refreshLatestThumb();
    syncVolumeShutter();
    setStatus('正在启动相机…');

    var ask = (isNative && Native && typeof Native.ensurePermissions === 'function')
      ? Native.ensurePermissions().catch(function () { return null; })
      : Promise.resolve(null);

    ask.then(function () {
      startCamera();
    });
    /* 兜底 1.2 秒淡出，避免权限弹框或降级环境卡住遮罩 */
    setTimeout(dismissSplash, 1200);
  }

  boot();
})();
