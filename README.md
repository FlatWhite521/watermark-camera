# 水印相机

个人自用的拍照留档工具。拍完直接叠加时间、地点、自定义文字，存进系统相册。

## 形态

安卓 App（Capacitor 8 + WebView）。界面和合成逻辑是网页技术，外壳是原生安卓，
所以离线可用、启动快、能直接写系统相册。

## 功能

| 功能 | 说明 |
|---|---|
| 取景水印实时预览 | 取景框里看到什么，拍出来就是什么 |
| 时间水印 | `2026-11-27 星期五 22:15`，预览里每秒跳动 |
| 地点水印 | 中文地址（需配置高德 key）+ 经纬度，坐标为 GCJ-02 |
| 自定义文字 | 手动输入，最多 30 字，随拍随改 |
| 前后镜头切换 | 底部左侧按钮 |
| 手动重新定位 | 底部右侧按钮 |
| 保存到相册 | 写入 `Pictures/水印相机/`，相册直接可见 |

## 目录

```
www/                      界面与逻辑（唯一需要改的地方）
  index.html              取景界面
  style.css               移动端样式
  app.js                  相机、定位、水印绘制、保存
  config.js               高德 key 等配置
android/                  原生工程（Capacitor 生成，一般不用手改）
  app/src/main/java/com/yzf/watermarkcam/
    MainActivity.java           注册插件
    WatermarkNativePlugin.java  原生定位 + 写相册
```

## 配置高德 key（可选，但想要中文地址就必须配）

1. 打开 <https://console.amap.com/dev/key/app>，注册并实名（个人开发者免费，够用）
2. 创建应用 → 添加 Key → 服务平台选 **Web 服务**（不是 Web 端 JS API）
3. 把拿到的 key 填进 `www/config.js` 的 `AMAP_KEY`
4. 重新打包（见下）

不填也能用，水印上就只显示经纬度。

## 重新打包

```bash
npm install
npx cap sync android
cd android && ./gradlew.bat assembleDebug
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`

## 本机构建环境（这台机器上的实际位置）

系统里的 JDK 25 不能用来构建安卓（Gradle 8.14 不支持），因此本工程单独指定 JDK 21：

| 组件 | 位置 |
|---|---|
| JDK 21 | `C:\Users\yzf\android-build\jdk21\jdk-21.0.2` |
| Android SDK | `C:\Users\yzf\android-sdk` |
| SDK 组件 | platform-tools 37.0.3 / platforms;android-36 / build-tools;36.0.0 |

网络约束（本机直连 Google 不通，已配好替代源）：

- Gradle 发行包 → 腾讯云镜像（`android/gradle/wrapper/gradle-wrapper.properties`）
- Maven 依赖 → 阿里云镜像（`android/build.gradle` 里排在 `google()` 前面）
- npm 依赖 → 装包时加 `--registry=https://registry.npmmirror.com`

`android/gradle.properties` 里的 `org.gradle.java.home` 和 `android/local.properties`
里的 `sdk.dir` 都是本机绝对路径，换机器要改。这两个文件不入库。

## 已知限制

- **竖屏锁定**：水印版式和裁切按竖屏设计，横屏会乱，已锁竖屏
- **相册无历史页**：拍完即存系统相册，App 内不留记录（按需求，v1 不做）
- **坐标是 GCJ-02**：已从 GPS 的 WGS-84 纠偏，与高德/腾讯地图一致；拿去 Google 地图会对不上
- **地址依赖网络**：断网时退回经纬度，拍照本身不受影响
- **分辨率**：取景走 WebView 的 getUserMedia，多数机型给到 1920×1080。
  要更高画质需换成原生 CameraX，属于另一条路线
