# 当前交付和验收状态

记录日期：2026-12-15。

- 阶段 0 静态页面已在 [Cloudflare Pages](https://latex-writing-early-access.pages.dev/) 发布。PaperHarbor 是暂定名；域名尚未确定。它是需求验证页，不是可用的编辑器。
- 这次对公网首页执行的 Lighthouse 12 移动端模拟测试：Performance 95，SEO 100，Accessibility 100，LCP 1.9 秒，CLS 0。结果是单次测试，不代表所有网络与设备。
- 候补表单、Umami、Stripe 均未连接。页面显式关闭报名与付款。模拟表单回执和四种事件已在本地验证，不能据此证明第三方实际接收。未统计到有效候补或真实付款，不能据此判定决策门 A 达标。
- 部署套件通过隔离的组件测试；完整 Ayakaleaf 服务、真实项目、远程备份、完整恢复和沙箱隔离尚未验收。当前只供专用隔离环境验证，禁止公网开放。详细边界见 `../deploy/README.md`。
- 后续接通名单、事件统计和收款时，应先设置联系与隐私信息，确认早鸟交付与退款条件，并完成真实端到端验收；再开始计算 28 天观察期。正式域名确定后配置 canonical 与 Search Console。
