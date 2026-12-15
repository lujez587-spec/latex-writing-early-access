# PaperHarbor 本地部署实验

**阶段 0 已在独占的本地 Linux ARM64 虚拟机中跑通合成项目、沙箱、冷备和恢复。决策门 A 尚未通过，禁止公网开放、真实用户试用和存储私人论文。** 获授权的本地隔离实验可独立进行。租用测试机仍需等待名单达到 30–50 人或出现真实付款，并另行授权。达到商业门槛仍需下方的技术验收。

## 本地隔离实验的三步启动流程

只在独占、可丢弃的本地 Linux 虚拟机内执行。需要本机 Docker Engine、Compose v2 或更新插件、Bash、GNU coreutils（含 timeout）、OpenSSL 和 curl。把部署目录复制到无空格、无符号链接的物理路径，例如 `/srv/ayaka/deploy`。不挂载宿主共享目录或其他项目数据。在该目录执行以下命令。

```sh
./lab up --isolated-local
./lab monitor
./lab ps
```

第一条命令先检查环境，生成权限为 0600 的 `.env`，预拉摘要固定的 TeX 镜像并试编译，再构建和启动 Compose。入口为 [本机编辑器](https://localhost:8443)，监控为 [本机 Kuma](http://127.0.0.1:3001)。如需端口转发，客户端同样只绑定环回地址。停止用 `./lab stop`，保留数据。自动生成的私钥、口令、真实数据均不得提交。`--isolated-local` 表示操作者确认使用本地隔离环境。兼容参数 `--after-gate-a` 使用同一套防护，两个参数均不提供公网访问。脚本不能自行核实商业门槛或主机是否真的专用。

- 应用通过 Docker Socket 启动同级容器，获得接近宿主机管理员的控制权。新虚拟机不得持有其他项目、云凭证或个人数据。首次生成配置要求 Docker 中完全没有容器。后续启动检查所有容器的 Compose 项目、部署目录与服务名，查询失败也会中止。检查不能排除共享宿主文件、闲置数据卷或其他非容器业务。Mac 共享 Docker 上禁用整栈启动。参阅 [Docker Engine 安全说明](https://docs.docker.com/engine/security/)。
- MongoDB 单节点副本集 `overleaf`，数据库 `sharelatex`，持久化于 `state/mongo`。Redis AOF 位于 `state/redis`，参与实时编辑、历史队列与会话。编辑器的 `/var/lib/overleaf` 映射到 `state/editor`，包括文件、历史和编译目录。没有 PostgreSQL。Mongo 和 Redis 只接入内部网络，未配置多租户数据库认证或高可用，严禁单独映射端口。
- Caddy 仅发布 `127.0.0.1:8443`，使用本地 CA 自动签发证书，未申请公共证书。使用 `curl -4 --cacert state/lab-ca.crt https://localhost:8443/status` 验证，预期响应包含 `web is alive`。仅在受控客户端信任该实例的 CA 公钥，妥善保护 `state/caddy`。Kuma 控制台只开放环回地址。参阅 [Caddy 本地 HTTPS](https://caddyserver.com/docs/automatic-https#local-https)。
- 仅启用 DockerRunner，构建补丁校验上游三个文件的 SHA-256，出现差异就终止。移除命令执行器对本地编译的回退，限制为 TeX Live Basic 2026.1，固定镜像摘要。标准编译、字数统计和两种 SyncTeX 执行组均配置断网、1 CPU、1 GiB 内存、128 进程。独立镜像自检使用 `tex`。同级编译时上游 `/etc/overleaf/env.sh` 使用非 root 的 `www-data`（UID 33）以正确写入项目目录，实测 CapDrop ALL 并禁止新增权限。每个任务使用独立的随机容器名，避免重试时复用尚在删除的容器。Basic 镜像可能缺少中文字体或特定论文模板依赖。
- 全部账户的编译执行时间目标为 60 秒。补丁限制传给上游的超时参数，计时由 DockerRunner 实施，下载、排队和回收另计。未实现 Solo 的 240 秒权益。每个 CLSI 进程内，常规编译、字数统计与 SyncTeX 共用 2 个执行名额和 8 个 FIFO 等候名额，等待最多 30 秒。出队时复查单调时钟，完成或失败时释放名额。满载及过期触发上游的 TooManyCompileRequestsError，普通编译接口将其映射至 503。停止编译可移除对应的排队编译任务。辅助接口的前端提示仍需实测。禁止水平扩容后把单进程上限当成全局上限。
- 日常备份、恢复、告警和故障处置见 [值班手册](RUNBOOK.md)。手册中的调度和告警需要在专用测试环境配置，本次只在临时环境验证，定时任务与外部通知未启用。

## 本地复验

在本目录运行，依赖 Node.js 20+、Python 3、Docker CLI 和 Compose 插件。`./tests/config.sh --offline` 只解析配置并使用合成数据，无需运行 Docker 守护进程。其他组件测试按需使用网络或临时容器，不挂载 Docker Socket。首次运行可能需要拉取固定摘要的镜像。

| 命令 | 本次结果 | 检查范围 |
|---|---|---|
| `./tests/config.sh --offline` | 通过 | Bash 语法、Compose 展开、四组资源与端口断言、专机检查、4 项队列测试、9 项冷备流程模拟、Kuma 模板与备份时效 |
| `./tests/config.sh` | 通过 | 在上述检查后额外启动断网 Caddy 校验配置 |
| `./tests/edge.sh` | 通过 | Caddy 临时本地 CA 经 curl 校验，边缘探针 200，内部路径 404。未连接编辑器 |
| `./tests/tex.sh` | 通过 | ARM64 独立容器、非 root、断网、无 Docker Socket，latexmk 生成示例 PDF |
| `./tests/s3.sh` | 通过，3 个合成文件 | 隔离 MinIO 与 Restic 用 Docker 原生临时卷存取合成项目、模拟配置和模拟压缩归档，执行 check、restore --verify 和逐文件比较。该测试不运行 MongoDB |
| `./tests/upstream.sh` | 源码校验通过 | 按 v6.3.4 原始源码应用补丁，三个文件通过 node --check。镜像整栈运行另验 |

## 2026-12-15 整栈复验记录

本次在 Mac 上建立临时 Ubuntu 24.04 ARM64 虚拟机，4 核、7 GiB 内存、17 GiB 虚拟磁盘。Docker Engine 29.10.2、Compose 5.8.1。大镜像需要额外下载时间，测试使用摘要一致的本地缓存和官方仓库。虚拟机没有主机目录挂载。应用只访问虚拟机内的 Docker，未接入共享 Mac 的 Docker Socket。没有公网编译服务。

1. 启动后 MongoDB 副本集主节点、Redis、editor、Caddy 均健康，初始化任务退出码 0。Caddy 的本机证书通过 CA 校验。选择 `./lab monitor` 后，Kuma 2.5.13 使用 SQLite，在本机完成初始化。选择[官方 2-slim 镜像](https://github.com/louislam/uptime-kuma/wiki/Docker-Tags)，四项探针不需要内置 Chromium 或 MariaDB。
2. 用 `./tests/project.sh --new-or-existing` 创建合成账号和论文，或复用上次测试记录。脚本调用上游 Web 内部模块，核对生成的 PDF 文件头，不发邮件。恢复后运行 `./tests/project.sh --restored`，缺少原项目时会失败。使用本次测试数据实测同一篇论文恢复后重新编译出 31,423 字节 PDF。三个网站下载示例也用同一 CLSI 单独编译通过。
3. 捕获运行中的同级容器，核实固定摘要、UID 33、无特权、断网、1 CPU、1 GiB、128 进程、无新增权限，挂载仅当前编译目录。两个长任务启动后各 60 秒收到终止信号并被删除。队列再接纳 8 项，新请求返回 503。等待任务可取消，超出 30 秒后排队请求返回 503。高负载下接口返回时间可能明显长于执行器超时。第一次超时重试遇到 Docker 删除中的旧容器，修正命名后用 1 秒上限连续验证三次超时后立即重试，均成功。
4. 在本地经 TLS 连接 MinIO，用 Restic 加密备份，先后两份快照均通过仓库检查。保留原数据另存，在同一临时机清空容器并使用空的部署目录恢复第一份快照，PDF 和密钥文件逐字节相同。逻辑归档另行导入断网空 MongoDB，恢复 90 条记录，失败 0 条，包含 1 用户、1 项目、1 文档。恢复的物理数据和 Redis AOF 随服务启动，之后重新编译成功。
5. HTTP、HTTPS 关键词、磁盘和最近备份四项在本地 Kuma 中均有成功心跳。恢复后缺少备份成功标记曾显示 down，再次完成备份后四项全部恢复 up。冷备期间编译服务会暂停，应安排维护窗口。

**仍待验收** 浏览器注册和双人邀请协作、跨账号数据隔离、Git、修订、SSO、真实模板兼容性、恶意负载防护、异机与真实 B2/S3 恢复、对外告警和公网证书。禁止通过关闭沙箱、移除回环绑定或放宽镜像校验来绕过失败。

## 版本依据

采用 [Ayakaleaf Pro v6.3.4 发布说明](https://github.com/ayaka-notes/ayakaleaf-pro/releases/tag/pro-v6.3.4)，源码提交 `71ca3ee8850cded7ba3a50a89f33075bfedfa4b0`。核对 [上游 Compose](https://github.com/ayaka-notes/ayakaleaf-pro/blob/pro-v6.3.4/docker-compose.yml)、[服务端配置](https://github.com/ayaka-notes/ayakaleaf-pro/blob/pro-v6.3.4/server-ce/config/settings.js)、[CLSI 配置](https://github.com/ayaka-notes/ayakaleaf-pro/blob/pro-v6.3.4/services/clsi/config/settings.defaults.cjs)、[容器执行器](https://github.com/ayaka-notes/ayakaleaf-pro/blob/pro-v6.3.4/services/clsi/app/js/DockerRunner.mjs) 和 [TeX 镜像测试参数](https://github.com/ayaka-notes/ayakaleaf-pro/blob/pro-v6.3.4/server-ce/test/toolkit/suites/sandboxed-compiles/variables.env)。上游通用 Compose 示例仍指向社区版镜像，本套件按该分支的发布说明选用 GHCR，Redis 选用 7.4，已在本地组合验证。镜像索引固定摘要仅保证选择可复现，升级须重新审阅补丁、许可证与安全公告。
