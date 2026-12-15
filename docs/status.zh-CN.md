# 交付状态与复验记录

2026 年 12 月 15 日，上海时间。PaperHarbor 处于阶段 0。[浏览器写作页](https://latex-writing-early-access.pages.dev/write/)支持个人写作和本机编译。团队托管、协作仍在候补阶段。没有租用生产服务器。

[首页](https://latex-writing-early-access.pages.dev/) · [2026 指南](https://latex-writing-early-access.pages.dev/overleaf-alternatives/) · [审查详情](review.zh-CN.md) · [决策门](validation-plan.zh-CN.md)

## 已公开的功能

- Cloudflare Pages 免费子域名。两页主文档均可访问。首页标题、H1 和描述覆盖主词。FAQPage 从可见的 7 项问答生成。主页和指南在 21 个宽度上分别检查，320 至 1920 像素均无横向溢出或页面内失效锚点。
- 首页三组示例展示实际 PDF 的首页，标注只读，并可进入选稿页。个人编辑器使用独立账号和浏览器内的编译器。详见[工作流和边界](browser-writer.zh-CN.md)。
- 现用 Cloudflare Pages Functions 与独立 D1 名单库。Formspree 浏览器仍处于登录页，未读取表单、未向 Formspree 提交资料。网站每次只向一个接收端提交。当前没有自动发送欢迎邮件的功能。
- 使用虚构邮箱在预览与正式环境验收。重复提交、大小写归一和私有部署咨询分流通过。报表只有 1 个测试候补和 1 个测试咨询。实测时生产有效候补 0 人。真实意向继续按数据库记录核查，当前未达到门 A。
- Cloudflare Web Analytics 已启用，公网测试观察到浏览器上报请求。自定义事件另由 D1 计数。定价点击、成功提交和文章阅读已通过测试流量写入远端测试组。三个测试支付入口分别在本地点击验证，得到 3 次测试点击。正式站尚无 Stripe 链接，没有真实付款或线上支付点击回执。未开启 Umami。
- Google Search Console 已完成 URL 前缀的 HTML 标记验证，收到 [sitemap.xml](https://latex-writing-early-access.pages.dev/sitemap.xml) 的成功提交回执。复查时 Google 仍报告无法抓取，发现网页数为 0。公开 XML 返回 200、包含首页与文章两个地址，robots.txt 引用正确。手动请求首页编入索引时遇到当日配额限制。收录尚未确认。[Google 站点地图报告说明](https://support.google.com/webmasters/answer/7451001?hl=zh-Hans)

## 之前落地页版本的移动端性能

Lighthouse 12.8.2 在公网地址使用模拟移动设备，原始分项摘要见 [lighthouse-mobile.json](lighthouse-mobile.json)。正式站版本 `07c6a35` 的 site 文件树与本表前三次使用的 `6505fc2` 完全相同。正式部署恢复后复核了首页、指南、JS、插画、robots.txt 和站点地图。结果代表实验室单次访问，不能代替真实访客的长期分位数。

| 页面与加载方式 | 性能 | SEO | 无障碍 | LCP |
| --- | --- | --- | --- | --- |
| 当前首页，插画独立预加载 | 97 / 98 / 73 | 100 / 100 / 100 | 100 / 100 / 100 | 1.93 / 1.80 / 4.75 秒 |
| 试验首页，插画内联，已撤回 | 57 / 77 / 74 | 100 / 100 / 100 | 100 / 100 / 100 | 7.97 / 4.04 / 2.80 秒 |
| 试验指南，插画内联，已撤回 | 21 | 100 | 100 | 6.44 秒 |

旧版首页三次中位数为性能 97、SEO 100、LCP 1.93 秒，有一次未达标。内联试验时测试主机负载很高，无法把分数差异全部归于图片加载方式。两种实现的首屏截图在相同视口下相同。保留独立预加载，在外部正常负载和真实移动设备上仍需复查稳定性。Google PageSpeed Insights 外部接口返回 429，未取得第三方复测结果。

## 另行验证的 Ayakaleaf 服务端实验

详见[整栈验证](../deploy/README.md)和[恢复流程](../deploy/RUNBOOK.md)。专用 Linux 虚拟机中完成应用模块创建测试账号和项目、编译、同级容器资源检查、超时回收、队列、Kuma、Restic 与本地 TLS MinIO 演练。临时机已关停删除。首次整栈停机触发退出码 2，冷备脚本自动恢复了服务。修复后两份快照通过检查，恢复一份并重新编译了原项目。

未验收真实浏览器多人邀请、Git、修订、SSO、跨团队隔离、异机灾备或外部告警。后续内测先看真实候补和支付证据，再评估机器与上线安全。当前不对公网提供编译服务。
