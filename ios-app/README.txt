=========================================================
温州案件实时检索 · 打包真 IPA 的完整步骤
=========================================================

【前提（必须）】
  1. 一台 Mac 电脑（macOS）
  2. Xcode（App Store 免费安装）
  3. Apple Developer 账号（年费 99 美元）—— 真机安装和分发 IPA 必须
  4. 一台 iPhone，用数据线连到 Mac

【为什么 Windows 上做不了】
  iOS 应用必须用 macOS 上的 Xcode 编译和签名，这是 Apple 的硬性要求，
  Windows / Linux 无法生成可安装的 IPA。本目录已经把 Web 应用和配置
  准备好，你只需在 Mac 上执行下面的命令。

【步骤】
  1. 把整个 case-collector 文件夹拷到 Mac 上。

  2. 在 Mac 的「终端」里进入 ios-app 目录：
       cd 路径/case-collector/ios-app

  3. 安装依赖：
       npm install

  4. 生成 iOS 工程：
       npx cap add ios

  5. 同步网页资源：
       npx cap sync ios

  6. 用 Xcode 打开工程：
       npx cap open ios

  7. 在 Xcode 中：
     - 选中项目 -> Signing & Capabilities -> Team 选择你的 Apple 开发者账号
     - Bundle Identifier 保持 com.wenzhou.casecollector（若被占用可改）
     - 选择你的 iPhone 作为运行目标，点 ▶ 运行，即可安装到手机

  8. 导出 IPA：
     Product -> Archive -> Distribute App -> Development/Ad Hoc
     按向导导出 .ipa 文件（Ad Hoc 最多绑定 100 台设备）。
     若要上架 App Store，走 App Store Connect 流程并审核。

【关于"实时收到自动收集的信息"—— 重要】
  App 与服务器之间的实时通道已经做好（SSE）：
    - App 打开时，采集器发现的新案件会立刻推送到 App 界面并弹通知。
    - 这是"前台实时"，无需 Apple 推送证书。

  如果 App 完全关闭后仍要收到系统级推送（APNs），还需要：
    1. 在 Apple Developer 后台创建 App ID，开启 Push Notifications 能力；
    2. 生成 APNs 推送证书或密钥（.p8）；
    3. 在 Xcode 的 Signing & Capabilities 中开启 Push Notifications；
    4. 准备一台有公网 IP/域名的服务器承载采集器和推送服务，
       并接入 APNs 发送端（当前工程已包含 @capacitor/push-notifications，
       但 APNs 证书和发送端需要你自己的开发者账号配置）。

【服务器地址】
  capacitor.config.json 中 server.url 默认是 http://localhost:7799。
  - 在 Mac 模拟器上调试：localhost 可用。
  - 在 iPhone 真机上：请把 server.url 改成 Mac 的局域网地址，
    例如 http://192.168.1.50:7799，并确保 iPhone 与 Mac 在同一 Wi-Fi。
  - 远程使用：需要公网地址 + HTTPS（iOS 对明文 HTTP 有限制，
    capacitor.config.json 里已设置 cleartext: true 允许局域网明文）。

【免ipa方案】
  如果只是想在 iPhone 上用，其实不必打包 IPA：
  用 iPhone Safari 打开 http://<电脑局域网IP>:7799 -> 分享 -> 添加到主屏幕，
  即可全屏使用并接收前台实时通知。
