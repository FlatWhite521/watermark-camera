package com.yzf.watermarkcam;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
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
 * 原生桥：相机权限 + 写入系统相册。
 * 地点由用户手填，本插件不涉及任何定位能力。
 */
@CapacitorPlugin(
    name = "WatermarkNative",
    permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA })
    }
)
public class WatermarkNativePlugin extends Plugin {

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
