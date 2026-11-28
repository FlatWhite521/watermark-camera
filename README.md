# 水印相机

个人自用的拍照留档工具。拍完直接叠加时间、地点、备注，存进系统相册。

## 形态

安卓 App（Capacitor 8 + WebView）。界面和合成逻辑是网页技术，外壳是原生安卓，
所以离线可用、启动快、能直接写系统相册。

## 功能

| 功能 | 说明 |
|---|---|
| 取景水印实时预览 | 取景框里看到什么，拍出来就是什么 |
| 四种版式 | **打卡**（默认，标签+大时间）/ 竖线 / 通栏 / 卡片，一键循环切换 |
| 四个位置 | 左下、右下、左上、右上，一键切换 |
| 横竖屏 | 跟随系统旋转；横屏时控制栏移到右侧，水印按短边等比缩放 |
| 品牌角标 | 右下角「竖线+横条」图标 + 水印相机，可开关；主水印在右下时自动让到右上 |
| 字色两档 | 白、黄；卡片版式下改为控制卡片底色（白/淡黄） |
| 时间水印 | 打卡版式为 `12:07` + `2026.11.28 星期六`；其他版式为单行完整时间 |
| 地点水印 | **手工填写**，长地址在打卡版式里自动折行 |
| 备注水印 | **黄底黑字**，一眼可辨 |
| 备注 +1 | 备注末尾数字一键加一（201 → 202），保留位数 |
| 备注记录 | 拍过的备注自动留存，点「记录」可翻出来复用 |
| 经纬度（可选） | 默认关闭；打开时才申请定位权限，显示 GCJ-02 坐标 |
| 样式记忆 | 版式/位置/字色/地点/备注全部记在本机 |
| 内置相册 | 点「相册」直接看拍过的照片，不用跳系统相册 |
| **改时间地点重制** | 相册里点开一张 → 编辑 → 改时间/地点/备注 → **存为新照片**，旧的不动 |
| 分享 | 结果页「分享」拉起系统面板，直接发微信 |
| 保存到相册 | 写入 `Pictures/水印相机/`，系统相册同样可见 |
| 保存后自动返回 | 存完直接回取景界面，方便接着拍 |
| 返回键分层 | 依次关闭 编辑页 → 大图 → 相册 → 历史 → 结果页；在取景界面按两次才退出 |

**权限**：相机（启动时申请）、定位（只在打开「坐标」开关时申请）。不联网也能拍照。

**关于"重制"**：拍照时会另存一份**无水印原图**到 App 私有目录（`files/raw/`，最多保留 300 份，
超出自动删最旧）。重制就是用这份原图重新合成，所以不会出现两层水印。
卸载 App 会连原图一起清掉，已保存到相册的成片不受影响。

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

- **横竖屏都支持**：水印字号以画面**短边**为基准，所以横拍竖拍观感一致；
  横屏时控制栏自动收到右侧，不占画面
- **地点全靠手填**：写错就是错的，没有校验。App 不会替你判断你在哪
- **相册无历史页**：拍完即存系统相册，App 内不留记录
- **分辨率**：取景走 WebView 的 getUserMedia，多数机型给到 1920×1080。
  要更高画质需换成原生 CameraX，属于另一条路线
