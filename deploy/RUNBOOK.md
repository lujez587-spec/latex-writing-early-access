# 内测值班手册

仅限独占 Linux 虚拟机。本机回环以外的流量继续关闭。每次处置记录时间、版本、症状、受影响的测试项目、操作和复测结果。日志和终端输出发给别人前删除密钥、会话、邀请链接与论文内容。

## 首次联调与放行检查

1. 完成 [启动前检查](README.md)。`./lab ps` 中初始化任务应以 0 退出，数据库、Redis、编辑器和 Caddy 应健康。编辑器 status 只代表 Web 和 CLSI 应答。
2. 先在临时机运行 `./tests/project.sh --new-or-existing` 实际编译合成项目。编译期间用 `docker ps --filter name=project-` 找到属于该测试的工作容器，在主机上用 `docker inspect <容器ID>` 核对镜像摘要、运行用户 www-data（UID 33）、NetworkMode none、非特权、CapDrop ALL、no-new-privileges、CPU、内存、进程限制和挂载。只允许当前项目目录，不能出现其他项目、Docker Socket 或主应用密钥。另用两个测试账户做访问隔离检查。
3. 以受控负载验证 60 秒中止、超时容器回收、停止按钮和失败后可重新编译。用不同项目制造慢编译，核查两项运行、八项等待、第十一项被拒、30 秒排队超时、取消后下一项启动。记录 CLSI 与前端各自响应。不接受仅凭环境变量、单测或 HTTP 200 判定通过。
4. 在可丢弃环境验证编译服务无法连接 Docker 时编译失败，绝不能改用本地执行。检查字体、中文模板、协作、邀请、备份、恢复和告警。任一隔离项失败，停入口并保留现场。公网发布还需独立进行身份、网络、滥用与安全审查，另行授权。

## 监控

