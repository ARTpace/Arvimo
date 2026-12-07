# 统一图片预览

在线图片、本地图集、本地单图共用 `local-files.js` 的 `openGallery` 与 `#file-preview-dialog`。关闭在右上角；缩放、适应窗口、打开原图在底部；只有多图显示翻页与缩略图。平台详情保留小红书话题和相似图文、Pinterest 找相似；推荐不会替换当前图集的缩略图。

单图仍用现有 PSD、TIFF、TGA 解码器和后端派生图通道。解码结果的对象 URL 在切换或关闭时释放，过期解码结果不会覆盖下一个预览。

验证：新增 `node --test --test-name-pattern='在线多图' test/library-gallery-interaction.test.js`，覆盖在线多图、平台推荐区、本地单图。额外相关回归首轮 40 通过、4 失败：Node 缺少 `document`、LinkeDOM 不支持 `:popover-open`、两条发现页分页/收藏缓存断言。未实际操作桌面界面、未联网访问平台或实测 TIFF/TGA。

- 大图预览统一使用舞台左上角的「打开原网页」入口，随当前条目更新；缺少有效网页时隐藏，保留独立的原图与平台动作。预览相关两个测试文件共 12 项通过；桌面 app.js / app.css 已同步并校验，未重启桌面端。
