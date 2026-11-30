package com.yzf.watermarkcam;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;

import androidx.annotation.NonNull;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.FocusMeteringAction;
import androidx.camera.core.ImageCapture;
import androidx.camera.core.ImageCaptureException;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.MeteringPoint;
import androidx.camera.core.Preview;
import androidx.camera.core.ZoomState;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.google.common.util.concurrent.ListenableFuture;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * 原生桥：相机权限、按需定位、写系统相册、留无水印原图、内置相册与重制。
 */
@CapacitorPlugin(
    name = "WatermarkNative",
    permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
        @Permission(
            alias = "location",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        )
    }
)
public class WatermarkNativePlugin extends Plugin {

    private static final String PREFS = "wm_photos";
    private static final String KEY_INDEX = "index";
    private static final String ALBUM = "水印相机";
    private static final String RAW_DIR = "raw";
    private static final int MAX_LIST = 1000;
    private static final int MAX_RAW_FILES = 300;
    private static final long LOCATE_TIMEOUT_MS = 15000L;
    private static final int MAX_CAPTURE_SIDE = 2048;

    private static volatile WatermarkNativePlugin instance;
    private volatile boolean volumeShutterActive = false;
    private volatile byte[] pendingRawBytes = null;

    public static WatermarkNativePlugin getInstance() {
        return instance;
    }

    @Override
    public void load() {
        super.load();
        instance = this;
    }

    public boolean shouldInterceptVolumeKey() {
        return volumeShutterActive;
    }

    public void emitVolumeShutter() {
        notifyListeners("volumeShutter", new JSObject());
    }

    @PluginMethod
    public void setVolumeShutter(PluginCall call) {
        volumeShutterActive = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        JSObject ret = new JSObject();
        ret.put("enabled", volumeShutterActive);
        call.resolve(ret);
    }

