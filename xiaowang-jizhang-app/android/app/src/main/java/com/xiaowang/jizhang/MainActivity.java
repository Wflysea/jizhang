package com.xiaowang.jizhang;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 必须在 super.onCreate 之前注册：父类 onCreate 内会立即创建 Bridge 并加载插件表
        registerPlugin(UpdaterPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
