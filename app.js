(function () {
  'use strict';

  const video = document.getElementById('video');
  const canvas = document.getElementById('canvas');
  const statusEl = document.getElementById('status');
  const customText = document.getElementById('customText');
  const resultEl = document.getElementById('result');
  const preview = document.getElementById('preview');

  let stream = null;
  let facing = 'environment';
  let location = { lat: null, lng: null, acc: null };
  let lastBlob = null;

  function setStatus(msg, isError) {
    statusEl.textContent = msg;
    statusEl.classList.toggle('error', !!isError);
  }

  /* ---------- 相机 ---------- */

  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('此浏览器不支持摄像头调用，请换用 Chrome 或 Edge', true);
      return;
    }
    if (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      });
      video.srcObject = stream;
      await video.play();
      setStatus('相机就绪');
    } catch (err) {
      const map = {
        NotAllowedError: '相机权限被拒绝，请在浏览器设置里允许本页面使用相机',
        NotFoundError: '没有找到可用的摄像头',
        NotReadableError: '摄像头被其他程序占用，关掉其他相机应用再试'
      };
      setStatus(map[err.name] || ('相机启动失败：' + err.message), true);
    }
  }

  /* ---------- 定位 ---------- */

  function locate() {
    if (!navigator.geolocation) {
      setStatus('此设备不支持定位，将不显示地点');
      return;
    }
    setStatus('正在定位…');
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        location.lat = pos.coords.latitude;
        location.lng = pos.coords.longitude;
        location.acc = pos.coords.accuracy;
        setStatus('相机就绪 · 已定位（精度 ' + Math.round(location.acc) + ' 米）');
      },
      function (err) {
        setStatus('定位失败（' + err.message + '），照片将不含地点');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  }

  /* ---------- 水印绘制 ---------- */

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
           ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function formatWeekday(d) {
    return '星期' + '日一二三四五六'.charAt(d.getDay());
  }

  function formatCoord(lat, lng) {
    var ns = lat >= 0 ? '北纬' : '南纬';
    var ew = lng >= 0 ? '东经' : '西经';
    return ns + Math.abs(lat).toFixed(5) + '° ' + ew + Math.abs(lng).toFixed(5) + '°';
  }

  function drawWatermark(ctx, w, h) {
    var pad = Math.round(w * 0.045);
    var size = Math.round(w * 0.040);
    var gap = Math.round(size * 1.7);

    var now = new Date();
    var lines = [formatDate(now), formatWeekday(now)];
    if (location.lat !== null) {
      lines.push(formatCoord(location.lat, location.lng));
    }
    var custom = customText.value.trim();
    if (custom) {
      lines.push(custom);
    }

    var barW = Math.max(4, Math.round(w * 0.005));
    var blockH = gap * lines.length;
    var top = h - pad - blockH;
    var textX = pad + barW + Math.round(w * 0.022);

    // 左侧竖线
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fillRect(pad, top, barW, blockH);
    ctx.restore();

    // 文字
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = Math.round(size * 0.35);
    ctx.shadowOffsetY = Math.round(size * 0.06);
    ctx.fillStyle = '#ffffff';

    for (var i = 0; i < lines.length; i++) {
      var isFirst = i === 0;
      var fs = isFirst ? size : Math.round(size * 0.82);
      ctx.font = (isFirst ? '600 ' : '400 ') + fs + 'px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(lines[i], textX, top + gap * i + gap / 2);
    }
    ctx.restore();
  }

  /* ---------- 拍照 ---------- */

  function capture() {
    var vw = video.videoWidth;
    var vh = video.videoHeight;
    if (!vw || !vh) {
      setStatus('画面还没准备好，稍等一下再按', true);
      return;
    }

    // 按预览的显示比例裁切，做到所见即所得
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

    canvas.width = sw;
    canvas.height = sh;
    var ctx = canvas.getContext('2d');
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);

    drawWatermark(ctx, sw, sh);

    canvas.toBlob(function (blob) {
      if (!blob) {
        setStatus('生成图片失败，请重试', true);
        return;
      }
      lastBlob = blob;
      preview.src = URL.createObjectURL(blob);
      resultEl.hidden = false;
    }, 'image/jpeg', 0.93);
  }

  /* ---------- 保存 ---------- */

  function fileName() {
    var d = new Date();
    return 'watermark-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) +
           '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds()) + '.jpg';
  }

  async function save() {
    if (!lastBlob) return;
    var name = fileName();
    var file = new File([lastBlob], name, { type: 'image/jpeg' });

    // 手机优先用系统分享，可以直接存入相册
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }

    // 回退：浏览器下载
    var a = document.createElement('a');
    a.href = URL.createObjectURL(lastBlob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  /* ---------- 事件绑定 ---------- */

  document.getElementById('btnShutter').addEventListener('click', capture);

  document.getElementById('btnFlip').addEventListener('click', function () {
    facing = facing === 'environment' ? 'user' : 'environment';
    startCamera();
  });

  document.getElementById('btnLocate').addEventListener('click', locate);

  document.getElementById('btnRetake').addEventListener('click', function () {
    resultEl.hidden = true;
    if (preview.src) {
      URL.revokeObjectURL(preview.src);
      preview.removeAttribute('src');
    }
    lastBlob = null;
  });

  document.getElementById('btnSave').addEventListener('click', save);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    } else if (!resultEl.hidden === false) {
      startCamera();
    }
  });

  /* ---------- 启动 ---------- */

  startCamera();
  locate();
})();
