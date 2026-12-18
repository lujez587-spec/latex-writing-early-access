# PaperHarbor 网站与浏览器编辑器

静态英文首页和[对比文章](https://paperharbor.org/overleaf-alternatives/)由 Node.js 编译，共用 FAQ 数据源生成可见问题和 JSON-LD。字体本地提供，许可文件随附。Cloudflare Pages Functions 处理编辑器账号、候补报名和事件。

Solo 是唯一订阅方案，每月 7 美元，提供[加密云备份](../docs/solo.zh-CN.md)。正式构建使用 VAULT_MODE=invite，VAULT_BUCKET 指向专属私有桶。现有免费文件备份照常可用，候补登记不会授予权限或产生费用。

## 看页面

在本目录使用 Node.js 22.18+ 和 Python 3。首次检出默认关闭表单、跟踪和付款。静态预览只检查内容与排版，没有 Functions。

```sh
npm ci
npm test
npm run build
python3 -m http.server 8315 --bind 127.0.0.1 --directory dist
```

打开[首页](http://127.0.0.1:8315/)和[文章](http://127.0.0.1:8315/overleaf-alternatives/)。单元测试使用内存 SQLite，覆盖计数、去重、名单隔离和存储失败。

## 完整试写

按[账号说明](ACCOUNT.md)核对绑定。线上使用 https://paperharbor.org 和 Postmark 事务邮件。仅在生产环境的 Pages Secrets 中保存发信凭据。安装依赖后，在本地 .env 配置 SITE_URL、CF_WAITLIST=1、CF_EVENTS=1、METRICS_DB_ID 和 WAITLIST_DB_ID。两个本地 ID 可以是不同的随机 UUID。使用两个不同的数据库绑定。本地测试不需要把账号写到线上。

```sh
npm run pages
npx --yes wrangler@4.173.1 d1 execute paperharbor-waitlist --local --file analytics/accounts.sql
npx --yes wrangler@4.173.1 d1 execute paperharbor-waitlist --local --file analytics/waitlist.sql
npx --yes wrangler@4.173.1 d1 execute paperharbor-events --local --file analytics/schema.sql
npx --yes wrangler@4.173.1 pages dev dist --ip 127.0.0.1 --port 8731
```

打开[本地试写页](http://127.0.0.1:8731/write/?qa=1)。在同一浏览器修改标题、下载 PDF、刷新页面并检查恢复结果。产品流程、文件限制与开源资源在[浏览器编辑器与体验验收](../docs/browser-writer.zh-CN.md)。首次部署到其他项目时，还需在目标名单库应用 analytics/accounts.sql。只有静态服务器时不能创建账号。运行 `npm run accounts` 查看按 UTC 日期与测试组拆分的注册人数。

## 看验证结果

生成最近 28 个 UTC 日的私有中文报表。在 site 目录运行，使用当前已登录的 Wrangler。默认显示正式数据，文件放到仓库外的非公开目录，不可放入 dist。旧版本升级时先分别加载最新 analytics/schema.sql 和 analytics/waitlist.sql，保留原有数据。账号库还需 analytics/accounts.sql。

```sh
npm run funnel -- --out "$PWD/../../PaperHarbor-dashboard.html"
npm run funnel -- --out "$PWD/../../PaperHarbor-QA.html" --test
```

报表仅从 D1 提取分组汇总。使用新版报表前，在事件库 `METRICS` 应用 `analytics/solo-reach.sql` 和 `analytics/referral-visits.sql`，在名单库 `LIST` 应用 `analytics/subscription.sql` 后再执行 `analytics/solo-payments.sql` 和 `analytics/account-referrals.sql`。这几份迁移都可重复执行，无须重建原表。正式首付与全额退款或拒付分列，收入以 Waffo 生产交易核账为准。参见[推广和指标说明](../docs/first-users.zh-CN.md)。

执行 `npm run referral-links` 在仓库外生成离线推广链接工具。把发布网站地址粘进去，选择访客打开的页面，复制专属链接。报表的「各来源网站的转化」支持展开到两个付费入口。升级域名依赖后运行 `node scripts/generate-site-suffixes.mjs` 重新生成浏览器后缀表，再运行测试。

[PVUV 漏斗](https://www.pvuv.ai/zh/site?id=DCxjLczS&period=7d#funnel) 的 04 和 05 分别对应价格卡和首次导出后的升级提示。公开站点 ID 在构建时通过 `PVUV_SITE_ID` 指定。仅在 Cloudflare Pages 正式环境使用加密 Secret `PVUV_INGEST_TOKEN`，权限限定为 PaperHarbor 单站服务端上报。不要把令牌写进 .env、前端或仓库。更换后重新部署。若省略令牌，本站仍记录已核实的首付。

登录 Cloudflare 账户，在 D1 的 `paperharbor-waitlist` 看名单，`paperharbor-events` 看事件。也可以在已登录 Wrangler 的终端执行下列**只读汇总**。不要把邮箱导出到仓库、公开工单或分析工具。

```sh
npm run signups
npm run report
```

- 第一条按来源环境、用途、方案看累计数量。同一邮箱忽略大小写，首次选择保留。决策门只认 `live` 的 `waitlist`，还要人工排除无效、退订和机器人。咨询归 `private-inquiry`，测试归 `test`。
- 第二条看 28 天内的四个事件，按 UTC 日汇总，不记录邮箱或完整网址。重复报名会多次触发成功事件。流量另看 Cloudflare Web Analytics。详见[运营口径](../docs/validation-plan.zh-CN.md)。
- 受限名单只用于内测联系或回复咨询。处理撤回时，在名单库按邮箱参数化删除相应行，并同步受限副本和后续联系名单。表单未做邮箱所有权验证，未设置自动发信。

## 构建配置

从 `.env.example` 复制成本地 `.env`，不提交。构建输入只放公开标识与地址，禁止填 API 密钥。发布前确认使用正确账户、项目和数据库。现有站点已建库，不要重复创建。

| 变量 | 用途 |
| --- | --- |
| SITE_URL | 正式 HTTPS 源站，不带子路径。用于 canonical、站点地图、robots 和生产环境识别。 |
| GOOGLE_SITE_VERIFICATION | Google 提供的 HTML 元标记内容。域名迁移期间可用逗号分隔两个验证值。 |
| CF_EVENTS=1、METRICS_DB_ID | 启用本站计数，绑定名 METRICS。 |
| PVUV_SITE_ID | 可选的公开站点标识。须同时启用 CF_EVENTS 并填写 SITE_URL。预览域、QA、DNT、GPC 和测试支付构建不发送 PVUV 事件。 |
| CF_WAITLIST=1、WAITLIST_DB_ID | 绑定独立的名单库 LIST。未配置表单时，网站关闭报名。 |
| FORMSPREE_ENDPOINT | 选配形如 `https://formspree.io/f/表单ID` 的公开地址。配置后优先于 Cloudflare，隐私说明随之更新。旧名单需单独保存和去重，切换前确认收件箱回执。 |
| UMAMI_SCRIPT_URL、UMAMI_WEBSITE_ID、UMAMI_HOST_URL | 可选接入 Umami，第三项仅适用于独立收集域。 |
| CHECKOUT_MODE | 旧商品链接配置。Solo 订阅构建保持 `off`，一次性预售链接留空。 |

## Solo 订阅配置

首页的 Free 直接进入浏览器写作，免费自托管单列说明。正式站的 Solo 按钮固定显示 Get Solo，原页登录后直达收银台，未完成邮箱验证时转到 `/write/?solo=start` 继续。尚未开放收款时，访客可选择免登录登记邮件通知。正式站通过 `/api/subscription?availability=1` 检查 Waffo 的门店收款权限 `prodEnabled`、正式回调、商品和 7 美元月价。结果最多缓存 60 秒，每次新建结账会话都会重新检查。未获批或检查失败时不新建结账会话，已有订阅仍可管理。生产密钥可在审核期间添加，写入 Pages Secrets 后须重新部署。商店获批后刷新页面即可，无需再次发布。

1. 在名单库 `LIST` 先应用 `analytics/accounts.sql` 和 `analytics/vault.sql`，再应用 `analytics/subscription.sql`。
2. 正式构建设置 `SITE_URL=https://paperharbor.org`、`VAULT_MODE=invite`、私有 `VAULT_BUCKET`、`WAFFO_MODE=prod`、`WAFFO_STORE_ID` 和 `WAFFO_PRODUCT_ID`。由站主在 Pages Secrets 配置 `WAFFO_MERCHANT_ID` 和 `WAFFO_PRIVATE_KEY`，并在 Pancake 勾选确认、提交商户审核。正式收款须等密钥齐备且商户获批。
3. 隔离沙盒使用正式域名、`WAFFO_MODE=test` 和 Pages Secrets 中的 `WAFFO_TEST_PRIVATE_KEY`、`WAFFO_TEST_USER_ID`。只有服务端指定且已验证邮箱的测试账号可结账。沙盒订单使用独立作用域。
4. 点击首页 **Get Solo** 后，访客在原页登录，已验证邮箱的用户直接去收银台。只有主动开始结账时，服务端才会将已验证的账号邮箱传给 Waffo 预填收据地址。用户可以改收据邮箱，权益仍按随机买家编号和订单编号归属原账号，由服务端核验付款后开通。首次编辑并导出 PDF 后，符合条件的用户可在编辑器底栏进入结账。用户可在 **Backups → Cloud backup → Manage subscription** 停止下次续订。退款可在买家门户申请，按条款和适用权利审核。
5. Waffo 商品封面使用 [1200 × 630 横图](marketing/paperharbor-solo.png)，店铺头像仍用方形标志。修改时在浏览器按原尺寸截取 [封面组件](marketing/solo-cover.html)，在商品后台替换。

首次在新账号搭建时，先选定独立的 Pages 项目，在 `build.mjs` 调整项目名及链接。使用 `npx wrangler d1 create` 分别创建上述两库，填入各自 ID。仅在对应空库执行 `analytics/schema.sql`（事件）和 `analytics/waitlist.sql`（名单）。当前站点使用 Direct Upload，推送 GitHub 不会自动发布。

```sh
npm run pages
npx --yes wrangler@4.173.1 pages deploy dist --project-name latex-writing-early-access --branch review-forms
# 预览验收后，发布已检查的同一份构建
npx --yes wrangler@4.173.1 pages deploy dist --project-name latex-writing-early-access --branch main
```

`npm run pages` 生成的 `wrangler.json` 只供本地发布使用。预览域的事件自动记为测试。用 `/?qa=1` 和 `/overleaf-alternatives/?qa=1` 测试，使用虚构的 example.com 地址。预览域的 Cloudflare 表单只收带测试标记的提交。更换正式域名时更新 SITE_URL、重建、重做 Google 验证并提交新站点地图。

[Cloudflare Pages 统计](https://developers.cloudflare.com/pages/how-to/web-analytics/) · [Formspree AJAX](https://help.formspree.io/articles/building-your-form/submit-forms-with-javascript-ajax/) · [Umami 配置](https://docs.umami.is/docs/tracker-configuration)
