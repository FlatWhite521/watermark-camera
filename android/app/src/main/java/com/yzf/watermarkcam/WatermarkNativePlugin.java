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

import androidx.core.content.FileProvider;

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
    private static final int MAX_LIST = 300;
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
        } catch (Throwable t) {
            call.reject("图片数据解码失败：" + t.getMessage());
            return;
        }

        String rawRef = call.getString("rawRef", "");
        String place = call.getString("place", "");
        String note = call.getString("note", "");
        String time = call.getString("time", "");

        try {
            Uri uri = writeToGallery(data, name);
            String uriStr = uri == null ? "" : uri.toString();

            if (!uriStr.isEmpty()) {
                rememberPhoto(uriStr, rawRef == null ? "" : rawRef, place, note, time);
            }

            JSObject ret = new JSObject();
            ret.put("uri", uriStr);
            ret.put("message", "已保存到相册");
            call.resolve(ret);
        } catch (Throwable t) {
            call.reject(t.getMessage() == null ? "保存失败" : t.getMessage());
        }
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

        /* 只留最近 300 份，防止占满存储 */
        File[] all = dir.listFiles();
        if (all != null && all.length > MAX_LIST) {
            java.util.Arrays.sort(all, new java.util.Comparator<File>() {
                @Override
                public int compare(File a, File b) {
                    return Long.compare(a.lastModified(), b.lastModified());
                }
            });
            for (int i = 0; i < all.length - MAX_LIST; i++) all[i].delete();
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
        getBridge().execute(new Runnable() {
            @Override
            public void run() {
                JSArray photos = new JSArray();
                try {
                    JSONArray arr = readIndex();
                    int count = 0;

                    for (int i = 0; i < arr.length() && count < 30; i++) {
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
                        count++;
                    }
                } catch (Throwable ignored) {}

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
        } catch (Throwable e) {
            return null;
        } finally {
            if (is != null) { try { is.close(); } catch (Throwable ignored) {} }
        }
    }
}
