# PaperHarbor 本地编辑器账号

注册后即可写作。账号 ID 是随机 UUID，前端可用它区分本机草稿。验证邮箱、重置密码或切换设备都不会把稿件上传到云端。其他能访问本机浏览器存储的人仍可能读到草稿。

邮箱默认未验证。账号持有人可在登录后验证邮箱，也可主动生成一次性恢复密钥。没有配置邮件服务时，只有事先保存过密钥的人可以自行重置忘记的密码。退出仅撤销当前登录。重置成功会撤销该账号的全部会话、恢复密钥和验证码，需要用新密码重新登录。

## 安装与升级

1. 在部署新版接口前，将 [accounts.sql](analytics/accounts.sql) 应用到绑定名为 `LIST` 的 D1 库。可重复执行。旧库只新增 `account_security` 和 `account_codes` 及索引，保留原凭据、旧会话和已有表。没有安全记录的旧账号会显示为未验证、未设密钥。限制数据库、备份和导出的访问权限。
2. 把 Pages Functions 的 `SITE_ORIGIN` 设置为正式站的 HTTPS 源站，不带路径或末尾斜杠。确认 `dist/_routes.json` 包含 `/api/account`。缺少必要绑定或源站配置时返回 503。
3. 邮件默认关闭。仅在正式环境的 Functions 中设置 `ACCOUNT_MAIL_FROM` 和独立的 `ACCOUNT_CODE_SECRET`，后者用密钥管理器生成至少 32 字节高熵随机值，编码为至少 32 字符的字符串。另设 `POSTMARK_SERVER_TOKEN` 或 `RESEND_API_KEY`。两者都有时使用 Postmark，不自动切换。请使用服务商批准的发件地址，把令牌和验证码密钥配置成加密 Secret，避免进入代码、客户端构建、日志或测试环境。轮换验证码密钥会使旧验证码失效。
4. 仅在配置齐备且请求源站与正式站完全匹配时开放真实邮件。预览域名、`?qa=1` 和 `test:true` 都用独立的测试账号、Cookie 和限流窗口，无法调用真实发信接口。所有预览共用测试组，应只使用虚构地址和专用测试密码。正式站测试时每次请求都加 `?qa=1`。
5. 本地在 `site` 运行 `node --test account.test.mjs`，使用 Node.js 22.18+、内存 SQLite、WebCrypto 和模拟邮件回执。测试覆盖旧库升级、跨会话隔离、过期、限流、失败回滚和并发重置。通过 [Postmark](https://postmarkapp.com/developer/api/email-api) 与 [Resend](https://resend.com/docs/api-reference/emails/send-email) 的模拟接口测试不保证真实送达或服务商账号获批。

### 迁移现有账号

PaperHarbor 的正式站使用 `https://paperharbor.org`。只有配置为这个站点时，原来的 `https://latex-writing-early-access.pages.dev/write/` 继续识别原账号，便于用户导出本机论文。旧站不发邮件，旧站和新站的 Cookie 互相隔离。其他预览网址不能读取正式账号。在其他项目采用这套代码时，请使用自己的域名，勿把预览地址列入正式登录范围。

### 本地联调

在仅监听回环地址的测试程序内，把 `env.SITE_ORIGIN` 设为 `https://example.org`，用本地 SQLite 模拟 `env.LIST`。使用 `http://127.0.0.1`、`http://localhost` 或 IPv6 回环地址调用 `onRequest`，并在测试程序中注入以下对象。请求的 Origin 应与本地请求网址匹配。示例见 [account.test.mjs](account.test.mjs)。

```js
const inbox = []
env.ACCOUNT_CODE_SECRET = 'test-only-'.repeat(4)
env.ACCOUNT_TEST_MAILBOX = async ({ email, code, purpose }) => {
  inbox.push({ email, code, purpose })
}
```

收件箱是测试代码持有的内存数组，`purpose` 取 `verify` 或 `reset`。仅回环地址的测试组接受函数注入，不接受客户端参数。不要打印验证码、开放读取收件箱的 HTTP 路由或在正式环境设置测试回调。测试提供 `waitUntil` 时，须先等后台任务结束再取码。重置密码时需发送请求验证码时拿到的 Cookie。

## Google 登录

登录和注册共用一个 Google 入口，邮箱密码仍可单独使用。邮件中的验证码只用于验证邮箱与重置密码。Google 账号第一次登录不需要创建密码。需要设置密码时，可从邮箱密码登录的找回流程完成。

1. 在 `LIST` 上先执行 `analytics/accounts.sql`，再执行可重复的 `analytics/google.sql`。新表 `account_google` 使用唯一的 Google `sub` 对应唯一的既有用户 ID，不改变草稿、云备份和订阅的归属。
2. 在 Google Auth Platform 为 PaperHarbor 新建网站类型客户端，登记精确回调地址 `https://paperharbor.org/auth/google/`。只请求 `openid email`，不接入 Gmail 或 Drive。正式站的 Pages Secrets 配置 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`，不放入前端环境文件。缺失时只展示原登录。初次验证可设置 `GOOGLE_ROLLOUT=preview` 构建，只在 `/write/?solo=start&preview=google` 等显式预览入口显示按钮。此开关只管按钮显示，登录仍须完整授权。正常构建移除该变量后公开。QA、旧域名和其他预览域均禁用 Google。
3. 原编辑器向同源 `/api/account` 发起 `googleStart`。服务器生成随机状态、nonce 和 PKCE S256，浏览器用专属 HttpOnly Cookie 保存 10 分钟。回调页清除地址参数并通过独立 BroadcastChannel 将临时授权码交还发起页面。`googleFinish` 核对状态、换码、验证 Google 公钥签名和身份声明，写入原有 7 天会话。不要记录授权码、凭据、Cookie 或令牌。
4. 已绑定用户按稳定标识登录。首次关联仅对已验证的同名 Gmail 自动进行。旧 Workspace 账号须先用密码登录并验证邮箱，再从账户菜单关联匹配的 Workspace 身份。第三方邮箱新账号仍需验证邮箱才能使用 Solo，找回密码后旧的临时 Google 绑定失效。发生冲突时保留原账号，拒绝跨账号合并。

## 客户端协议

所有请求均同源，POST 使用 JSON，最多 2048 字节。POST 检查 Origin，浏览器不能跨站提交。非浏览器客户端仍能自行设置请求头。客户端用 [passwordProof](writer/proof.js) 计算凭据。不要把明文密码、proof、验证码或恢复密钥放入网址、日志、分析事件或浏览器长期存储。

状态响应是 `{ok:true,mailAvailable,user:null}` 或 `{ok:true,mailAvailable,user:{id,email,emailVerified,hasRecoveryKey}}`。只有生成密钥的成功响应额外包含一次 `recoveryKey`。提示用户将其保存到密码管理器并关闭显示，之后不能重新查看。

| 请求 | 结果 |
| --- | --- |
| GET `/api/account` | 200，状态 |
| POST `{action:'register',email,proof}` | 201，自动登录并返回状态。用户主动勾选后可加 `createRecoveryKey:true`，同一事务生成密钥 |
| POST `{action:'login',email,proof}` | 200，轮换当前会话并返回状态 |
| POST `{action:'logout'}` | 200，撤销当前会话并清除 Cookie |
| POST `{action:'requestVerification'}` | 需登录，服务商受理返回 202，投递请求失败返回 503 |
| POST `{action:'verifyEmail',code}` | 需保留发起请求的登录会话，200，返回更新后的状态 |
| POST `{action:'requestReset',email}` | 202，受理请求，设置单独的 10 分钟重置 Cookie |
| POST `{action:'resetPassword',email,code,proof}` | 使用发起请求的浏览器、8 位数字字符串和新密码 proof，200，确认邮箱并重置 |
| POST `{action:'resetPassword',email,recoveryKey,proof}` | 使用一次性密钥和新密码 proof，200，保留原邮箱验证状态 |
| POST `{action:'generateRecoveryKey',proof}` | 需登录及当前密码 proof，200，生成或替换密钥并返回状态 |
| POST `{action:'revokeRecoveryKey',proof}` | 需登录及当前密码 proof，200，撤销密钥并返回状态 |

两种发码和两种重置成功体均为 `{ok:true}`。邮件状态只反映配置。已登录的邮箱验证会等待服务商受理，失败时给出提示。为避免通过找回密码探测账号，重置请求使用 `waitUntil` 处理账号查询和投递，不论邮箱是否存在、服务商是否接受，都返回相同的 202 和相同格式的重置 Cookie。受理不保证送达。服务商未确认受理时验证码不可用。请提示用户查看垃圾邮件或使用恢复密钥。再次申请同类验证码会覆盖旧码。一个浏览器内每组同时只保存最近一次重置请求的 Cookie。

错误体为 `{ok:false,error}`，不含数据库异常或用户输入。401 `invalid_credentials` 表示邮箱或密码不匹配，401 `sign_in_required` 表示需登录，400 `invalid_code` 表示码或密钥错误、过期、已使用或浏览器不匹配。其他错误包括 `invalid_input`、403 `forbidden`、429 `rate_limited` 和 Retry-After、503 `mail_unavailable` 及 503 `unavailable`。保留原注册接口的 409 `registration_unavailable`，重复注册不能覆盖凭据、密钥或当前会话，但该差异仍允许推断邮箱是否注册。

## 保护措施与限制

- 浏览器使用 NFC 密码、站点标记和规范化邮箱，通过 PBKDF2-HMAC-SHA-256 派生 256 位 proof，迭代 600,000 次。注册和重置表单要求至少 8 个字符，建议采用更长、独立的密码。旧账号登录无需修改密码。服务端只能验证 proof 格式，无法检查原始密码强度或证明浏览器做了派生。proof 本身可登录，必须像密码一样保密。
- 服务端用 128 位随机盐对 proof 再做 10,000 次 PBKDF2-HMAC-SHA-256，并计算固定消息的 HMAC。D1 保存盐、版本和验证值。使用 WebCrypto verify，不额外使用服务端密码 pepper。密码重置会更换随机盐，登录在创建会话时再次核对盐，防止并发旧密码登录绕过撤销。修改版本、邮箱或前端盐之前应安排迁移。
- 会话令牌和重置浏览器令牌均为 256 位随机值，仅通过 `__Host-` Cookie 下发，Secure、HttpOnly、SameSite=Strict、Path=/，会话有效期 7 天。D1 保存令牌散列。删除账号行会级联清除关联记录，本机草稿保留。
- 邮件码使用无偏的 8 位随机数字，保留前导零，有效期 10 分钟，每码最多 5 次错误尝试。HMAC-SHA-256 绑定测试组或正式组、邮箱、用途及浏览器令牌或登录会话。恢复密钥为 256 位随机数，输入时忽略连字符、空格和大小写，只持久化绑定组别和邮箱的 SHA-256 散列。密钥直至替换、撤销或重置时失效。重置、凭据更新和撤销在一个 [D1 批处理事务](https://developers.cloudflare.com/d1/worker-api/d1-database/) 完成。
- 每个固定 10 分钟窗口内，每组发码上限为每 IP 12 次、每邮箱 3 次。登录、注册和密钥管理共用每 IP 30 次、每邮箱 8 次的窗口。验证码提交与密钥重置各有独立的 30/8 窗口。成功与失败都计入。依赖 Cloudflare 的 CF-Connecting-IP，按窗口散列的限流指纹仍可能被枚举。窗口边界可出现突发请求，共用出口或恶意尝试可能暂时影响正常用户。后续有效请求分批清理过期会话、验证码和限流行。
- 本地测试无法确认线上 CPU 用量、配额和邮件可达性。上线前应在隔离环境检查 [Workers 限额](https://developers.cloudflare.com/workers/platform/limits/)、D1 写入和错误率。发件服务商需要处理收件地址和邮件正文，应审查其留存设置。登录及恢复页面应使用 HTTPS，避免第三方脚本并防范 XSS。相关设计参考 [OWASP 密码重置](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) 和 [密码存储](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)。
