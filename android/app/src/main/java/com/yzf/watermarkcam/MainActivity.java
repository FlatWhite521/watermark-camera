package com.yzf.watermarkcam;

import android.os.Bundle;
import android.view.KeyEvent;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 必须在 super.onCreate 之前注册，否则 WebView 里拿不到插件
        registerPlugin(WatermarkNativePlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        if (code == KeyEvent.KEYCODE_VOLUME_DOWN || code == KeyEvent.KEYCODE_VOLUME_UP) {
            WatermarkNativePlugin plugin = WatermarkNativePlugin.getInstance();
            if (plugin != null && plugin.shouldInterceptVolumeKey()) {
                if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    plugin.emitVolumeShutter();
                }
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }
}
