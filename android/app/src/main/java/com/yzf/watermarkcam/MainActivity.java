package com.yzf.watermarkcam;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 必须在 super.onCreate 之前注册，否则 WebView 里拿不到插件
        registerPlugin(WatermarkNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
