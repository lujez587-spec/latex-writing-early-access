# PaperHarbor · 你写论文，我管服务器

[开始写作](https://paperharbor.org/write/) · [访问首页](https://paperharbor.org/) · [阅读 2026 自托管对比](https://paperharbor.org/overleaf-alternatives/) · [审查与验收](docs/status.zh-CN.md)

**处于阶段 0，个人写作已开放，团队托管接受候补。** 使用 [浏览器编辑器](docs/browser-writer.zh-CN.md) 免费写 LaTeX。先预览空白稿、模板或自己的文件，点 Open in editor 后注册或登录，马上在原稿上继续写作。编译与草稿都在当前浏览器。横屏平板支持分屏，竖屏可切换源码和 PDF。支持验证邮箱和找回密码。换设备或清理浏览器前，在 **My papers → Backups** 下载所有文稿。当前没有云同步或多人协作。PaperHarbor 与 Overleaf 和 Ayakaleaf 没有隶属关系。

每月 7 美元的 **Solo** 是当前唯一的订阅方案，提供[加密云备份](docs/solo.zh-CN.md)，保留最近五份，支持换设备选择恢复。Waffo Pancake 商店和商品已创建，正式站隔离沙盒已验收。站主在 Pancake 确认条款并提交审核。网站确认商户获批、正式密钥有效、商品和回调匹配后，自动开放结账。

## 为什么做

第三位作者加入论文后，Overleaf Free 每项目仅能邀请一位协作者的限制就可能成为障碍。实验室还需要控制未发表稿件的存放位置，有些团队愿意使用开源软件，却没有人能长期维护编译和备份服务。

我们计划让团队免费自托管完整开源代码，托管和运维服务可选。个人与小团队可选择共享托管，实验室可购买专属实例，或委托我们在学校自己的服务器上部署与维护。价格是待验证的估算，未开通收款。参阅[市场核验](docs/market-evidence.zh-CN.md)。

## 半小时了解项目

| 时间 | 看什么 | 能回答什么 |
| --- | --- | --- |
| 前 5 分钟 | 在浏览器里改一个标题，下载并打开自己的 PDF | 目标用户是谁，目前能做什么 |
| 5–10 分钟 | [验证计划](docs/validation-plan.zh-CN.md) | 什么时候继续投入，什么算激活或付款 |
| 10–15 分钟 | [网站与数据说明](site/README.md) | 名单、私有部署咨询、点击次数在哪里看 |
| 15–20 分钟 | [审查与验收](docs/status.zh-CN.md) | 哪些结果有实测支持，还有哪些风险 |
| 20–30 分钟 | [部署实验](deploy/README.md)和[值班手册](deploy/RUNBOOK.md) | 为何只在独立虚拟机运行，如何备份和恢复 |

## 现在做什么

先看[首批用户推广、写作漏斗和付费验证](docs/first-users.zh-CN.md)。当前主打无须上传稿件，先在本机预览 PDF，注册后原地编辑。团队托管仍在收集意向。

1. 在 site 目录用 `npm run accounts` 查看编辑器账号数，用 `npm run signups` 看托管候补。编辑器账号不自动加入候补。登录 Cloudflare，在 D1 的 `paperharbor-waitlist` 中打开 `requests`，按 `live` 和 `waitlist` 筛选。访客邮箱只用于已说明的联系目的。用 `paperharbor-events` 查事件，Web Analytics 查流量。不要把名单或密钥放进 Git。
2. 门 A 要求 30–50 位有效候补或一笔已核实的真实外部付款。测试提交、重复注册、咨询和点击单列。未达标就复盘搜索词、渠道和目标人群。达标后再评估服务器、邀请内测。私有部署可独立访谈 3–5 家机构，先核实需求。
3. 共享托管内测激活率达到 20% 且用户主动询问付费后，再评估共享托管收费。当前未租 VPS，未建设移动应用或 Kubernetes 集群。

## 本地看网站

使用 Node.js 22.18+ 和 Python 3。在仓库根目录执行以下三条命令。静态预览不含云端写入与账号接口。若要完整试写，请看[本地开发说明](site/README.md)。

```sh
cd site
npm ci && npm test && npm run build
python3 -m http.server 8315 --bind 127.0.0.1 --directory dist
```

[打开本机预览](http://127.0.0.1:8315/)。正式站采用 Cloudflare Pages Direct Upload。候补与统计由 Pages Functions 和两个独立 D1 库提供。表单也支持切换 Formspree。Solo 从编辑器发起 [Waffo Pancake 托管结账](site/README.md#solo-订阅配置)，由服务端核对支付状态并发放权益。

## 开源协议和上游

本仓库使用 [GNU AGPL v3](LICENSE)，字体及第三方组件按各自许可证使用。首选 [Ayakaleaf Pro](https://github.com/ayaka-notes/ayakaleaf-pro)，备选 [Overleaf Community Edition](https://github.com/overleaf/overleaf) 和 [Toolkit](https://github.com/overleaf/toolkit)。修改联网提供的 AGPL 程序时，须按第 13 条向远程交互用户显著提供免费获得对应源码的机会。发布前检查具体版本与其他适用条款。论文内容的权利与软件许可证分别处理。

仓库公开。提交讨论和问题时，请只使用合成示例，移除所有邮箱、令牌、邀请链接及未发表内容。
