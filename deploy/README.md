# PaperHarbor 本地部署实验

**状态为组件验证。决策门 A 尚未通过，禁止公网开放、真实用户试用和存储私人论文。** 等待名单达到 30–50 人或出现真实付款后，再考虑专用测试机。达到商业门槛仍需下方的技术验收。

## 门 A 后的候选启动流程

准备一台独占、可丢弃的 Linux 虚拟机，要求本机 Docker Engine、Compose v2、Bash、OpenSSL、curl。放在不含空格的绝对路径，例如 `/srv/ayaka/deploy`。在该目录执行以下命令。尚未在该环境完成全栈实测。

```sh
./lab up --after-gate-a
./lab monitor
./lab ps
```

第一条命令先检查环境，生成权限为 0600 的 `.env`，预拉摘要固定的 TeX 镜像并试编译，再构建和启动 Compose。入口为 [本机编辑器](https://localhost:8443)，监控为 [本机 Kuma](http://127.0.0.1:3001)。在远程 VM 上测试请通过本机端口转发访问。停止用 `./lab stop`，保留数据。自动生成的私钥、口令、真实数据均不得提交。脚本不能自行核实商业门槛或主机是否真的专用。

- 应用通过 Docker Socket 启动同级容器，获得接近宿主机管理员的控制权。新虚拟机不得持有其他项目、云凭证或个人数据。初次启动检查容器列表仅能排除部分误用。Mac 共享 Docker 上禁用整栈启动。参阅 [Docker Engine 安全说明](https://docs.docker.com/engine/security/)。
- MongoDB 单节点副本集 `overleaf`，数据库 `sharelatex`，持久化于 `state/mongo`。Redis AOF 位于 `state/redis`，参与实时编辑、历史队列与会话。编辑器的 `/var/lib/overleaf` 映射到 `state/editor`，包括文件、历史和编译目录。没有 PostgreSQL。Mongo 和 Redis 只接入内部网络，未配置多租户数据库认证或高可用，严禁单独映射端口。
- Caddy 仅发布 `127.0.0.1:8443`，使用本地 CA 自动签发证书，未申请公共证书。使用 `curl -4 --cacert state/lab-ca.crt https://localhost:8443/status` 验证，预期响应包含 `web is alive`。仅在受控客户端信任该实例的 CA 公钥，妥善保护 `state/caddy`。Kuma 控制台只开放环回地址。参阅 [Caddy 本地 HTTPS](https://caddyserver.com/docs/automatic-https#local-https)。
- 仅启用 DockerRunner，构建补丁校验上游三个文件的 SHA-256，出现差异就终止。移除命令执行器对本地编译的回退，限制为 TeX Live Basic 2026.1，固定镜像摘要。标准编译配置断网、1 CPU、1 GiB 内存、128 进程。上游还指定 `tex` 用户、丢弃全部能力和禁止新增权限。Basic 镜像可能缺少中文字体或特定论文模板依赖。
- 全部账户的编译执行时间目标为 60 秒。补丁限制传给上游的超时参数，计时由 DockerRunner 实施，下载、排队和回收另计。未实现 Solo 的 240 秒权益。每个 CLSI 进程允许 2 个执行中和 8 个 FIFO 等待任务，等待最多 30 秒。满载及过期触发上游的 TooManyCompileRequestsError，CLSI 将其映射至 503。停止请求移除对应的排队任务。队列仅覆盖 `doCompileWithLock`，不涵盖字数统计、SyncTeX 等辅助请求。禁止水平扩容后把单进程上限当成全局上限。
- 日常备份、恢复、告警和故障处置见 [值班手册](RUNBOOK.md)。手册中的调度和告警需要在专用测试环境配置，尚未启用。

## 本地复验

在本目录运行，依赖 Node.js 20+、Python 3 和 Docker。测试使用临时容器，不挂载 Docker Socket。首次运行可能需要拉取固定摘要的镜像。

| 命令 | 本次结果 | 检查范围 |
|---|---|---|
| `./tests/config.sh` | 通过 | Bash 语法、Compose 展开与端口及环境断言、Caddy 验证，2 项队列单测覆盖顺序、满载、重复、取消、过期与失败释放 |
| `./tests/edge.sh` | 通过 | Caddy 临时本地 CA 经 curl 校验，边缘探针 200，内部路径 404。未连接编辑器 |
| `./tests/tex.sh` | 通过 | ARM64 独立容器、非 root、断网、无 Docker Socket，latexmk 生成示例 PDF |
| `./tests/s3.sh` | 通过 | 隔离 MinIO 与 Restic 存取两个合成文件，check、restore --verify 和逐文件比较通过。Mac 绑定目录初测出现 I/O 错误，改用 Docker 原生临时卷通过 |
| `./tests/upstream.sh` | 源码校验通过 | 按 v6.3.4 原始源码应用补丁，三个文件通过 node --check。镜像整栈运行另验 |

本次共享 Mac 上，Mongo 与应用镜像的大层下载在等候超过 7 分钟后仍未完成，已停止本次拉取。应用未获得本机 Docker Socket，未启动全栈。

**未通过验收的项目** 含专用机整栈启动、编辑器注册和协作、真实 CLSI 同级容器权限及断网、超时回收、队列压力测试、跨项目隔离、磁盘容量与编译残留限制、真实数据库恢复、远程 S3/B2、Kuma 通知、公共证书和域名。没有生产配置或开放公网的命令。禁止在验证失败时关闭沙箱、放宽镜像校验或移除回环绑定。

## 版本依据

采用 [Ayakaleaf Pro v6.3.4 发布说明](https://github.com/ayaka-notes/ayakaleaf-pro/releases/tag/pro-v6.3.4)，源码提交 `71ca3ee8850cded7ba3a50a89f33075bfedfa4b0`。核对 [上游 Compose](https://github.com/ayaka-notes/ayakaleaf-pro/blob/pro-v6.3.4/docker-compose.yml)、[服务端配置](https://github.com/ayaka-notes/ayakaleaf-pro/blob/pro-v6.3.4/server-ce/config/settings.js)、[CLSI 配置](https://github.com/ayaka-notes/ayakaleaf-pro/blob/pro-v6.3.4/services/clsi/config/settings.defaults.cjs)、[容器执行器](https://github.com/ayaka-notes/ayakaleaf-pro/blob/pro-v6.3.4/services/clsi/app/js/DockerRunner.mjs) 和 [TeX 镜像测试参数](https://github.com/ayaka-notes/ayakaleaf-pro/blob/pro-v6.3.4/server-ce/test/toolkit/suites/sandboxed-compiles/variables.env)。上游通用 Compose 示例仍指向社区版镜像，本套件按该分支的发布说明选用 GHCR，Redis 选用 7.4，需联调兼容性。镜像索引固定摘要仅保证选择可复现，升级须重新审阅补丁、许可证与安全公告。