在 [Kuma](http://127.0.0.1:3001) 本地初始化管理员，设置强口令和二次验证。按 [可复用监控字段模板](ops/kuma-monitors.json) 逐项新建以下四个监控，配置通知接收人并由当班人执行一次已授权的测试通知。JSON 不含实例 ID、通知凭证或 Push 令牌，供界面对照和本地配置工具读取，无需覆盖 Kuma 数据库。

| 项目 | 建议配置 | 触发后 |
|---|---|---|
| 编辑器 HTTPS | HTTP Keyword，`https://editor.test/status`，关键字 `web is alive`，60 秒，重试 2 次，保留证书校验 | 查看 Caddy、editor、Mongo、Redis |
| 边缘探针 | HTTP，`https://editor.test/_edge`，预期 200，60 秒 | 检查证书、代理进程和 CA |
| 数据盘 | Push，间隔 120 秒，主机每分钟运行 `ops/disk` | 占用达 85% 上报 down，未收到心跳同样告警 |
| 最近成功备份 | Push，间隔 120 秒，每分钟运行 `ops/backup-age` | 最近备份流程失败、无成功记录、记录时间异常、已满 26 小时或缺少心跳时告警 |

`editor.test` 是 Compose 监控网络里的别名。Kuma 通过 `NODE_EXTRA_CA_CERTS` 读取本机 Caddy 的公开根证书。把数据盘和备份两个 Push URL 最后一段令牌分别写入 `ops/kuma.token` 与 `ops/kuma-backup.token`，保留末尾换行并将文件设为 0600。令牌不包含查询参数。手动执行 `./ops/disk` 与 `./ops/backup-age` 并从 Kuma 确认收到心跳。首次完整备份前，备份监控为 down。只检查 `state` 所在文件系统，Docker 数据盘如果分离还需独立监控。参考 `ops/schedule.cron.example`，替换路径后在专用 VM 安装调度。检查时区、可执行权限、任务退出状态和失败通知。镜像来源见 [Uptime Kuma](https://github.com/louislam/uptime-kuma)。

同机监控无法在整机断电时主动告警。公共服务前须补独立外部探针。备份心跳使用本机 `state/.backup-ok` 的修改时间和 `state/.backup-failed` 标记。前置检查、调度器或机器故障可能早于失败标记。仍需检查 cron 退出码及远端仓库，定期恢复演练。冷备前安排维护窗口，保留故障告警。

## 每日冷备到 S3 或 B2

1. 在专机准备 GNU timeout、gzip、flock，使用有 Docker 权限且能读取数据库文件属性的值班账户。准备独立私有桶和专用前缀。按 [Restic 的 S3 配置](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html#amazon-s3) 将 `ops/private.env.example` 复制为 `ops/private.env`，填入实际 HTTPS endpoint、区域、最小权限访问密钥与独立高熵仓库密码，文件模式 0600。凭证及仓库密码必须另外保存在带访问控制的离线位置。Docker 管理者可读取容器环境，试验只用可吊销的测试桶凭证，禁用真实生产密钥。
2. 只在新仓库首次执行 `./ops/snapshot init`。已有仓库先用 `./ops/snapshot snapshots` 查看。确保同一实例没有并行升级、运维或写入任务。
3. 在维护窗口确认没有正在编译的任务，执行 `./ops/snapshot backup`。脚本检查容器归属、健康状态、导出工具和仓库访问，随后停入口及编辑器，确认没有额外写入容器。使用 [mongodump](https://www.mongodb.com/docs/database-tools/mongodump/) 从 Mongo 取出 `sharelatex` 的压缩逻辑归档，检查 gzip 完整性后停止 Redis 与 Mongo，再检查退出码。逻辑归档与 editor、mongo、configdb、redis、应用 .env 同时写入一个加密快照。监控、Caddy CA、仓库密码不在其中。压缩归档临时存于权限 0700 的 `.tmp-backup.*`，需要预留空间并使用加密磁盘。脚本退出会清理临时文件，断电或被强制中止后需核对残留。
4. 导出命令限时 330 秒，Restic 上传、检查和恢复各限时 1800 秒。上传期间服务暂停。正常结束或出错时均尝试依次恢复数据库、编辑器和入口。恢复失败返回 70，立即检查 `./lab ps` 与日志，确认无残留备份任务且数据库已恢复后再按启动流程处理。只有上传、服务恢复和仓库检查全部通过才写入成功标记。核对命令退出码、快照 ID 与服务健康。退出失败时不要把可能生成的部分快照当作成功。
5. 通过演练后，按 `ops/schedule.cron.example` 每天 03:15 执行。脚本不会自动删除快照。根据存储预算、保留周期和隔离副本另定清理政策。快照恢复演练前不能承诺 RPO 或 RTO。

使用私有 CA 签发的 S3 端点时，把 PEM 格式的公开 CA 证书保存在 `ops/storage-ca.crt`，不要放入私钥。脚本会仅给 Restic 挂载只读证书。当前固定镜像的 `/sbin/my_init` 处理 SIGTERM 后可能返回 2。脚本只在无 OOM 和 Docker 错误、本次关站、文档和历史刷新、收尾日志齐全且无脚本失败时接受该状态。其他异常需要检查编辑器日志。

## 恢复到干净的测试机

1. 在另一台独占的同架构 Linux VM 取相同提交的部署目录，保持原绝对路径，确保没有现存 `state` 和 `.env`。从独立保管处恢复 `ops/private.env` 并设置 0600。不得直接覆盖故障机。
2. 运行 `./ops/snapshot snapshots`，按日期、主机、标签和备份退出记录选择完整快照。执行 `./ops/snapshot check` 和 `./ops/snapshot restore <快照ID>`。后者只写入新建的 `restore-<快照ID>`，目标已存在就停止，并执行文件校验。新版要求存在 `dump/sharelatex.archive.gz` 并通过 gzip 校验。旧快照若缺少归档，需按对应旧版本独立演练。
3. 由有权限的操作者保留文件属主，将该新目录内的 `state` 和 `secrets/lab.env` 分别放到空部署目录的 `state` 和 `.env`。核对路径和镜像摘要，限制 .env 模式为 0600。本地测试使用 `./lab up --isolated-local` 启动并校验副本集、Redis AOF 加载、项目数、测试账户、最近编辑、附件、历史和重新生成的 PDF。重新建立本地 CA 信任及监控。用 `./tests/project.sh --restored` 重新编译之前的合成样本。首份新备份通过后确认备份心跳回到 up。
4. 如果要验证逻辑归档，在另一套空白、同大版本的隔离 MongoDB 上用 [mongorestore](https://www.mongodb.com/docs/database-tools/mongorestore/) 的 `--archive --gzip --stopOnError` 参数从标准输入导入 `dump/sharelatex.archive.gz`。核对集合、项目和账户数。禁止将归档叠加导入已还原的物理数据库。
5. 记录恢复时间，逐项比较预设样本。出现不一致时停止本次演练并使用更早且可核验的快照。禁止未经批准切换流量。

## 故障处置

**编译挂起。** 检查 `docker compose logs --tail=150 editor` 及应用中的 CLSI 日志、Docker 资源、活跃的测试编译容器、队列和磁盘。先停单个测试项目的编译。出现越权挂载、网络异常或无法中止时立即执行 `docker compose stop caddy` 并隔离 VM。只在确认归属后处置相应容器。恢复后用小型项目和有时限的受控项目各复测一次。

**磁盘满。** 用 `df -h state`、`df -i state` 和 `docker system df` 区分块空间、inode 和容器层。占用达 85% 检查增长源，达 95% 或写入报错时停入口、通知当班人。优先扩盘或移走已核实可丢弃的实验输出。不得清空 Mongo、Redis、项目文件和历史，不运行全局 prune。检查数据库重启与写入、备份状态和告警恢复。

**证书即将过期或失效。** 先校准系统时间，使用 `openssl s_client -connect 127.0.0.1:8443 -servername localhost -CAfile state/lab-ca.crt -verify_return_error </dev/null` 验证信任链。检查 Caddy 日志、数据卷写权限和剩余空间。证书过期时保持入口关闭，修复后再检查新证书及 HTTPS 探针。不得跳过客户端校验或切回 HTTP。当前只涉及本地 CA，公共域名的 DNS 和 ACME 续期仍未配置。
