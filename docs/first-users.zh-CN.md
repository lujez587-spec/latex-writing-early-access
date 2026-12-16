# PaperHarbor 首批用户推广与付费验证

2026 年 12 月 15 日。个人浏览器编辑器已开放，托管方案均在候补阶段。

## 先让作者拿自己的文件试一次

> Preview your LaTeX paper before you sign up. Your browser builds the PDF without uploading your manuscript.

有现成文件的作者直接去[本机预览](https://paperharbor.org/write/?from=import)。从零开始的作者用[写作选项](https://paperharbor.org/write/)。预览自己的论文无需注册，点击 Open in editor 才需免费账号。保存位置是当前浏览器，需要自行备份。支持 UTF-8 的 .tex 和小型项目 ZIP，部分宏包、工具链和大型项目需要完整 TeX 环境。[支持范围与恢复方式](browser-writer.zh-CN.md)

| 用户的任务 | 可对照的体验 | 推广时如何说明 |
| --- | --- | --- |
| 检查未发表稿件的排版 | [Overleaf 云端编辑](https://docs.overleaf.com/collaborating/collaborating-in-overleaf)会将修改发回服务器。[免费版](https://docs.overleaf.com/getting-started/free-and-premium-plans)可邀请一位协作者 | PaperHarbor 在本机打开文件、生成预览，注册后继续编辑。当前仅支持个人写作 |
| 协作、Git、实验室自建 | [Aldine](https://aldine.dev/)提供自托管、实时协作与 Git 分支 | 审阅个人草稿只需浏览器。先问团队是否需要我们代为部署和运维 |
| 比较本地编辑器 | [TeXlyre](https://texlyre.github.io/docs/intro)支持本地编译、访客和协作。[LaTeX.to](https://latex.to/)可免登录使用 | 本地编译已有同类产品。验证用户是否喜欢直接试稿、分栏修改、导出 PDF 和源码的组合。避免宣称独家、更快、无限编译或全面兼容 |

首轮可在允许自荐的 LaTeX 社区与研究小组中征求试用，公开说明产品归属。分别用同一渠道的两个推广编号测试「直接打开自己的稿件」与「从模板体验」，按报表观察每组成功编辑、生成新 PDF、提交付费意向的会话。入口不同，比较时同时列出人数与分母。小样本仅用于发现障碍。

## 链接、来源与反馈

正式链接示例，发布前按渠道换参数。

- Reddit 文件预览 `https://paperharbor.org/write/?from=import&utm_source=reddit&utm_campaign=camp01`
- GitHub 模板 `https://paperharbor.org/write/?template=article&utm_source=github&utm_campaign=camp02`
- 研究小组托管方案 `https://paperharbor.org/?utm_source=community&utm_campaign=launch#pricing`

自己验收时加 `qa=1`，如[测试预览](https://paperharbor.org/write/?from=import&utm_source=community&utm_campaign=beta&qa=1)。对外发送的链接不带该字段。

- 首次来源优先用已知 `utm_source`，否则用来源域名推断。来源缺失归直接访问。没有自动记录的表单归其他。渠道白名单见 [growth-config.js](../site/growth-config.js)。活动编号只接受 launch、beta、guide、template 和 camp01 到 camp99。不要在链接中放邮箱、学校、项目或论文信息。
- 表单里的「从哪里知道我们」由用户自选，可以跳过。按本期同一邮箱第一份非空回答统计。自动渠道和自报答案单独展示，微信转发、口头推荐与打开链接的渠道可能不同。
- 首次下载修改后的 PDF 才展示可关闭的反馈入口。也可在账号菜单选择 Give feedback。反馈选项固定为有帮助、编译、导入、布局或其他，仅在回执成功后确认。失败可重试。若要进一步了解问题，可邀请用户主动联系页面所列邮箱，无需分享论文。

## PVUV.ai 在线漏斗

在 PVUV.ai 的 PaperHarbor 站点打开「漏斗」。使用按顺序、同一会话的统计口径。

1. 注册漏斗从浏览页面开始，依次查看 `start_writing`、`chooser_view`、`open_editor`、`signup_view`、`signup_complete`。从社区直接进入编辑器的访客可能跳过首页按钮，可单看 `chooser_view` 起的转化。
2. 写作激活依次查看 `editor_ready`、`first_edit`、`pdf_ready`、`pdf_download`。统计修改后的编译和下载点击。
3. 付费意向依次查看 `pricing_view`、`paid_plan_click`、`paid_intent`。只对 Solo 或 Team 点击额外记录 `paid_plan_click`，勾选价格且后台确认提交后才记意向。切换套餐时按 D1 报表核对同一方案。支付链接点击只在配置正式链接后才记录，付款成功需另行验收。

本站使用 [PVUV 浏览器事件格式](https://github.com/qiayue/pvuv.ai/blob/c303062eef722e188facf229f2d4a6a124ec1ef5/shared/events.ts)，由本地代码生成固定路径、有限渠道及事件属性。编辑器通过单独的统计 Worker 发送，文稿和账号页面不加载第三方跟踪脚本。PVUV 接收网络请求与短期标识，无法据此确认登录身份。本站不写入 PVUV 长期 Cookie，回访和跨设备人数可能与其他报表不同。网络拦截、流量过滤和时区也会影响两个报表的一致性。发版自测带 `?qa=1`，不向 PVUV 发送事件。

## 在本机读报表

进入 site，使用已登录 Cloudflare 的 Wrangler，执行 [README](../site/README.md#看验证结果) 中的 `npm run funnel`。默认显示正式分组，`--test` 单独查看测试。HTML 是生成时的快照，在浏览器刷新网页不会重新查询。两份报表均不列出邮箱、账号或会话标识，也不会发布到站点。

| 问题 | 指标口径 | 下一步 |
| --- | --- | --- |
| 用户能打开自己的文件吗 | 单列选文件、成功预览、导入或预览失败的会话，同一会话可能先失败再成功 | 先看失败集中在哪类文件，再调整兼容和错误提示 |
| 用户真的写了吗 | 进站 → 查看选项 → 确认打开 → 编辑器可用 → 改动源码 → 新 PDF 编译成功 → 点击下载。模板和只读预览不算编辑成功 | 查看流失最大的一步。单列设备和入口，回访者直接恢复稿件可能跳步 |
| 注册弹窗会挡人吗 | 同一会话先看到注册弹窗再成功注册，除以看到弹窗的会话数。登录另计 | 同时看实际新增账号，已登录作者可能跳过弹窗 |
| 哪个价格有吸引力 | 看到价格 → 点击方案 → 主动勾选该方案确切价格并提交成功。单列编译后首次看价格和随后确认的会话 | 本期名单按邮箱去重。直接从表单选套餐仍入名单，但没有完整点击路径时不计入有序漏斗 |
| 有没有收入 | 付款入口点击单列。当前没有启用收款 | 开放收款后按 Stripe 生产交易的金额、状态、退款和争议核对 |

会话是同一标签页的一段访问，30 分钟无记录后重新开始，最长 24 小时。首次事件按客户端顺序去重，每个方案分开。写作页另开定价标签时短暂交接同一访问，上限一分钟。报表依据首次进站所属 UTC 日期看最近 28 天。账号和申请按实际创建时间统计，历史数据可能早于漏斗。下载点击不能证明文件最终保存成功。网络、脚本屏蔽、禁用存储、长时间停留和直接恢复旧稿都会影响计数。不要把访问会话当作不同的人。

### 数据边界

- `paperharbor-events.journey_events` 收固定字段和随机会话码的摘要，包含日期、顺序、入口、设备分类、渠道、活动、步骤与有限选项。新访问触发分批清理 35 天窗口外的记录。没有新访问时清理可能延迟。前端尊重 DNT 和 GPC，跳过本站行为事件。旧版四项汇总和 Cloudflare 页面访问统计单独保留。
- 联系信息单独存于 `paperharbor-waitlist`。首次请求进入 `requests`，`lead_signals` 保留按邮箱、信号、方案去重的选择和具体报价代码。两表事务写入，同一地址先申请免费再确认付费可保留变化。删除请求会级联删除关联意向，处理撤回时同时清理受限副本。申请邮箱没有验证所有权。
- 事件库不收联系人、账户标识、文件名、全文、编译日志或原始来源网址。业务库不保存漏斗会话码。分析故障不影响编辑或候补。报表只做聚合。不要把受限名单、报表或凭证提交到公开仓库。

## 如何验证收入

1. 浏览器个人写作和开源代码保持免费。Solo 在原定区间取每月 7 美元，Team 每人每月 12 美元。两项都需主动勾选价格。愿意付费的邮箱用于后续内测沟通，不能视为订单或加入付费订阅。
2. 最先跟进主动咨询的实验室。按原计划先了解 3–5 家的服务器、人数、使用环境和维护需求。学校提供服务器时用每年 500–800 欧元试探预算，明确部署、维护、备份与支持责任。独立托管的公开估计是每年 500–1,500 欧元。确认范围及交付能力后再承接。
3. 在价格、交付日期、服务权益和退款办法确定后，可用 [Stripe Payment Links](https://docs.stripe.com/payment-links) 做小规模一次性预售。现有配置要求每个付费方案有对应链接并展示条款。先走测试支付，人工核对生产到账，按[支付确认](https://docs.stripe.com/payment-links/post-payment)区分延迟付款。无需自建计费系统。
4. [原始决策门](validation-plan.zh-CN.md)不变。有效候补 30–50 位或首笔真实外部付款才考虑共享托管内测。内测激活率至少 20% 且用户主动问付费后再正式订阅收费。点击、反馈、账号、意向和模拟测试都不能替代门槛。
