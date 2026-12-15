# 浏览器编辑器与体验验收

## 读者从哪一步开始

在[首页](https://latex-writing-early-access.pages.dev/)点 **Start Writing**，或直接打开[选稿页](https://latex-writing-early-access.pages.dev/write/)。免费写作与托管候补是两项独立服务。编辑器账号不代表托管意向、付费、经过验证的邮箱或获邀团队。

1. **Blank paper** 已经填好文档结构。**Template** 默认展示一篇有公式和表格的研究短文，点文稿名称可以换成插图、数据表或数学笔记。**Import** 读取本机的单个 UTF-8 LaTeX 文件或小型 ZIP 项目。
2. 左侧看源码，右侧看相应的 PDF，手机用 **Source / PDF** 切换。内置模板的首次预览使用随模板分发的 PDF，导入的文件由浏览器编译。选择内容时不要求登录。
3. 点 **Open in editor** 后，新用户输入邮箱与密码，老用户可以切换到 **Log in**。注册成功自动进入选好的稿件。关闭浮窗不会丢掉当前选择。已有会话直接进入。导入文件在首次进入编辑器前只在当前页面内存中，刷新会需要重选文件。
4. 在模板里直接改标题，或在正文里写作。输入会触发本机保存，停顿约一秒后自动编译。可手动 **Compile**，也可按 Ctrl / ⌘ + Enter。**Stop** 可以中止编译。编译失败时保留上一次成功的结果，点击 **Jump to line** 定位后修正，或点 **Retry**。下载按钮只导出与当前源码对应的 PDF。
5. **My papers** 可重新打开同一浏览器里该账号的草稿。每次新建写入新项目。两个标签页并发写同一份旧稿时，较晚的修改另存为副本。不要在公用电脑上保存敏感稿件。退出登录不会擦除本机数据。清除本站数据、更换浏览器、切换域名、无痕浏览结束或设备损坏都可能导致草稿无法访问。请下载 .tex 或项目 ZIP 保存可编辑的备份。

## 设计取舍

| 检查原则 | 具体设计与复查方法 |
|---|---|
| 系统可以判断 | 导入只有一个明确入口的项目，自动选中主文件。已登录账号跳过注册。只有多个候选主文件时才提示另选。 |
| 按需显示 | 未选文件先标明示例，选好后只显示实际预览。单页 PDF 隐藏翻页。只有报错才出现定位和重试。 |
| 减少手工操作 | 不询问项目名、编译器或服务器。标题生成草稿名，自动保存和编译。 |
| 同一件事使用同一入口 | 首页、指南、导航和页脚统一使用 Start Writing。托管方案与候补明确标注用途。 |
| 反馈与撤销 | 关闭注册窗回到原稿。撤销、重做、编译中止和重新编译均可直接操作。 |
| 不打断写作 | 保存和编译不弹窗。失败时不夺焦点、不清空源码，用户选择跳转才移动光标。 |
| 避免误删和覆盖 | 只在文件通过校验后替换预览。写入失败时提醒备份并阻止站内无提示离开，不提供一键清空全部稿件。 |
| 界面能解释自身 | 分清只读预览、可编辑稿件、只存本机三种状态。手机分栏改为两个切换键，功能与桌面一致。 |

## 实现与边界

- 代码编辑采用 [CodeMirror 6](https://codemirror.net/) 和 [TeXlyre 的 LaTeX 扩展](https://github.com/TeXlyre/codemirror-lang-latex)。[tstex](https://github.com/lsd-cat/tstex) 在专用 Web Worker 中用 JavaScript 执行 pdfLaTeX。PDF 由 [Mozilla PDF.js](https://github.com/mozilla/pdf.js) 渲染。用户文档与项目文件不发往服务器。浏览器联网获取同源静态资源，账号注册和登录仍需要联网。
- 首次编译会下载约 9.6 MB 的压缩字体、宏包与格式文件。Worker 只读内存里的 TeX 文件树和当前项目，禁止发出网络请求。单次运行限时 30 秒，超时终止 Worker。资源载入另有等待时限。不会执行服务器端 TeX 或外部命令。
- 单个 .tex 上限 1 MiB，ZIP 上限 8 MiB、128 项、解压后 12 MiB。支持标准存储与 DEFLATE，无密码。编辑主文件，辅助文件随项目保留和导出。仅支持小型 pdfLaTeX 项目。未提供 XeLaTeX、完整中文字体库、BibTeX、Biber、完整 TeX Live 按需下载或多文件树编辑。
- 浏览器草稿保存于 IndexedDB，按随机账号 ID 分开。登录后在另一设备上不会同步稿件。账号信息、会话和限流用 Cloudflare Pages Functions 与 D1 保存。[账号说明](../site/ACCOUNT.md)列出安全边界。没有验证邮箱所有权、密码找回、云备份、多人协作或真实收款。建议使用密码管理器。公网没有运行容器编译服务。
- 在 site 目录执行 `npm run accounts` 按 UTC 日期与正式、测试分组统计账号，不返回具体邮箱。用 `npm run signups` 统计托管候补。没有增加新的行为事件，注册人数不能直接表示注册转化率。要计算转化率仍需要同口径的访客分母。门 A 维持原条件。
- 回归时使用 `/?qa=1` 与 `/write/?qa=1`。使用合成邮箱、随机测试密码和合成论文。核查下载 PDF 提取的正文与当前源码，新建、取消、错误、恢复、登录、退出、重开、ZIP 辅助文件、手机切换都需要检查。切勿向测试环境提交真实论文或个人资料。

## 复建和更换依赖

使用 Node.js 22.18 或更新版本，在 site 中执行 `npm ci`、`npm test`、`npm run build`。见[站点说明](../site/README.md)。脚本打包本地依赖，编辑器不加载远程运行时代码。第三方许可随站点分发，在[开源说明](https://latex-writing-early-access.pages.dev/write/credits.txt)可查。上游代码与字体保留各自许可。

`site/writer/vendor/texlive.zip` 是[上游发行对应的最小资源](https://github.com/lsd-cat/tstex/tree/5f4a3178d00229ae2ea1f976e7659a09b9b7aaac/bundles/minimal)的无损重打包。重新打包使用 `python3 writer/pack.py /path/to/bundles/minimal`。重新制作两个内置预览使用 `node writer/sample-pdfs.mjs /path/to/bundles/minimal`。依赖升级需同步校验资源校验和、文件名、体积、缓存配置和新旧模板的 PDF，再复验真实文档。
