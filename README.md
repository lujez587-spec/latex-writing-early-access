# PaperHarbor · 你写论文，我管服务器

[访问首页](https://latex-writing-early-access.pages.dev/) · [阅读 2026 自托管对比](https://latex-writing-early-access.pages.dev/overleaf-alternatives/) · [审查与验收](docs/status.zh-CN.md)

**当前处于阶段 0，欢迎报名。** PaperHarbor 是暂用名。网站提供三个可下载的示例、真实的本地编译 PDF 和候补入口。在线编辑器仅在一次性虚拟机中验证过，尚未对公众开放。这里与 Overleaf 或 Ayakaleaf 没有隶属关系。

## 为什么做

第三位作者加入论文后，Overleaf Free 每项目仅能邀请一位协作者的限制就可能成为障碍。实验室还需要控制未发表稿件的存放位置，有些团队愿意使用开源软件，却没有人能长期维护编译和备份服务。

我们计划让团队免费自托管完整开源代码，托管和运维服务可选。个人与小团队可选择共享托管，实验室可购买专属实例，或委托我们在学校自己的服务器上部署与维护。价格是待验证的估算，未开通收款。参阅[市场核验](docs/market-evidence.zh-CN.md)。

## 半小时了解项目

| 时间 | 看什么 | 能回答什么 |
| --- | --- | --- |
| 前 5 分钟 | 打开公开首页，切换示例，下载源码和 PDF，对比五档价格 | 目标用户是谁，目前能做什么 |
| 5–10 分钟 | [验证计划](docs/validation-plan.zh-CN.md) | 什么时候继续投入，什么算激活或付款 |
| 10–15 分钟 | [网站与数据说明](site/README.md) | 名单、私有部署咨询、点击次数在哪里看 |
| 15–20 分钟 | [审查与验收](docs/status.zh-CN.md) | 哪些结果有实测支持，还有哪些风险 |
| 20–30 分钟 | [部署实验](deploy/README.md)和[值班手册](deploy/RUNBOOK.md) | 为何只在独立虚拟机运行，如何备份和恢复 |

## 现在做什么

1. 观察网站的真实注册。登录 Cloudflare，在 D1 的 `paperharbor-waitlist` 中打开 `requests`，按 `live` 和 `waitlist` 筛选。访客邮箱只用于已说明的联系目的。用 `paperharbor-events` 查事件，Web Analytics 查流量。不要把名单或密钥放进 Git。
2. 门 A 要求 30–50 位有效候补或一笔已核实的真实外部付款。测试提交、重复注册、咨询和点击单列。未达标就复盘搜索词、渠道和目标人群。达标后再评估服务器、邀请内测。私有部署可独立访谈 3–5 家机构，先核实需求。
3. 激活率达到 20% 且用户主动询问付费后，再接入正式收费。当前未租 VPS，未建设计费系统、移动应用或 Kubernetes 集群。

## 本地看网站

使用 Node.js 22.13+ 和 Python 3。在仓库根目录执行以下三条命令。静态预览不含云端写入功能。

```sh
cd site
npm test && npm run build
python3 -m http.server 8315 --bind 127.0.0.1 --directory dist
```

[打开本机预览](http://127.0.0.1:8315/)。正式站采用 Cloudflare Pages Direct Upload。候补与统计由 Pages Functions 和两个独立 D1 库提供。表单也支持切换 Formspree。Stripe 只保留可配置的 Payment Link 入口。

## 开源协议和上游

本仓库使用 [GNU AGPL v3](LICENSE)，字体及第三方组件按各自许可证使用。首选 [Ayakaleaf Pro](https://github.com/ayaka-notes/ayakaleaf-pro)，备选 [Overleaf Community Edition](https://github.com/overleaf/overleaf) 和 [Toolkit](https://github.com/overleaf/toolkit)。修改联网提供的 AGPL 程序时，须按第 13 条向远程交互用户显著提供免费获得对应源码的机会。发布前检查具体版本与其他适用条款。论文内容的权利与软件许可证分别处理。

仓库公开。提交讨论和问题时，请只使用合成示例，移除所有邮箱、令牌、邀请链接及未发表内容。
