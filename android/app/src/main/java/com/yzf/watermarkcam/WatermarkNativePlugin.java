package com.yzf.watermarkcam;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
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

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * 原生桥：定位（不用 Google 服务）+ 写入系统相册。
 * 定位只走系统 LocationManager，国行无 GMS 的机型同样可用。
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

    private static final long LAST_KNOWN_MAX_AGE_MS = 5 * 60 * 1000L;
    private static final long LOCATE_TIMEOUT_MS = 15000L;

    /* ---------------- 权限 ---------------- */

    @PluginMethod
    public void ensurePermissions(PluginCall call) {
        if (getPermissionState("camera") == com.getcapacitor.PermissionState.GRANTED
            && getPermissionState("location") == com.getcapacitor.PermissionState.GRANTED) {
            call.resolve(permissionReport());
            return;
        }
        requestPermissionForAliases(
            new String[] { "camera", "location" }, call, "permissionsCallback");
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        call.resolve(permissionReport());
    }

    private JSObject permissionReport() {
        JSObject ret = new JSObject();
        ret.put("camera", getPermissionState("camera").toString());
        ret.put("location", getPermissionState("location").toString());
        return ret;
    }

    /* ---------------- 定位 ---------------- */

    @PluginMethod
    public void getLocation(final PluginCall call) {
        if (getPermissionState("location") != com.getcapacitor.PermissionState.GRANTED) {
            JSObject fail = new JSObject();
            fail.put("message", "未授予定位权限");
            call.resolve(fail);
            return;
        }

        final LocationManager lm =
            (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);

        if (lm == null) {
            JSObject fail = new JSObject();
            fail.put("message", "系统定位服务不可用");
            call.resolve(fail);
            return;
        }

        boolean gpsOn = false;
        boolean netOn = false;
        try {
            gpsOn = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
            netOn = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Exception ignored) {}

        if (!gpsOn && !netOn) {
            JSObject fail = new JSObject();
            fail.put("message", "请打开手机的定位开关");
            call.resolve(fail);
            return;
        }

        // 1. 先看缓存的最近位置，5 分钟内直接复用，省电又快
        Location cached = bestLastKnown(lm, gpsOn, netOn);
        if (cached != null && System.currentTimeMillis() - cached.getTime() < LAST_KNOWN_MAX_AGE_MS) {
            call.resolve(describe(cached));
            return;
        }

        // 2. 否则发起一次实时定位，超时则退回缓存
        final Handler handler = new Handler(Looper.getMainLooper());
        final boolean[] done = { false };

        final LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                handler.removeCallbacksAndMessages(null);
                try {
                    lm.removeUpdates(this);
                } catch (Exception ignored) {}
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
            JSObject fail = new JSObject();
            fail.put("message", "定位权限被拒绝");
            call.resolve(fail);
            return;
        }

        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (done[0]) return;
                done[0] = true;
                try {
                    lm.removeUpdates(listener);
                } catch (Exception ignored) {}
                Location fallback = bestLastKnown(lm, true, true);
                if (fallback != null) {
                    call.resolve(describe(fallback));
                } else {
                    JSObject fail = new JSObject();
                    fail.put("message", "定位超时，请到空旷处重试");
                    call.resolve(fail);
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
        ret.put("provider", l.getProvider() == null ? "" : l.getProvider());
        return ret;
    }

    /* ---------------- 逆地理编码 ---------------- */
    /*
     * 走原生 HTTP 而不是 WebView 里的 fetch：避开跨域限制，
     * 也不受 WebView 版本差异影响。key 由 JS 侧传入。
     */

    @PluginMethod
    public void reverseGeocode(final PluginCall call) {
        final String key = call.getString("key", "");
        final Double lng = call.getDouble("longitude");
        final Double lat = call.getDouble("latitude");
        final Integer radius = call.getInt("radius", 200);

        if (key == null || key.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("address", "");
            call.resolve(ret);
            return;
        }
        if (lng == null || lat == null) {
            call.reject("缺少坐标");
            return;
        }

        getBridge().execute(new Runnable() {
            @Override
            public void run() {
                String address = "";
                String error = null;
                java.net.HttpURLConnection conn = null;
                try {
                    String url = "https://restapi.amap.com/v3/geocode/regeo?key="
                        + java.net.URLEncoder.encode(key, "UTF-8")
                        + "&location=" + lng + "," + lat
                        + "&extensions=base&radius=" + (radius == null ? 200 : radius)
                        + "&roadlevel=0";

                    conn = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                    conn.setConnectTimeout(8000);
                    conn.setReadTimeout(8000);
                    conn.setRequestMethod("GET");

                    int code = conn.getResponseCode();
                    if (code != 200) {
                        error = "地图服务返回 " + code;
                    } else {
                        java.io.InputStream is = conn.getInputStream();
                        java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                        byte[] buf = new byte[4096];
                        int n;
                        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
                        is.close();

                        org.json.JSONObject json =
                            new org.json.JSONObject(bos.toString("UTF-8"));

                        if (json.optInt("status", 0) != 1) {
                            error = json.optString("info", "地图服务拒绝请求");
                        } else {
                            org.json.JSONObject re = json.optJSONObject("regeocode");
                            if (re != null) {
                                Object addr = re.opt("formatted_address");
                                if (addr instanceof String) {
                                    address = (String) addr;
                                } else if (addr instanceof org.json.JSONObject) {
                                    org.json.JSONObject o = (org.json.JSONObject) addr;
                                    StringBuilder sb = new StringBuilder();
                                    String[] keys =
                                        { "province", "city", "district", "street" };
                                    for (String k : keys) {
                                        String v = o.optString(k, "");
                                        if (!v.isEmpty()) sb.append(v);
                                    }
                                    address = sb.toString();
                                }
                            }
                        }
                    }
                } catch (Exception e) {
                    error = e.getMessage() == null ? "地址查询失败" : e.getMessage();
                } finally {
                    if (conn != null) conn.disconnect();
                }

                JSObject ret = new JSObject();
                ret.put("address", address);
                if (error != null) ret.put("error", error);
                call.resolve(ret);
            }
        });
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
            JSObject ret = new JSObject();
            ret.put("uri", uri == null ? "" : uri.toString());
            ret.put("message", "已保存到相册");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "保存失败" : e.getMessage());
        }
    }

    private static final String ALBUM = "水印相机";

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
                if (os != null) {
                    try { os.close(); } catch (Exception ignored) {}
                }
            }

            ContentValues done = new ContentValues();
            done.put(MediaStore.Images.Media.IS_PENDING, 0);
            cr.update(uri, done, null, null);
            return uri;
        }

        File dir = new File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES),
            ALBUM
        );
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建相册目录");

        File out = new File(dir, name);
        FileOutputStream fos = null;
        try {
            fos = new FileOutputStream(out);
            fos.write(data);
            fos.flush();
        } finally {
            if (fos != null) {
                try { fos.close(); } catch (Exception ignored) {}
            }
        }

        MediaScannerConnection.scanFile(
            getContext(), new String[] { out.getAbsolutePath() },
            new String[] { "image/jpeg" }, null
        );

        return Uri.fromFile(out);
    }
}
