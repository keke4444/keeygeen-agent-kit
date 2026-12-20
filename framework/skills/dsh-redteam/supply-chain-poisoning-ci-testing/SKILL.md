---
name: supply-chain-poisoning-ci-testing
description: This skill should be used when the user needs authorized software supply-chain security testing, dependency confusion analysis, package takeover review, CI/CD artifact poisoning assessment, GitHub Actions OIDC trusted publishing review, build provenance/SBOM/SLSA checks, or repository release pipeline abuse path mapping.
metadata:
  risk: offensive
  source: ldsk-92-plus
  author: ldsk
  tags:
    - security
    - supply-chain
    - ci-cd
    - dependency-confusion
    - artifact-poisoning
    - oidc
---

# 供应链投毒与 CI/CD 安全测试

目标：在授权代码仓库、包管理、CI/CD、制品库、发布流程中，识别 dependency confusion、包接管、构建脚本投毒、artifact poisoning、OIDC trusted publishing 误配置、制品签名与 provenance 缺失等供应链风险。

## 0. 使用边界

- 仅用于授权仓库、内部制品库、公开靶场、代码级审计。
- 不向公共 npm/PyPI/Maven/NuGet/Gem 仓库发布真实占名包，除非授权和平台规则明确允许。
- 不投毒生产制品；PoC 使用私有测试包、测试 registry、测试分支、测试 release。
- secrets、tokens、package names、internal registry URL 必须脱敏。

## 1. 入口点

- 依赖文件：package.json、package-lock、pnpm-lock、yarn.lock、requirements、poetry.lock、Pipfile、pom.xml、build.gradle、go.mod、Cargo.toml、Gemfile、NuGet config。
- Registry：npm/PyPI/Maven/NuGet/GitHub Packages/Artifact Registry/私有 Nexus/Artifactory。
- CI/CD：GitHub Actions、GitLab CI、Azure DevOps、Jenkins、CircleCI、Buildkite、Cloud Build。
- 发布：release workflow、tag trigger、trusted publishing、OIDC federation、artifact upload/download、cache、SBOM、signature、provenance。
- 仓库权限：branch protection、CODEOWNERS、workflow permissions、pull_request_target、maintainer rights。

## 2. 最小流程

1. **范围确认**：确认仓库、registry、CI、制品库、测试分支、禁止发布范围。
2. **依赖解析链**：识别私有包命名、scope、registry 映射、fallback、lockfile 完整性。
3. **依赖混淆分析**：检查私有包是否可能被公网同名高版本抢占，registry 优先级是否错误。
4. **包接管分析**：检查 abandoned package、maintainer 过多、2FA、token、namespace ownership、typosquatting。
5. **构建脚本风险**：审查 install/postinstall、setup.py、build.rs、Gradle/Maven plugin、GitHub Action third-party action。
6. **CI artifact poisoning**：检查 untrusted PR artifact、cache restore、workflow_run、pull_request_target、download-artifact 信任边界。
7. **OIDC / trusted publishing**：检查 subject、audience、environment、tag/branch 绑定和云/registry trust policy。
8. **证据收束**：用测试包/测试 artifact/静态路径证明风险，不污染生产发布。

## 3. 重点测试矩阵

| 方向 | 检查点 | 风险判断 |
| --- | --- | --- |
| Dependency confusion | 私有包无 scope、registry fallback、公网同名包 | 构建安装攻击者包 |
| Typosquatting | 相似包名、内部文档拼写、自动补全 | 开发者误装恶意包 |
| Package takeover | 过期 maintainer、弱 2FA、可认领 namespace | 接管合法依赖发布权 |
| Install scripts | postinstall/setup.py/build.rs/plugin | 安装阶段执行恶意代码 |
| Action pinning | `uses: owner/action@main`、未 pin SHA | 第三方 action 被替换 |
| pull_request_target | 未信任代码 checkout / script run | 外部 PR 读写 token/secrets |
| Artifact poisoning | PR 上传 artifact 被 release workflow 下载 | 未信任构建产物进入发布 |
| Cache poisoning | key 可控、restore-keys 过宽 | 恶意依赖/二进制复用 |
| OIDC trust | subject/audience 过宽、tag/branch 未限制 | 任意 workflow 换云/registry token |
| Provenance | 无签名/SBOM/SLSA attestation | 无法验证构建来源 |

## 4. 验证步骤 / PoC

- Dependency confusion：在私有测试 registry 或离线解析器中证明 registry 优先级；不抢注生产公网包名。
- Artifact poisoning：构造测试 workflow，证明 untrusted artifact 可被 trusted workflow 下载使用；不替换生产 release。
- OIDC：只解析 token claims 和 trust policy 匹配条件；如需换 token，使用测试环境和最小权限。
- Action pinning：列出未 pin SHA 的 third-party actions 和对应维护风险。
- Cache poisoning：用测试 key 证明 cache 可跨信任边界恢复，不污染主分支缓存。
- 发布链：记录 tag/branch/environment/approval/provenance 是否形成可信链。

## 5. 影响评估

- 开发者级：误装恶意包、postinstall 执行、凭据泄露。
- CI 级：构建 runner 执行恶意代码、读取 token/secrets、污染 cache/artifact。
- 发布级：恶意制品进入 release、镜像、包仓库、客户环境。
- 云权限：OIDC trust 过宽导致 CI workflow 获取云账号权限。
- 持久化：接管 package/action/namespace 后长期投毒。

## 6. 防御建议 / 修复方案

- 私有包使用唯一 scope / namespace；registry 映射显式绑定，禁用公网 fallback。
- lockfile 强制提交，启用 integrity 校验和可信 registry policy。
- 生产依赖禁用或审计 install scripts；构建环境隔离和最小 token。
- 第三方 GitHub Actions pin 到 commit SHA，定期审查维护者和权限。
- 避免在 `pull_request_target` 中 checkout / 执行未信任代码。
- artifact/cache 按信任边界隔离，trusted workflow 不消费 untrusted PR artifact。
- OIDC subject/audience 精确绑定 org/repo/branch/tag/environment/workflow，云侧最小权限。
- 启用 branch protection、CODEOWNERS、required reviews、environment approval。
- 生成 SBOM、签名制品、SLSA provenance / attestations，发布前验证来源。
- 对 package publish、workflow permission change、OIDC trust policy change 配置告警。
