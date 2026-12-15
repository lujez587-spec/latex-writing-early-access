# LaTeX 协作产品市场核验

核验日期 2026-12-15。价格采用各官方公开页面当日显示的美元或欧元口径。供应商文档能证明其公开计划、许可条款和功能声明，客户意愿和实际部署表现需要用本项目数据验证。

## Overleaf 云端与自托管

| 产品 | 月付 | 年付总额 | 公开配置 |
| --- | ---: | ---: | --- |
| Overleaf Free（云端） | $0 | $0 | 每项目 1 位受邀协作者，基础编译时限，无限项目 |
| Overleaf Student（云端） | $13 | $98 | 需验证在读学生身份，每项目 10 位受邀协作者，编译时限为基础档的 24 倍 |
| Overleaf Standard（云端） | $25 | $199 | 每项目 10 位受邀协作者，编译时限为基础档的 24 倍 |
| Overleaf Pro（云端） | $45 | $399 | 每项目无限协作者，编译时限为基础档的 24 倍 |
| Overleaf Organizations | 联系销售 | 联系销售 | 面向 20+ 用户的学术、政府和企业计划，可选择本地部署 |
| Overleaf Server Pro（自托管） | 联系销售 | 联系销售 | 独立商业许可，官网企业页未公示单价或最低合同金额 |