    @PluginMethod
    public void setOrientation(final PluginCall call) {
        final String mode = call.getString("mode", "portrait");
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if ("landscape".equals(mode)) {
                    getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
                } else {
                    getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                }
                new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        rebindCameraForRotation();
                    }
                }, 280L);
                JSObject ret = new JSObject();
                ret.put("mode", mode);
                call.resolve(ret);
            }
        });
    }

    private int currentDisplayRotation() {
        try {
            if (previewView != null && previewView.getDisplay() != null) {
                return previewView.getDisplay().getRotation();
            }
            if (getActivity() != null && getActivity().getWindowManager() != null
                && getActivity().getWindowManager().getDefaultDisplay() != null) {
                return getActivity().getWindowManager().getDefaultDisplay().getRotation();
            }
        } catch (Throwable ignored) {}
        return android.view.Surface.ROTATION_0;
    }

    private void syncCameraRotation() {
        int rot = currentDisplayRotation();
        if (previewUseCase != null) {
            previewUseCase.setTargetRotation(rot);
        }
        if (imageCapture != null) {
            imageCapture.setTargetRotation(rot);
        }
    }

    private void rebindCameraForRotation() {
        if (cameraProvider == null || previewView == null || activeCamera == null) {
            syncCameraRotation();
            return;
        }
        try {
            applyPreviewBounds();
            cameraProvider.unbindAll();
            CameraSelector selector = new CameraSelector.Builder()
                .requireLensFacing(currentLensFacing)
                .build();
            int rot = currentDisplayRotation();
            previewUseCase = new Preview.Builder()
                .setTargetRotation(rot)
                .build();
            previewUseCase.setSurfaceProvider(previewView.getSurfaceProvider());
            imageCapture = new ImageCapture.Builder()
                .setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
                .setTargetRotation(rot)
                .build();
            activeCamera = cameraProvider.bindToLifecycle(
                getActivity(), selector, previewUseCase, imageCapture);
            applyFlashState();
        } catch (Throwable ignored) {
            syncCameraRotation();
        }
    }

    /* CameraX 状态 */
    private PreviewView previewView;
    private ProcessCameraProvider cameraProvider;
    private Camera activeCamera;
    private Preview previewUseCase;
    private ImageCapture imageCapture;
    private ExecutorService cameraExecutor;
    private ExecutorService ioExecutor;
    private int currentLensFacing = CameraSelector.LENS_FACING_BACK;
    private String currentFlashMode = "off";
    private float lastBoundX = 0f, lastBoundY = 0f, lastBoundW = 0f, lastBoundH = 0f;

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        if (instance == this) instance = null;
        if (cameraExecutor != null) {
            cameraExecutor.shutdown();
            cameraExecutor = null;
        }
        if (ioExecutor != null) {
            ioExecutor.shutdown();
            ioExecutor = null;
        }
    }

    private ExecutorService ensureCameraExecutor() {
        if (cameraExecutor == null || cameraExecutor.isShutdown()) {
            cameraExecutor = Executors.newSingleThreadExecutor();
        }
        return cameraExecutor;
    }

    private ExecutorService ensureIoExecutor() {
        if (ioExecutor == null || ioExecutor.isShutdown()) {
            ioExecutor = Executors.newSingleThreadExecutor();
        }
        return ioExecutor;
    }

    /* ---------------- 原生 CameraX ---------------- */

    @PluginMethod
    public void startNativeCamera(final PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "nativeCameraPermissionCallback");
            return;
        }
        doStartNativeCamera(call);
    }

    @PermissionCallback
    private void nativeCameraPermissionCallback(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.reject("相机权限被拒绝，请在系统设置里允许本应用使用相机");
            return;
        }
        doStartNativeCamera(call);
    }

    private void doStartNativeCamera(final PluginCall call) {
        String facingStr = call.getString("facing", "environment");
        currentLensFacing = "user".equals(facingStr)
            ? CameraSelector.LENS_FACING_FRONT
            : CameraSelector.LENS_FACING_BACK;

        Double bx = call.getDouble("x");
        Double by = call.getDouble("y");
        Double bw = call.getDouble("width");
        Double bh = call.getDouble("height");
        if (bx != null && by != null && bw != null && bh != null && bw > 0 && bh > 0) {
            lastBoundX = bx.floatValue();
            lastBoundY = by.floatValue();
            lastBoundW = bw.floatValue();
            lastBoundH = bh.floatValue();
        }

        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    WebView webView = getBridge().getWebView();
                    ViewGroup parent = (ViewGroup) webView.getParent();
                    if (parent == null) {
                        call.reject("无法挂载相机视图");
                        return;
                    }

                    if (previewView == null) {
                        previewView = new PreviewView(getContext());
                        previewView.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
                        previewView.setScaleType(PreviewView.ScaleType.FILL_CENTER);
                        parent.addView(previewView, 0);
                    } else if (previewView.getParent() == null) {
                        parent.addView(previewView, 0);
                    }

                    applyPreviewBounds();
                    previewView.setVisibility(View.VISIBLE);
                    webView.setBackgroundColor(Color.TRANSPARENT);

                    final ListenableFuture<ProcessCameraProvider> future =
                        ProcessCameraProvider.getInstance(getContext());
                    future.addListener(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                cameraProvider = future.get();
                                bindCameraUseCases(call);
                            } catch (Throwable e) {
                                call.reject("相机启动失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
                            }
                        }
                    }, ContextCompat.getMainExecutor(getContext()));
                } catch (Throwable e) {
                    call.reject("相机初始化失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
                }
            }
        });
    }

    private void bindCameraUseCases(PluginCall call) {
        if (cameraProvider == null || previewView == null) {
            call.reject("相机未就绪");
            return;
        }
        try {
            cameraProvider.unbindAll();

            CameraSelector selector = new CameraSelector.Builder()
                .requireLensFacing(currentLensFacing)
                .build();

            int rot = currentDisplayRotation();
            previewUseCase = new Preview.Builder()
                .setTargetRotation(rot)
                .build();
            previewUseCase.setSurfaceProvider(previewView.getSurfaceProvider());

            imageCapture = new ImageCapture.Builder()
                .setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
                .setTargetRotation(rot)
                .build();

            activeCamera = cameraProvider.bindToLifecycle(
                getActivity(), selector, previewUseCase, imageCapture);

            applyFlashState();

            float minZoom = 1f;
            float maxZoom = 1f;
            ZoomState zs = activeCamera.getCameraInfo().getZoomState().getValue();
            if (zs != null) {
                minZoom = zs.getMinZoomRatio();
                maxZoom = zs.getMaxZoomRatio();
            }
            boolean hasFlash = activeCamera.getCameraInfo().hasFlashUnit();

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("minZoom", (double) minZoom);
            ret.put("maxZoom", (double) maxZoom);
            ret.put("hasFlash", hasFlash);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject("绑定镜头失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
        }
    }

    private void applyPreviewBounds() {
        if (previewView == null) return;
        float density = getContext().getResources().getDisplayMetrics().density;
        ViewGroup.LayoutParams rawLp = previewView.getLayoutParams();
        if (rawLp instanceof ViewGroup.MarginLayoutParams) {
            ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) rawLp;
            if (lastBoundW > 0 && lastBoundH > 0) {
                lp.width = Math.max(1, Math.round(lastBoundW * density));
                lp.height = Math.max(1, Math.round(lastBoundH * density));
                lp.leftMargin = Math.round(lastBoundX * density);
                lp.topMargin = Math.round(lastBoundY * density);
            } else {
                lp.width = ViewGroup.LayoutParams.MATCH_PARENT;
                lp.height = ViewGroup.LayoutParams.MATCH_PARENT;
                lp.leftMargin = 0;
                lp.topMargin = 0;
            }
            previewView.setLayoutParams(lp);
        }
    }

    @PluginMethod
    public void setCameraBounds(final PluginCall call) {
        Double bx = call.getDouble("x");
        Double by = call.getDouble("y");
        Double bw = call.getDouble("width");
        Double bh = call.getDouble("height");
        if (bx != null && by != null && bw != null && bh != null && bw > 0 && bh > 0) {
            lastBoundX = bx.floatValue();
            lastBoundY = by.floatValue();
            lastBoundW = bw.floatValue();
            lastBoundH = bh.floatValue();
            getActivity().runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applyPreviewBounds();
                }
            });
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopNativeCamera(final PluginCall call) {
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (activeCamera != null && activeCamera.getCameraInfo().hasFlashUnit()) {
                        activeCamera.getCameraControl().enableTorch(false);
                    }
                    if (cameraProvider != null) {
                        cameraProvider.unbindAll();
                    }
                    activeCamera = null;
                    imageCapture = null;
                    if (previewView != null) {
                        previewView.setVisibility(View.GONE);
                    }
                    WebView webView = getBridge().getWebView();
                    if (webView != null) {
                        webView.setBackgroundColor(Color.BLACK);
                    }
                } catch (Throwable ignored) {}
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void focusAt(final PluginCall call) {
        final double nx = call.getDouble("x", 0.5);
        final double ny = call.getDouble("y", 0.5);
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (activeCamera == null || previewView == null) {
                    call.resolve(new JSObject());
                    return;
                }
                int w = previewView.getWidth();
                int h = previewView.getHeight();
                if (w <= 0 || h <= 0) {
                    call.resolve(new JSObject());
                    return;
                }
                try {
                    float px = (float) Math.max(0.0, Math.min(1.0, nx)) * w;
                    float py = (float) Math.max(0.0, Math.min(1.0, ny)) * h;
                    MeteringPoint pt = previewView.getMeteringPointFactory().createPoint(px, py);
                    FocusMeteringAction action = new FocusMeteringAction.Builder(
                        pt,
                        FocusMeteringAction.FLAG_AF | FocusMeteringAction.FLAG_AE | FocusMeteringAction.FLAG_AWB
                    ).setAutoCancelDuration(3, TimeUnit.SECONDS).build();
                    activeCamera.getCameraControl().startFocusAndMetering(action);
                } catch (Throwable ignored) {}
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void setFlashMode(final PluginCall call) {
        final String mode = call.getString("mode", "off");
        currentFlashMode = mode;
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                applyFlashState();
                JSObject ret = new JSObject();
                ret.put("mode", currentFlashMode);
                call.resolve(ret);
            }
        });
    }

    private void applyFlashState() {
        if (activeCamera == null || imageCapture == null) return;
        boolean hasFlash = activeCamera.getCameraInfo().hasFlashUnit();
        if (!hasFlash) {
            imageCapture.setFlashMode(ImageCapture.FLASH_MODE_OFF);
            return;
        }
        try {
            if ("torch".equals(currentFlashMode)) {
                imageCapture.setFlashMode(ImageCapture.FLASH_MODE_OFF);
                activeCamera.getCameraControl().enableTorch(true);
            } else {
                activeCamera.getCameraControl().enableTorch(false);
                if ("on".equals(currentFlashMode)) {
                    imageCapture.setFlashMode(ImageCapture.FLASH_MODE_ON);
                } else if ("auto".equals(currentFlashMode)) {
                    imageCapture.setFlashMode(ImageCapture.FLASH_MODE_AUTO);
                } else {
                    imageCapture.setFlashMode(ImageCapture.FLASH_MODE_OFF);
                }
            }
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void setZoom(final PluginCall call) {
        final double req = call.getDouble("ratio", 1.0);
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                double applied = 1.0;
                if (activeCamera != null) {
                    ZoomState zs = activeCamera.getCameraInfo().getZoomState().getValue();
                    float minZ = zs != null ? zs.getMinZoomRatio() : 1f;
                    float maxZ = zs != null ? zs.getMaxZoomRatio() : 1f;
                    float target = (float) Math.max(minZ, Math.min(maxZ, req));
                    try {
                        activeCamera.getCameraControl().setZoomRatio(target);
                        applied = target;
                    } catch (Throwable ignored) {}
                }
                JSObject ret = new JSObject();
                ret.put("ratio", applied);
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void takeNativePhoto(final PluginCall call) {
        if (imageCapture == null || previewView == null) {
            call.reject("相机还没准备好");
            return;
        }

        syncCameraRotation();

        final float targetRatio = (previewView.getWidth() > 0 && previewView.getHeight() > 0)
            ? ((float) previewView.getWidth() / (float) previewView.getHeight())
            : 0f;
        final boolean mirrorFront = (currentLensFacing == CameraSelector.LENS_FACING_FRONT);

        imageCapture.takePicture(
            ensureCameraExecutor(),
            new ImageCapture.OnImageCapturedCallback() {
                @Override
                public void onCaptureSuccess(@NonNull ImageProxy image) {
                    byte[] bytes;
                    int rotation;
                    try {
                        rotation = image.getImageInfo().getRotationDegrees();
                        ByteBuffer buf = image.getPlanes()[0].getBuffer();
                        bytes = new byte[buf.remaining()];
                        buf.get(bytes);
                    } finally {
                        image.close();
                    }
                    try {
                        Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                        if (bmp == null) {
                            call.reject("照片解码失败");
                            return;
                        }

                        if (rotation != 0 || mirrorFront) {
                            Matrix m = new Matrix();
                            if (rotation != 0) m.postRotate(rotation);
                            if (mirrorFront) m.postScale(-1f, 1f);
                            Bitmap rotated = Bitmap.createBitmap(
                                bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
                            if (rotated != bmp) bmp.recycle();
                            bmp = rotated;
                        }

                        /* 按取景框宽高比精确中心裁切，与预览所见即所得 */
                        if (targetRatio > 0f) {
                            int bw = bmp.getWidth();
                            int bh = bmp.getHeight();
                            float srcRatio = (float) bw / (float) bh;
                            int cx = 0, cy = 0, cw = bw, ch = bh;
                            if (srcRatio > targetRatio) {
                                cw = Math.max(1, Math.round(bh * targetRatio));
                                cx = Math.max(0, (bw - cw) / 2);
                            } else if (srcRatio < targetRatio) {
                                ch = Math.max(1, Math.round(bw / targetRatio));
                                cy = Math.max(0, (bh - ch) / 2);
                            }
                            if (cw != bw || ch != bh) {
                                Bitmap cropped = Bitmap.createBitmap(bmp, cx, cy, cw, ch);
                                if (cropped != bmp) bmp.recycle();
                                bmp = cropped;
                            }
                        }

                        int longest = Math.max(bmp.getWidth(), bmp.getHeight());
                        if (longest > MAX_CAPTURE_SIDE) {
                            float s = (float) MAX_CAPTURE_SIDE / longest;
                            Bitmap scaled = Bitmap.createScaledBitmap(
                                bmp,
                                Math.max(1, Math.round(bmp.getWidth() * s)),
                                Math.max(1, Math.round(bmp.getHeight() * s)),
                                true);
                            if (scaled != bmp) bmp.recycle();
                            bmp = scaled;
                        }

                        int outW = bmp.getWidth();
                        int outH = bmp.getHeight();
                        ByteArrayOutputStream bos = new ByteArrayOutputStream();
                        bmp.compress(Bitmap.CompressFormat.JPEG, 92, bos);
                        byte[] rawJpeg = bos.toByteArray();
                        pendingRawBytes = rawJpeg;

                        /* 仅生成轻量预览图传给 WebView，大幅提速并省内存 */
                        int previewMax = 960;
                        Bitmap prevBmp = bmp;
                        if (Math.max(outW, outH) > previewMax) {
                            float ps = (float) previewMax / Math.max(outW, outH);
                            prevBmp = Bitmap.createScaledBitmap(
                                bmp,
                                Math.max(1, Math.round(outW * ps)),
                                Math.max(1, Math.round(outH * ps)),
                                true);
                        }
                        ByteArrayOutputStream prevBos = new ByteArrayOutputStream();
                        prevBmp.compress(Bitmap.CompressFormat.JPEG, 82, prevBos);
                        if (prevBmp != bmp) prevBmp.recycle();
                        bmp.recycle();

                        JSObject ret = new JSObject();
                        ret.put("preview", Base64.encodeToString(prevBos.toByteArray(), Base64.NO_WRAP));
                        ret.put("width", outW);
                        ret.put("height", outH);
                        call.resolve(ret);
                    } catch (Throwable e) {
                        call.reject("处理照片失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()));
                    }
                }

                @Override
                public void onError(@NonNull ImageCaptureException exception) {
                    call.reject("拍照失败：" + (exception.getMessage() == null ? "未知错误" : exception.getMessage()));
                }
            }
        );
    }

    /* ---------------- 权限 ---------------- */

    @PluginMethod
    public void ensurePermissions(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("camera", "granted");
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("camera", call, "cameraPermissionCallback");
    }

    @PermissionCallback
    private void cameraPermissionCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("camera", getPermissionState("camera").toString());
        call.resolve(ret);
    }

    /* ---------------- 定位（按需） ---------------- */

    @PluginMethod
    public void getLocation(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "locationPermissionCallback");
            return;
        }
        doLocate(call);
    }

    @PermissionCallback
    private void locationPermissionCallback(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("message", "定位权限被拒绝");
            call.resolve(ret);
            return;
        }
        doLocate(call);
    }

    private void doLocate(final PluginCall call) {
        final LocationManager lm =
            (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);

        if (lm == null) {
            JSObject ret = new JSObject();
            ret.put("message", "系统定位服务不可用");
            call.resolve(ret);
            return;
        }

        boolean gpsOn = false, netOn = false;
        try {
            gpsOn = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
            netOn = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Throwable ignored) {}

        if (!gpsOn && !netOn) {
            JSObject ret = new JSObject();
            ret.put("message", "请打开手机的位置开关");
            call.resolve(ret);
            return;
        }

        Location cached = bestLastKnown(lm, gpsOn, netOn);
        if (cached != null && System.currentTimeMillis() - cached.getTime() < 5 * 60 * 1000L) {
            call.resolve(describe(cached));
            return;
        }

        final Handler handler = new Handler(Looper.getMainLooper());
        final boolean[] done = { false };

        final LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                handler.removeCallbacksAndMessages(null);
                try { lm.removeUpdates(this); } catch (Throwable ignored) {}
                if (done[0]) return;
                done[0] = true;
                call.resolve(describe(location));
            }

            @Override
            public void onStatusChanged(String provider, int status, Bundle extras) {}

            @Override
            public void onProviderEnabled(String provider) {}

            @Override
            public void onProviderDisabled(String provider) {}
        };

        try {
            if (gpsOn) {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0L, 0f, listener,
                    Looper.getMainLooper());
            }
            if (netOn) {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 0L, 0f, listener,
                    Looper.getMainLooper());
            }
        } catch (SecurityException e) {
            JSObject ret = new JSObject();
            ret.put("message", "定位权限被拒绝");
            call.resolve(ret);
            return;
        }

        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (done[0]) return;
                done[0] = true;
                try { lm.removeUpdates(listener); } catch (Throwable ignored) {}
                Location fallback = bestLastKnown(lm, true, true);
                if (fallback != null) {
                    call.resolve(describe(fallback));
                } else {
                    JSObject ret = new JSObject();
                    ret.put("message", "定位超时，到空旷处再试");
                    call.resolve(ret);
                }
            }
        }, LOCATE_TIMEOUT_MS);
    }

    private Location bestLastKnown(LocationManager lm, boolean gpsOn, boolean netOn) {
        Location best = null;
        try {
            if (gpsOn) {
                Location l = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                if (l != null) best = l;
            }
            if (netOn) {
                Location l = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            }
        } catch (SecurityException ignored) {}
        return best;
    }

    private JSObject describe(Location l) {
        JSObject ret = new JSObject();
        ret.put("latitude", l.getLatitude());
        ret.put("longitude", l.getLongitude());
        ret.put("accuracy", (double) l.getAccuracy());
        ret.put("time", l.getTime());
        return ret;
    }

    /* ---------------- 分享 ---------------- */

    @PluginMethod
    public void shareImage(final PluginCall call) {
        String b64 = call.getString("base64");
        String name = call.getString("fileName", "WM.jpg");

        if (b64 == null || b64.isEmpty()) {
            call.reject("缺少图片数据");
            return;
        }

        byte[] data;
        try {
            data = Base64.decode(b64, Base64.DEFAULT);
        } catch (Throwable e) {
            call.reject("图片数据解码失败");
            return;
        }

        try {
            File dir = new File(getContext().getCacheDir(), "share");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建临时目录");

            File[] olds = dir.listFiles();
            if (olds != null) {
                for (File f : olds) {
                    if (!f.getName().equals(name)) f.delete();
                }
            }

            File out = new File(dir, name);
            FileOutputStream fos = null;
            try {
                fos = new FileOutputStream(out);
                fos.write(data);
                fos.flush();
            } finally {
                if (fos != null) { try { fos.close(); } catch (Throwable ignored) {} }
            }

            Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                out
            );

            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("image/jpeg");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(android.content.ClipData.newRawUri("", uri));

            Intent chooser = Intent.createChooser(send, "分享照片");
            getActivity().startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("message", "已打开分享");
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject(e.getMessage() == null ? "分享失败" : e.getMessage());
        }
    }

    /* ---------------- 原生合并透明水印层并保存/分享 ---------------- */

    @PluginMethod
    public void saveWithOverlay(final PluginCall call) {
        final String overlayB64 = call.getString("overlayBase64", "");
        final String name = call.getString("fileName", "WM.jpg");
        final String place = call.getString("place", "");
        final String note = call.getString("note", "");
        final String time = call.getString("time", "");
        final boolean doShare = Boolean.TRUE.equals(call.getBoolean("share", false));
        final boolean skipSave = Boolean.TRUE.equals(call.getBoolean("skipSave", false));

        final byte[] rawBytes = pendingRawBytes;
        if (rawBytes == null || rawBytes.length == 0) {
            call.reject("没有可保存的照片数据");
            return;
        }
        if (overlayB64 == null || overlayB64.isEmpty()) {
            call.reject("缺少水印图层");
            return;
        }

        /* 非分享模式立即返回，由后台独立 IO 队列顺序落盘，前台零等待 */
        if (!doShare) {
            JSObject fastRet = new JSObject();
            fastRet.put("ok", true);
            fastRet.put("message", "已保存到相册");
            call.resolve(fastRet);
        }

        ensureIoExecutor().execute(new Runnable() {
            @Override
            public void run() {
                Bitmap baseBmp = null;
                Bitmap overlayBmp = null;
                try {
                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inMutable = true;
                    baseBmp = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, opts);
                    if (baseBmp == null) {
                        if (doShare) call.reject("原图解码失败");
                        return;
                    }

                    byte[] overlayBytes = Base64.decode(overlayB64, Base64.DEFAULT);
                    overlayBmp = BitmapFactory.decodeByteArray(overlayBytes, 0, overlayBytes.length);
                    if (overlayBmp != null) {
                        Canvas canvas = new Canvas(baseBmp);
                        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
                        Rect dst = new Rect(0, 0, baseBmp.getWidth(), baseBmp.getHeight());
                        canvas.drawBitmap(overlayBmp, null, dst, paint);
                        overlayBmp.recycle();
                        overlayBmp = null;
                    }

                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    baseBmp.compress(Bitmap.CompressFormat.JPEG, 92, bos);
                    baseBmp.recycle();
                    baseBmp = null;

                    byte[] merged = bos.toByteArray();

                    if (!skipSave) {
                        Uri uri = writeToGallery(merged, name);
                        String uriStr = uri == null ? "" : uri.toString();
                        String savedRaw = "";
                        try {
                            saveRawFile(rawBytes, name);
                            savedRaw = name;
                        } catch (Throwable ignored) {}
                        if (!uriStr.isEmpty()) {
                            rememberPhoto(uriStr, savedRaw, place, note, time);
                        }
                    }

                    if (doShare) {
                        shareBytes(merged, name);
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        ret.put("message", "已打开分享");
                        call.resolve(ret);
                    }
                } catch (Throwable t) {
                    if (doShare) {
                        call.reject(t.getMessage() == null ? "处理失败" : t.getMessage());
                    }
                } finally {
                    if (overlayBmp != null && !overlayBmp.isRecycled()) overlayBmp.recycle();
                    if (baseBmp != null && !baseBmp.isRecycled()) baseBmp.recycle();
                }
            }
        });
    }

    private void shareBytes(byte[] data, String name) throws Exception {
        File dir = new File(getContext().getCacheDir(), "share");
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建临时目录");

        File[] olds = dir.listFiles();
        if (olds != null) {
            for (File f : olds) {
                if (!f.getName().equals(name)) f.delete();
            }
        }

        File out = new File(dir, name);
        FileOutputStream fos = null;
        try {
            fos = new FileOutputStream(out);
            fos.write(data);
            fos.flush();
        } finally {
            if (fos != null) { try { fos.close(); } catch (Throwable ignored) {} }
        }

        Uri uri = FileProvider.getUriForFile(
            getContext(),
            getContext().getPackageName() + ".fileprovider",
            out
        );

        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("image/jpeg");
        send.putExtra(Intent.EXTRA_STREAM, uri);
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(android.content.ClipData.newRawUri("", uri));

        final Intent chooser = Intent.createChooser(send, "分享照片");
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                getActivity().startActivity(chooser);
            }
        });
    }

    /* ---------------- 存相册 ---------------- */

    @PluginMethod
    public void saveImage(final PluginCall call) {
        final String b64 = call.getString("base64");
        final String name = call.getString("fileName", "WM.jpg");

        if (b64 == null || b64.isEmpty()) {
            call.reject("缺少图片数据");
            return;
        }

        final String rawRef = call.getString("rawRef", "");
        final boolean usePendingRaw = Boolean.TRUE.equals(call.getBoolean("usePendingRaw", false));
        final String place = call.getString("place", "");
        final String note = call.getString("note", "");
        final String time = call.getString("time", "");
        final boolean fastReturn = Boolean.TRUE.equals(call.getBoolean("fastReturn", false));
        final byte[] cachedRaw = usePendingRaw ? pendingRawBytes : null;
        if (usePendingRaw) pendingRawBytes = null;

        if (fastReturn) {
            JSObject fastRet = new JSObject();
            fastRet.put("uri", "");
            fastRet.put("message", "已保存到相册");
            call.resolve(fastRet);
        }

        ensureIoExecutor().execute(new Runnable() {
            @Override
            public void run() {
                byte[] data;
                try {
                    data = Base64.decode(b64, Base64.DEFAULT);
                } catch (Throwable t) {
                    if (!fastReturn) call.reject("图片数据解码失败：" + t.getMessage());
                    return;
                }

                try {
                    Uri uri = writeToGallery(data, name);
                    String uriStr = uri == null ? "" : uri.toString();

                    String finalRaw = rawRef == null ? "" : rawRef;
                    if (cachedRaw != null && cachedRaw.length > 0) {
                        try {
                            saveRawFile(cachedRaw, name);
                            finalRaw = name;
                        } catch (Throwable ignored) {}
                    }

                    if (!uriStr.isEmpty()) {
                        rememberPhoto(uriStr, finalRaw, place, note, time);
                    }

                    if (!fastReturn) {
                        JSObject ret = new JSObject();
                        ret.put("uri", uriStr);
                        ret.put("message", "已保存到相册");
                        call.resolve(ret);
                    }
                } catch (Throwable t) {
                    if (!fastReturn) call.reject(t.getMessage() == null ? "保存失败" : t.getMessage());
                }
            }
        });
    }

    /* 原图单独存：成片已经落盘，这一步失败也不影响照片，只是不能重制 */
    @PluginMethod
    public void saveRaw(PluginCall call) {
        String b64 = call.getString("base64", "");
        String uri = call.getString("uri", "");
        String name = call.getString("fileName", "");

        if (b64.isEmpty() || uri.isEmpty() || name.isEmpty()) {
            call.reject("参数不全");
            return;
        }

        try {
            byte[] data = Base64.decode(b64, Base64.DEFAULT);
            saveRawFile(data, name);
            attachRaw(uri, name);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject(t.getMessage() == null ? "原图保存失败" : t.getMessage());
        }
    }

    private Uri writeToGallery(byte[] data, String name) throws Exception {
        ContentResolver cr = getContext().getContentResolver();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, name);
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            values.put(
                MediaStore.Images.Media.RELATIVE_PATH,
                Environment.DIRECTORY_PICTURES + File.separator + ALBUM
            );
            values.put(MediaStore.Images.Media.IS_PENDING, 1);

            Uri uri = cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new Exception("无法在相册中创建条目");

            OutputStream os = null;
            try {
                os = cr.openOutputStream(uri);
                if (os == null) throw new Exception("无法写入相册");
                os.write(data);
                os.flush();
            } catch (Throwable e) {
                cr.delete(uri, null, null);
                throw e;
            } finally {
                if (os != null) { try { os.close(); } catch (Throwable ignored) {} }
            }

            ContentValues done = new ContentValues();
            done.put(MediaStore.Images.Media.IS_PENDING, 0);
            cr.update(uri, done, null, null);
            return uri;
        }

        File dir = new File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), ALBUM);
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建相册目录");

        File out = new File(dir, name);
        FileOutputStream fos = null;
        try {
            fos = new FileOutputStream(out);
            fos.write(data);
            fos.flush();
        } finally {
            if (fos != null) { try { fos.close(); } catch (Throwable ignored) {} }
        }

        MediaScannerConnection.scanFile(
            getContext(), new String[] { out.getAbsolutePath() },
            new String[] { "image/jpeg" }, null);

        return Uri.fromFile(out);
    }

    /* ---------------- 无水印原图 ---------------- */

    private File rawDir() {
        File dir = new File(getContext().getFilesDir(), RAW_DIR);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private void saveRawFile(byte[] data, String name) throws Exception {
        File dir = rawDir();
        File out = new File(dir, name);
        FileOutputStream fos = null;
        try {
            fos = new FileOutputStream(out);
            fos.write(data);
            fos.flush();
        } finally {
            if (fos != null) { try { fos.close(); } catch (Throwable ignored) {} }
        }

        /* 只留最近 300 份原图，防止占满存储 */
        File[] all = dir.listFiles();
        if (all != null && all.length > MAX_RAW_FILES) {
            java.util.Arrays.sort(all, new java.util.Comparator<File>() {
                @Override
                public int compare(File a, File b) {
                    return Long.compare(a.lastModified(), b.lastModified());
                }
            });
            for (int i = 0; i < all.length - MAX_RAW_FILES; i++) all[i].delete();
        }
    }

    /* 把原图名字回填到对应照片的索引项上 */
    private void attachRaw(String uri, String rawName) {
        try {
            JSONArray arr = readIndex();
            JSONArray next = new JSONArray();

            for (int i = 0; i < arr.length(); i++) {
                Object o = arr.opt(i);
                JSONObject ob = arr.optJSONObject(i);

                if (ob != null && uri.equals(ob.optString("uri", ""))) {
                    ob.put("raw", rawName);
                }
                next.put(o);
            }

            prefs().edit().putString(KEY_INDEX, next.toString()).apply();
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void getRawPhoto(final PluginCall call) {
        final String name = call.getString("name", "");
        if (name.isEmpty()) {
            call.reject("缺少原图标识");
            return;
        }
        getBridge().execute(new Runnable() {
            @Override
            public void run() {
                try {
                    File f = new File(rawDir(), name);
                    if (!f.exists()) {
                        call.reject("原图已不在");
                        return;
                    }
                    byte[] buf = new byte[(int) f.length()];
                    java.io.FileInputStream in = new java.io.FileInputStream(f);
                    try {
                        int off = 0;
                        while (off < buf.length) {
                            int n = in.read(buf, off, buf.length - off);
                            if (n <= 0) break;
                            off += n;
                        }
                    } finally {
                        in.close();
                    }
                    JSObject ret = new JSObject();
                    ret.put("data", Base64.encodeToString(buf, Base64.NO_WRAP));
                    call.resolve(ret);
                } catch (Throwable e) {
                    call.reject(e.getMessage() == null ? "读取原图失败" : e.getMessage());
                }
            }
        });
    }

    /* ---------------- 照片索引 ---------------- */

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private JSONArray readIndex() {
        SharedPreferences p = prefs();

        String raw = p.getString(KEY_INDEX, null);

        /* 旧版本把索引存在 "uris" 键下，先迁移过来，否则老照片在相册里会"消失" */
        if (raw == null) {
            String legacy = p.getString("uris", null);
            if (legacy != null) {
                JSONArray out = new JSONArray();
                try {
                    JSONArray old = new JSONArray(legacy);
                    for (int i = 0; i < old.length(); i++) {
                        String u = old.optString(i, "");
                        if (u.isEmpty()) continue;
                        JSONObject o = new JSONObject();
                        o.put("uri", u);
                        o.put("raw", "");
                        o.put("place", "");
                        o.put("note", "");
                        o.put("time", "");
                        out.put(o);
                    }
                } catch (Throwable ignored) {}
                p.edit().putString(KEY_INDEX, out.toString()).apply();
                return out;
            }
            return new JSONArray();
        }

        try {
            return new JSONArray(raw);
        } catch (Throwable t) {
            return new JSONArray();
        }
    }

    private void rememberPhoto(String uri, String raw, String place, String note, String time) {
        try {
            JSONArray old = readIndex();
            JSONArray next = new JSONArray();

            JSONObject item = new JSONObject();
            item.put("uri", uri);
            item.put("raw", raw == null ? "" : raw);
            item.put("place", place == null ? "" : place);
            item.put("note", note == null ? "" : note);
            item.put("time", time == null ? "" : time);
            next.put(item);

            for (int i = 0; i < old.length() && next.length() < MAX_LIST; i++) {
                Object o = old.opt(i);
                String u = (o instanceof String) ? (String) o : old.optJSONObject(i) == null
                    ? "" : old.optJSONObject(i).optString("uri", "");
                if (!u.isEmpty() && !u.equals(uri)) next.put(o);
            }

            prefs().edit().putString(KEY_INDEX, next.toString()).apply();
        } catch (Throwable ignored) {}
    }

    /* ---------------- 内置相册 ---------------- */

    @PluginMethod
    public void listPhotos(final PluginCall call) {
        final int offset = Math.max(0, call.getInt("offset", 0));
        final int limit = Math.max(1, Math.min(60, call.getInt("limit", 30)));
        final String query = call.getString("query", "").trim().toLowerCase(java.util.Locale.ROOT);

        getBridge().execute(new Runnable() {
            @Override
            public void run() {
                JSArray photos = new JSArray();
                int matched = 0;
                boolean hasMore = false;
                try {
                    JSONArray arr = readIndex();

                    for (int i = 0; i < arr.length(); i++) {
                        Object o = arr.opt(i);
                        String u, raw = "", place = "", note = "", time = "";

                        if (o instanceof String) {
                            u = (String) o;
                        } else {
                            JSONObject ob = arr.optJSONObject(i);
                            if (ob == null) continue;
                            u = ob.optString("uri", "");
                            raw = ob.optString("raw", "");
                            place = ob.optString("place", "");
                            note = ob.optString("note", "");
                            time = ob.optString("time", "");
                        }

                        if (u.isEmpty()) continue;

                        if (!query.isEmpty()) {
                            String hay = (place + " " + note).toLowerCase(java.util.Locale.ROOT);
                            if (!hay.contains(query)) continue;
                        }

                        if (matched < offset) {
                            matched++;
                            continue;
                        }

                        if (photos.length() >= limit) {
                            hasMore = true;
                            matched++;
                            continue;
                        }

                        String thumb = thumbBase64(Uri.parse(u), 300);
                        if (thumb == null) continue;

                        JSObject item = new JSObject();
                        item.put("uri", u);
                        item.put("thumb", thumb);
                        item.put("raw", raw);
                        item.put("place", place);
                        item.put("note", note);
                        item.put("time", time);
                        photos.put(item);
                        matched++;
                    }
                } catch (Throwable ignored) {}

                JSObject ret = new JSObject();
                ret.put("photos", photos);
                ret.put("total", matched);
                ret.put("hasMore", hasMore);
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void getPhotoData(final PluginCall call) {
        final String s = call.getString("uri", "");
        if (s.isEmpty()) {
            call.reject("缺少图片地址");
            return;
        }
        getBridge().execute(new Runnable() {
            @Override
            public void run() {
                String data = thumbBase64(Uri.parse(s), 1600);
                if (data == null) {
                    call.reject("读不到这张照片");
                    return;
                }
                JSObject ret = new JSObject();
                ret.put("data", data);
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void deletePhoto(final PluginCall call) {
        final String uriStr = call.getString("uri", "");
        if (uriStr.isEmpty()) {
            call.reject("缺少图片地址");
            return;
        }
        getBridge().execute(new Runnable() {
            @Override
            public void run() {
                try {
                    java.util.List<String> list = new java.util.ArrayList<>();
                    list.add(uriStr);
                    int deleted = performBatchDelete(list);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("deleted", deleted);
                    call.resolve(ret);
                } catch (SecurityException se) {
                    call.reject("没有权限删除这张照片");
                } catch (Throwable e) {
                    call.reject(e.getMessage() == null ? "删除失败" : e.getMessage());
                }
            }
        });
    }

    @PluginMethod
    public void deletePhotos(final PluginCall call) {
        final JSArray arr = call.getArray("uris");
        if (arr == null || arr.length() == 0) {
            call.reject("未选择照片");
            return;
        }
        final java.util.List<String> list = new java.util.ArrayList<>();
        for (int i = 0; i < arr.length(); i++) {
            String u = arr.optString(i, "");
            if (!u.isEmpty()) list.add(u);
        }
        if (list.isEmpty()) {
            call.reject("未选择照片");
            return;
        }
        getBridge().execute(new Runnable() {
            @Override
            public void run() {
                try {
                    int deleted = performBatchDelete(list);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("deleted", deleted);
                    call.resolve(ret);
                } catch (SecurityException se) {
                    call.reject("没有权限删除部分照片");
                } catch (Throwable e) {
                    call.reject(e.getMessage() == null ? "批量删除失败" : e.getMessage());
                }
            }
        });
    }

    private int performBatchDelete(java.util.List<String> uris) {
        java.util.Set<String> toRemove = new java.util.HashSet<>();
        for (String uriStr : uris) {
            Uri uri = Uri.parse(uriStr);
            if ("file".equalsIgnoreCase(uri.getScheme())) {
                String path = uri.getPath();
                if (path != null) {
                    File f = new File(path);
                    if (f.exists()) f.delete();
                    MediaScannerConnection.scanFile(
                        getContext(), new String[] { path },
                        new String[] { "image/jpeg" }, null);
                }
                toRemove.add(uriStr);
            } else {
                try {
                    getContext().getContentResolver().delete(uri, null, null);
                    toRemove.add(uriStr);
                } catch (IllegalArgumentException ignored) {
                    // 照片可能已在系统相册中被删除，继续清理本地索引
                    toRemove.add(uriStr);
                }
            }
        }

        java.util.Set<String> candidateRaws = removeManyFromIndex(toRemove);
        for (String rawName : candidateRaws) {
            if (rawName != null && !rawName.isEmpty() && !isRawReferenced(rawName)) {
                File rawFile = new File(rawDir(), rawName);
                if (rawFile.exists()) rawFile.delete();
            }
        }
        return toRemove.size();
    }

    private java.util.Set<String> removeManyFromIndex(java.util.Set<String> uris) {
        java.util.Set<String> removedRaws = new java.util.HashSet<>();
        try {
            JSONArray arr = readIndex();
            JSONArray next = new JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                Object o = arr.opt(i);
                if (o instanceof String) {
                    if (uris.contains(o)) continue;
                    next.put(o);
                } else {
                    JSONObject ob = arr.optJSONObject(i);
                    if (ob == null) continue;
                    String u = ob.optString("uri", "");
                    if (uris.contains(u)) {
                        String raw = ob.optString("raw", "");
                        if (!raw.isEmpty()) removedRaws.add(raw);
                        continue;
                    }
                    next.put(ob);
                }
            }
            prefs().edit().putString(KEY_INDEX, next.toString()).apply();
        } catch (Throwable ignored) {}
        return removedRaws;
    }

    private boolean isRawReferenced(String rawName) {
        try {
            JSONArray arr = readIndex();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject ob = arr.optJSONObject(i);
                if (ob != null && rawName.equals(ob.optString("raw", ""))) {
                    return true;
                }
            }
        } catch (Throwable ignored) {}
        return false;
    }

    /** 读取并缩放为 base64 JPEG，用于在网页里显示 */
    private String thumbBase64(Uri uri, int maxSide) {
        InputStream is = null;
        try {
            ContentResolver cr = getContext().getContentResolver();

            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            is = cr.openInputStream(uri);
            if (is == null) return null;
            BitmapFactory.decodeStream(is, null, bounds);
            is.close();
            is = null;

            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;

            int sample = 1;
            while (Math.max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) {
                sample *= 2;
            }

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            is = cr.openInputStream(uri);
            if (is == null) return null;
            Bitmap bmp = BitmapFactory.decodeStream(is, null, opts);
            is.close();
            is = null;
            if (bmp == null) return null;

            int longest = Math.max(bmp.getWidth(), bmp.getHeight());
            if (longest > maxSide) {
                float ratio = (float) maxSide / longest;
                Bitmap scaled = Bitmap.createScaledBitmap(
                    bmp,
                    Math.max(1, Math.round(bmp.getWidth() * ratio)),
                    Math.max(1, Math.round(bmp.getHeight() * ratio)),
                    true);
                if (scaled != bmp) bmp.recycle();
                bmp = scaled;
            }

            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 82, bos);
            bmp.recycle();

            return Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable e) {
            return null;
        } finally {
            if (is != null) { try { is.close(); } catch (Throwable ignored) {} }
        }
    }
}
