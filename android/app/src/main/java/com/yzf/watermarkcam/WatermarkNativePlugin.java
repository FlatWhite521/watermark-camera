package com.yzf.watermarkcam;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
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

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import androidx.core.content.FileProvider;

import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * 原生桥：相机权限、按需定位、写系统相册、内置相册读取。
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
    private static final String KEY_LIST = "uris";
    private static final String ALBUM = "水印相机";
    private static final int MAX_LIST = 200;
    private static final long LOCATE_TIMEOUT_MS = 15000L;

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
        } catch (Exception ignored) {}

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
                try { lm.removeUpdates(this); } catch (Exception ignored) {}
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
                try { lm.removeUpdates(listener); } catch (Exception ignored) {}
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

    /* ---------------- 分享到微信等 ---------------- */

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
        } catch (Exception e) {
            call.reject("图片数据解码失败");
            return;
        }

        try {
            File dir = new File(getContext().getCacheDir(), "share");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建临时目录");

            /* 只留当前这一张，避免缓存越积越多 */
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
                if (fos != null) { try { fos.close(); } catch (Exception ignored) {} }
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
            /* 微信等应用通过 ClipData 取图，必须一并设置，否则会报"无法获取图片" */
            send.setClipData(android.content.ClipData.newRawUri("", uri));

            Intent chooser = Intent.createChooser(send, "分享照片");
            getActivity().startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("message", "已打开分享");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "分享失败" : e.getMessage());
        }
    }

    /* ---------------- 存相册 ---------------- */

    @PluginMethod
    public void saveImage(PluginCall call) {
        String b64 = call.getString("base64");
        String name = call.getString("fileName", "WM.jpg");

        if (b64 == null || b64.isEmpty()) {
            call.reject("缺少图片数据");
            return;
        }

        byte[] data;
        try {
            data = Base64.decode(b64, Base64.DEFAULT);
        } catch (Exception e) {
            call.reject("图片数据解码失败");
            return;
        }

        try {
            Uri uri = writeToGallery(data, name);
            if (uri != null) rememberUri(uri.toString());

            JSObject ret = new JSObject();
            ret.put("uri", uri == null ? "" : uri.toString());
            ret.put("message", "已保存到相册");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "保存失败" : e.getMessage());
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
            } catch (Exception e) {
                cr.delete(uri, null, null);
                throw e;
            } finally {
                if (os != null) { try { os.close(); } catch (Exception ignored) {} }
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
            if (fos != null) { try { fos.close(); } catch (Exception ignored) {} }
        }

        MediaScannerConnection.scanFile(
            getContext(), new String[] { out.getAbsolutePath() },
            new String[] { "image/jpeg" }, null);

        return Uri.fromFile(out);
    }

    /* ---------------- 照片索引 ---------------- */

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private void rememberUri(String uri) {
        try {
            JSONArray arr = new JSONArray(prefs().getString(KEY_LIST, "[]"));
            JSONArray next = new JSONArray();
            next.put(uri);
            for (int i = 0; i < arr.length() && i < MAX_LIST - 1; i++) {
                String s = arr.optString(i, "");
                if (!s.isEmpty() && !s.equals(uri)) next.put(s);
            }
            prefs().edit().putString(KEY_LIST, next.toString()).apply();
        } catch (Exception ignored) {}
    }

    /* ---------------- 内置相册 ---------------- */

    @PluginMethod
    public void listPhotos(final PluginCall call) {
        getBridge().execute(new Runnable() {
            @Override
            public void run() {
                JSArray photos = new JSArray();
                try {
                    JSONArray arr = new JSONArray(prefs().getString(KEY_LIST, "[]"));
                    int count = 0;
                    for (int i = 0; i < arr.length() && count < 30; i++) {
                        String s = arr.optString(i, "");
                        if (s.isEmpty()) continue;
                        Uri uri = Uri.parse(s);
                        String thumb = thumbBase64(uri, 300);
                        if (thumb == null) continue;
                        JSObject item = new JSObject();
                        item.put("uri", s);
                        item.put("thumb", thumb);
                        photos.put(item);
                        count++;
                    }
                } catch (Exception ignored) {}

                JSObject ret = new JSObject();
                ret.put("photos", photos);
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
        } catch (Exception e) {
            return null;
        } finally {
            if (is != null) { try { is.close(); } catch (Exception ignored) {} }
        }
    }
}