云端以官方列出的年付总额为准。Server Pro 按合同席位管理，官方标准许可覆盖一套生产环境和一套非生产或沙盒环境。机构成本要以供应商针对席位、支持和部署要求的报价为准。 [Overleaf 云端价格](https://www.overleaf.com/user/subscription/plans?plan=individual) · [Overleaf 企业方案](https://www.overleaf.com/for/enterprises) · [Server Pro 席位及许可说明](https://docs.overleaf.com/on-premises/user-and-project-management/understanding-license-usage)

Overleaf 的帮助文档将免费与付费编译上限列为 10 秒和 240 秒，与定价页的 24 倍相符。Student 协作者数在帮助文档为 6 人，在这次核验的官方定价页为 10 人。表格采用当前售卖页面，实际购买时应按账号地区和结账页核对。 [Overleaf 计划限制](https://docs.overleaf.com/getting-started/free-and-premium-plans/plan-limits) · [Overleaf Student 定价](https://www.overleaf.com/user/subscription/plans?period=annual&plan=student)

| 自托管方案 | 许可及能力 | 对项目的含义 |
| --- | --- | --- |
| Overleaf Community Edition（CE） | 官方开源仓库为 AGPL-3.0。提供在线 LaTeX 编辑、实时协作和完整项目历史。官方将评论、实时修订、私有模板管理、Git 集成和编译沙箱列在 Server Pro。 | 官方限定 CE 用于所有用户都可信的环境。邮件白名单与邀请制只控制谁能注册，来自 waitlist 的外部稿件仍需实际编译隔离。 [官方仓库](https://github.com/overleaf/overleaf) · [CE 许可证](https://github.com/overleaf/overleaf/blob/main/LICENSE) · [CE 与 Server Pro 功能对照](https://docs.overleaf.com/on-premises/welcome/server-pro-vs.-community-edition) |
| Overleaf Server Pro | Overleaf 的商业产品。官方列有 LDAP/SAML2 SSO、评论、修订、Git、模板、管理工具、沙箱编译和优化的 TeX Live。 | 私有部署比较基准。正式比较需依据报价、席位和支持范围。 [官方部署简介](https://docs.overleaf.com/on-premises/installation/introduction) · [CE 与 Server Pro 功能对照](https://docs.overleaf.com/on-premises/welcome/server-pro-vs.-community-edition) |
| Ayakaleaf Pro | 独立社区项目，仓库为 AGPL-3.0。维护方列出评论和修订、项目历史、LDAP/SAML/OAuth 2.0 SSO、Git 及多平台同步、Zotero/Mendeley、编译沙箱和管理面板。 | 上述为维护方功能声明。选定部署版本后实测，尤其是项目隔离、编辑器与编译稳定性、必要集成、升级和恢复。商业托管计划应以实际交付能力描述。 [Ayakaleaf 仓库](https://github.com/ayaka-notes/ayakaleaf-pro) · [Ayakaleaf 许可证](https://github.com/ayaka-notes/ayakaleaf-pro/blob/server-pro/LICENSE) · [维护方文档](https://ayakaleaf-pro.ayaka.space/) |

采用开源引擎前须核对锁定版本、容器镜像、依赖和品牌素材权利。AGPL-3.0 第 13 条要求，在修改程序并通过网络供远程用户使用时，显著提供该版本对应源代码的免费获取方式。向实验室交付镜像或二进制时，同时核对许可证的分发条款、随附声明和对应源码获取方式。付费部署、运维和支持的合同范围单独定义。产品使用自身名称和标识，Overleaf 用于指称被比较的产品。 [CE 许可证](https://github.com/overleaf/overleaf/blob/main/LICENSE) · [Ayakaleaf 许可证](https://github.com/ayaka-notes/ayakaleaf-pro/blob/server-pro/LICENSE) · [Overleaf 条款](https://www.overleaf.com/legal)

## 其他竞争选项

| 产品 | 官方资料中的公开方案 | 对验证的影响 |
| --- | --- | --- |
| Papeeria | Epsilon 免费，每项目无限协作者、一个活跃私有项目。Delta 从 $5/月起。 [Papeeria 定价](https://www.papeeria.com/about/pricing) | 低价协作已有直接替代。验证项目限制、迁移和编译体验这类具体差异。 |
| LetX | 免费档无限协作者、每日 40 次编译、单次最长 2 分钟。Pro $18/月或 $180/年，Team $15/席位/月或 $150/席位/年。 [LetX 定价](https://letx.app/pricing/) | 免费协作和较长编译已能同时满足一部分人。访谈记录需求来自价格、工作流还是部署位置。 |
| inscrive.io | 云端免费档包含无限协作者和审阅者、10 个自有活跃项目和 60 秒编译。Pro €7/月或 €70/年，提供 480 秒编译。供应商称在欧盟存储和编译。 [inscrive.io 定价](https://inscrive.io/pricing) | 直接挑战基础托管档的协作差异，亦有相近的付费价位。 |
| CoCalc | 提供实时 LaTeX 协作和计算工作区。Hosted Basic $8/月，年付折合 $6/月。 [LaTeX 编辑器](https://cocalc.ai/features/latex-editor) · [CoCalc 定价](https://cocalc.ai/pricing) | 适合同时重视计算环境的用户，迁移意愿需围绕论文中的真实任务验证。 |
| Typst Web App | Free $0，Pro $7.99/月，Teams $19.99/席位/月起，On-Premises 按需报价。使用 Typst 排版语言，可将已有 LaTeX 文件转换为 Typst 项目。 [Typst 定价](https://typst.app/pricing/) · [Typst Web App](https://typst.app/docs/web-app/) | 属于相邻替代方案。依赖 `.tex` 交稿或已有模板的实验室需要检验迁移成本和交付要求。 |
| Aldine | AGPL-3.0 免费自托管，维护方公开实时编辑、每项目 Git 仓库、分支、修订建议和 Zotero。 [项目官网](https://aldine.dev/) · [代码仓库](https://github.com/trahloff/Aldine) | 对已有 Git 工作流的实验室，可与 Ayakaleaf 用同一项目比较。 |
| TeXlyre | AGPL-3.0。维护方列出浏览器内编译、实时协作和离线编辑。 [项目仓库](https://github.com/texlyre/texlyre) | 用目标模板实测浏览器编译兼容性和实验室协作流程。 |
| LaTeX.to | 官方提供免费免登录的浏览器 LaTeX 编译及 PDF、图片转换。 [产品页](https://latex.to/) | 可满足一次性编译需求，论文团队是否需要持续协作仍要观察。 |

最直接的需求测试是让用户用非敏感的原有项目完成导入、编译和协作，记录遇到的障碍及他们愿意付费解决的任务。Overleaf 官方支持导出项目源码 ZIP，通常需另外保存 PDF。评估迁移时实测项目结构、字体、图片、参考文献和编译器版本。 [Overleaf 项目下载](https://docs.overleaf.com/managing-projects-and-files/downloading-a-project)

## Hetzner 阶段 1 预算

原目标为 Hetzner VPS 约 €20–40/月、8 核和 32 GB、CPU 优先。官方 2026-06-15 调价表中，德国及芬兰的独享 CCX33 为 8 vCPU、32 GB，€138.49/月，未含 VAT 或 IPv4。同期低价共享 CX53 为 16 vCPU、32 GB，€29.49/月，亦未含 VAT 或 IPv4。核验时官网产品页两款均显示暂不可用。该预算仍是采购假设。进入阶段 1 后再确认现价与库存，合计备份、存储、网络费用并测并发编译，按排队时间、编译耗时和实际资源占用选型。 [Hetzner 官方调价](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/) · [CX53 规格](https://www.hetzner.com/cloud/cost-optimized/) · [CCX33 规格](https://www.hetzner.com/cloud/general-purpose/) · [IPv4 与备份计费](https://docs.hetzner.com/cloud/billing/faq/) · [Overleaf 硬件需求](https://docs.overleaf.com/on-premises/getting-started/requirements/hardware-requirements)

## 主张与证据置信度

| 主张 | 当前证据 | 置信度 |
| --- | --- | --- |
| Overleaf 有免费和付费云端计划，Server Pro 单独询价 | 官方定价、企业方案和官方许可说明 | 高，价格限核验日期 |
| CE 和 Ayakaleaf 上游仓库发布 AGPL-3.0 许可 | 两个仓库的 LICENSE 原文 | 高，实际发行物及商标另核 |
| Ayakaleaf 提供所列功能 | 维护方仓库与文档一致 | 中，待所选版本验收 |
| €20–40/月能立即租到约 8 核、32 GB 且满足负载 | 公开清单的规格、价格和供货状态未同时满足目标 | 低，待可购型号及负载验证 |
| 研究生、研究员愿为更顺畅的现有 LaTeX 工作流付费 | 竞品证明存在付费方案。项目还需名单、预售或内测反馈 | 未验证 |
| 实验室愿接受 €500–800/年、自有服务器部署 | 项目报价假设。需采购人、预算、实施窗口和书面意向 | 未验证 |
