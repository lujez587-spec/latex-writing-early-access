# PaperHarbor 本地编辑器账号

账号只提供注册、登录、查看会话和退出。邮箱未核验，不能作为身份、学校归属或邮箱所有权的证明。这里没有找回密码、邮件、账单、云端稿件或营销订阅。账号 ID 是随机 UUID，前端可用它区分本机草稿。同一台电脑上的其他人仍可能从浏览器存储读取草稿。退出只撤销当前会话。

## 接入与验证

1. 在受限的 D1 名单库 `LIST` 执行 [accounts.sql](analytics/accounts.sql)。可重复执行，只新建账号、会话、限流表和索引，不改动报名或事件表。限制整个库的访问权限，尤其是导出和备份。
2. 检查 Pages Functions 的 `SITE_ORIGIN` 是正式 HTTPS 源站，不带路径或末尾斜杠。确认生成的 `dist/_routes.json` 包含 `/api/account`。缺少绑定或源站配置时接口返回 503。
3. 在 `site` 运行 `node --test account.test.mjs`。测试使用 Node.js 22.13+ 的内存 SQLite、WebCrypto 和真实 SQL，无需连接云端。测试包括并发、写入失败回滚、跨站拒绝、账号隔离和限流。
4. 在 HTTPS 预览环境使用虚构的 example.com 邮箱和专用密码。注册应返回 201，刷新后会话仍有效。退出后刷新，确认用户为空。重新登录后 ID 应保持不变。正式站测试时在所有账号请求上加 `?qa=1`。预览源站自动归入共享的测试组。生产和测试使用不同的 Cookie、账号和限流窗口。

## 客户端协议

所有请求均同源。POST 必须使用 JSON，最多 2048 字节。服务端检查 POST 的 Origin，限制浏览器跨站提交。非浏览器客户端仍可自行设置请求头。客户端用 [passwordProof](writer/proof.js) 计算凭据，不传明文密码，也不要把 proof 放入 URL、分析事件、日志或浏览器长期存储。

| 请求 | 结果 |
| --- | --- |
| GET `/api/account` | 200，当前用户或空值 |
| POST `{action:'register',email,proof}` | 201，自动登录 |
| POST `{action:'login',email,proof}` | 200，轮换当前会话 |
| POST `{action:'logout'}` | 200，撤销当前会话并清除 Cookie |

POST 可加布尔字段 `test:true`。成功体为 `{ok:true,user:{id,email}}` 或 `{ok:true,user:null}`。错误体为 `{ok:false,error}`，不包含数据库异常或用户输入。邮箱和密码不匹配统一返回 401 `invalid_credentials`。重复注册返回 409 `registration_unavailable`，不会自动登录已有账号或覆盖现有会话。这个差异允许推断邮箱是否已注册。格式错误返回 `invalid_input`，跨站返回 403 `forbidden`，限流返回 429 `rate_limited` 和 Retry-After，存储错误返回 503 `unavailable`。

## 保护措施与限制

- v1 客户端使用 NFC 密码、站点标记和规范化邮箱，通过 PBKDF2-HMAC-SHA-256 派生 256 位凭据，迭代 600,000 次。浏览器注册表单应要求至少 15 个字符并允许长口令。服务端只能验证 proof 格式，无法检查原始密码强度，也无法证明客户端执行了派生。proof 本身可用于登录，必须像密码一样保密。只通过 HTTPS 提交，登录页避免第三方脚本，严防 XSS。测试时勿复用正式账号密码。
- 服务端为每个账号生成 128 位随机盐，对 proof 再做 10,000 次 PBKDF2-HMAC-SHA-256，并用派生密钥计算固定消息的 HMAC。D1 保存盐、版本和验证值。验证使用 WebCrypto verify。没有额外的服务端 pepper。更改版本前须安排兼容登录和迁移，尤其不能直接更改邮箱或前端盐。
- [OWASP 密码存储建议](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)给出了 PBKDF2 参数依据。这里为适应 [Workers Free 的 CPU 限额](https://developers.cloudflare.com/workers/platform/limits/)采用两阶段派生。客户端承担主要计算。仅凭本地测试无法确认生产请求均在 10 ms CPU 内，上线前应观察预览环境 CPU 分位数、1102 错误和 D1 配额。高价值数据上线前应考虑托管认证或具备完整服务端强哈希能力的运行环境，补齐邮箱验证、恢复与凭据轮换。
- 256 位随机会话令牌仅通过 `__Host-` Cookie 下发，Secure、HttpOnly、SameSite=Strict、Path=/，绝对有效期 7 天。D1 仅保存令牌的 SHA-256。过期立即失效，后续认证请求分批清理过期记录。删除账号行会级联删除会话，不会清除设备上的本地草稿。可参考 [OWASP 会话管理](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)。
- 每个固定 10 分钟窗口，每组每 IP 最多 30 次，每邮箱最多 8 次注册或登录尝试，包含成功和失败。依赖 Cloudflare 提供的 CF-Connecting-IP。限流表记录按窗口散列的指纹，不存原始 IP，指纹仍可能被枚举。窗口边界可能出现突发流量，共用出口和恶意尝试可能暂时阻断正常用户。上线后监控拒绝率和数据库写入量，必要时增加边缘限流或人机验证。会话与限流过期行在发生后续有效格式的注册或登录时清理，低流量时可能暂留。维护时可按 expires_at 清理过期行。
