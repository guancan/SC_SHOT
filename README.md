# YouTube Shorts 截图 Demo

这个示例通过 [Playwright](https://playwright.dev/) 后台拉起 Chromium，打开 `https://www.youtube.com/shorts/adhMrohMlao`，并在指定秒数截取整页截图。

## 准备步骤
1. 安装依赖：`npm install`
2. 第一次运行前下载 Playwright 浏览器（只需一次）：`npx playwright install chromium`

## 运行
```bash
npm run shot
```
脚本默认会在 `screenshots/` 文件夹输出 `short_<秒数>s.png`。

可以通过环境变量定制：
```bash
SNAPSHOT_SECONDS="3,5,7,11" \
YT_URL="https://www.youtube.com/shorts/adhMrohMlao" \
SNAPSHOT_OUTPUT_DIR="screenshots" \
npm run shot
```
- `SNAPSHOT_SECONDS`：用逗号分隔的秒数（可包含小数）。
- `YT_URL`：需要截图的视频/短视频 URL。
- `SNAPSHOT_OUTPUT_DIR`：截图输出目录（会自动创建）。
- 对 YouTube 链接会自动归一化为 `https://www.youtube.com/watch?v=<ID>`（如 shorts/分享链接会被转换）。

## 图形界面（本地网页）
提供了一个简单的前端页，直接在浏览器里填参数并调用脚本：
```bash
npm run web
# 打开 http://localhost:3000
```
默认使用当前脚本中的视口和裁切参数，未填写输出目录时会自动按视频 ID 创建子目录，生成的文件名包含视口和裁切信息。
若端口被占用，可 `PORT=3001 npm run web`。

## 实现要点
- `scripts/capture-shorts.js` 会等待 `<video>` 节点出现并强制播放，确保秒数计时准确。
- 通过 `page.waitForFunction` 等待视频播放到目标秒数后再截屏，保证截图对应的播放进度。
