# 水印相机

个人自用的拍照留档工具。拍完直接叠加时间、地点、备注，存进系统相册。

## 形态

安卓 App（Capacitor 8 + WebView）。界面和合成逻辑是网页技术，外壳是原生安卓，
所以离线可用、启动快、能直接写系统相册。

## 功能

| 功能 | 说明 |
|---|---|
| 取景水印实时预览 | 取景框里看到什么，拍出来就是什么 |
| 时间水印 | `2026-11-28 星期六 11:21`，预览里每秒跳动 |
| 地点水印 | **手工填写**，不读 GPS、不联网、不需要地图 key |
| 备注水印 | 可选的第二行文字，比地点小一号 |
| 输入记忆 | 地点和备注存在本机，下次打开还是上次那份 |
| 前后镜头切换 | 底部左侧按钮 |
| 快速改地点 | 底部右侧「地点」按钮，点一下光标进地点框 |
| 保存到相册 | 写入 `Pictures/水印相机/`，相册直接可见 |

**权限**：只申请相机。没有定位权限，没有网络权限之外的任何敏感权限。

## 目录

```
www/                      界面与逻辑（唯一需要改的地方）
  index.html              取景界面
  style.css               移动端样式
  app.js                  相机、水印绘制、保存
  config.js               成片质量、时间格式
android/                  原生工程（Capacitor 生成，一般不用手改）
  app/src/main/java/com/yzf/watermarkcam/
    MainActivity.java           注册插件
    WatermarkNativePlugin.java  相机权限 + 写相册
```

## 重新打包

```bash
npm install --registry=https://registry.npmmirror.com
npx cap sync android
cd android && ./gradlew.bat assembleDebug
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`

## 本机构建环境（这台机器上的实际位置）

系统里的 JDK 25 不能用来构建安卓（Gradle 8.14 不支持），因此本工程单独指定 JDK 21：

| 组件 | 位置 |
|---|---|
| JDK 21 | `C:\Users\yzf\android-build\jdk21\jdk-21.0.2` |
| Gradle 8.14.3 | `C:\Users\yzf\android-build\gradle-8.14.3` |
| Android SDK | `C:\Users\yzf\android-sdk` |
| SDK 组件 | platform-tools 37.0.3 / platforms;android-36 / build-tools;36.0.0 |

网络约束（本机直连 Google 不通，已配好替代源）：

- Gradle 发行包 → 腾讯云镜像（`android/gradle/wrapper/gradle-wrapper.properties`）
- Maven 依赖 → 阿里云镜像（`android/build.gradle` 里排在 `google()` 前面）
- npm 依赖 → 装包时加 `--registry=https://registry.npmmirror.com`

注意：本机系统代理会截断大文件，用 wrapper 下 Gradle 会报 `zip END header not found`。
可靠做法是 `curl -C - --retry 8 --retry-all-errors` 自己下 zip 解压，然后用
`C:\Users\yzf\android-build\gradle-8.14.3\bin\gradle.bat` 直接构建，绕开 wrapper。

`android/gradle.properties` 里的 `org.gradle.java.home` 和 `android/local.properties`
里的 `sdk.dir` 都是本机绝对路径，换机器要改。这两个文件不入库。

## 已知限制

- **竖屏锁定**：水印版式和裁切按竖屏设计，已锁竖屏
- **地点全靠手填**：写错就是错的，没有校验。App 不会替你判断你在哪
- **相册无历史页**：拍完即存系统相册，App 内不留记录
- **分辨率**：取景走 WebView 的 getUserMedia，多数机型给到 1920×1080。
  要更高画质需换成原生 CameraX，属于另一条路线
