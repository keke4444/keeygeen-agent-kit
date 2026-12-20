---
name: container-runtime-escape-testing
description: This skill should be used when the user needs authorized container, Docker, containerd, Kubernetes runtime security testing, container escape path analysis, privileged pod and hostPath review, Linux capabilities assessment, namespace/cgroup/seccomp/AppArmor bypass risk review, or cloud-native runtime hardening evidence.
metadata:
  risk: offensive
  source: ldsk-92-plus
  author: ldsk
  tags:
    - security
    - containers
    - kubernetes
    - docker
    - runtime-security
    - privilege-escalation
---

# 容器运行时与逃逸路径安全测试

目标：在授权 Docker / containerd / Kubernetes / 云原生靶场或内部环境中，识别容器配置、运行时权限、宿主机挂载、Linux capability、namespace、cgroup、seccomp/AppArmor/SELinux、节点身份与云 metadata 的逃逸或横向风险。

## 0. 使用边界

- 仅用于授权集群、靶场、本地实验环境或代码级 YAML/Helm/Kustomize 审计。
- 生产集群优先做配置审计和路径证明；不在生产节点执行逃逸 PoC、内核利用或破坏性命令。
- 不读取宿主机真实敏感文件；如需证明 hostPath 风险，使用测试文件或元数据。
- 区分“配置可导致逃逸路径”和“已成功逃逸”，报告只写已验证能力。

## 1. 入口点

- Pod securityContext：privileged、allowPrivilegeEscalation、runAsRoot、capabilities、seccompProfile、AppArmor、SELinux。
- Volume：hostPath、emptyDir、projected token、docker.sock、containerd.sock、proc/sys/dev 挂载。
- Namespace：hostPID、hostNetwork、hostIPC、shareProcessNamespace。
- Runtime：Docker、containerd、CRI-O、runc、gVisor、Kata、Windows containers。
- K8s 权限：create pod、exec、attach、ephemeralcontainers、pods/portforward、nodes/proxy、secrets get/list。
- 云权限：node service account、IRSA / Workload Identity、metadata endpoint、registry pull/push。

## 2. 最小流程

1. **范围确认**：确认集群/namespace/node 范围、允许验证动作、禁止节点操作。
2. **配置基线**：收集 Pod/Deployment/DaemonSet/Job securityContext、volumes、serviceAccount、RBAC。
3. **运行时识别**：确认 runtime、内核版本、cgroup v1/v2、LSM、seccomp、rootless、节点 OS。
4. **权限矩阵**：判断当前主体能否创建/修改 Pod、挂载 hostPath、设置 privileged、使用高危 capability。
5. **逃逸路径判断**：按 docker.sock、privileged、hostPath、capabilities、host namespace、runtime CVE、metadata token 分类。
6. **最小证明**：优先证明配置和权限条件；实验环境可执行无害 PoC，生产环境不落地逃逸。
7. **影响归因**：明确影响到宿主机读写、节点凭据、集群 secret、云 IAM、镜像仓库或横向移动。

## 3. 重点测试矩阵

| 路径 | 触发条件 | 风险 |
| --- | --- | --- |
| privileged pod | `privileged: true` + root | 宿主设备访问、挂载、内核接口滥用 |
| hostPath | `/`, `/var/run`, `/etc`, `/proc`, `/sys`, kubelet path | 宿主文件读写、凭据访问 |
| docker.sock/containerd.sock | socket 挂载可写 | 创建宿主挂载容器，接管节点 |
| capabilities | SYS_ADMIN、SYS_PTRACE、NET_ADMIN、DAC_READ_SEARCH | mount、调试、网络、文件权限绕过 |
| host namespaces | hostPID/hostNetwork/hostIPC | 进程、网络、IPC 侧信道和横向 |
| service account token | automount + RBAC 过宽 | 读取 secret、创建 pod、提权 |
| ephemeral containers | update/ephemeralcontainers 权限 | 注入调试容器，访问目标 Pod namespace |
| metadata access | 节点/工作负载身份可达 | 云凭据获取与云横向 |
| image supply chain | mutable tag、未签名镜像、registry push | 工作负载投毒 |

## 4. 验证步骤 / PoC

- YAML 审计：标注高危字段和对应逃逸条件。
- RBAC 审计：判断当前用户/SA 是否能创建带高危字段的 Pod。
- 生产环境：只提交 dry-run manifest 或策略评估结果，不实际创建 privileged/hostPath Pod。
- 靶场环境：可创建无害测试 Pod，证明能访问测试 hostPath 或 runtime socket，不读取真实敏感文件。
- 云 metadata：只证明 token endpoint 可达性和身份摘要，不扩大云权限。
- runtime CVE：只记录版本和可触发前置条件；生产不运行 exploit。

## 5. 影响评估

- Pod 级：容器内提权、绕过只读文件系统、访问同 Pod/namespace 资源。
- Node 级：宿主机文件读写、进程访问、runtime socket 控制、kubelet 凭据。
- Cluster 级：读取 secret、创建高权限 Pod、接管 namespace / node。
- Cloud 级：获取节点或工作负载云身份，访问云资源。
- Supply chain：镜像替换、registry 投毒、工作负载持久化。

## 6. 防御建议 / 修复方案

- 执行 Pod Security Standards：restricted 默认，baseline 例外审批。
- 禁止 privileged、hostPath、host namespaces、dangerous capabilities；必要例外按 namespace / workload allowlist。
- 默认 `allowPrivilegeEscalation: false`、drop all capabilities、readOnlyRootFilesystem、runAsNonRoot。
- 启用 seccomp RuntimeDefault，配置 AppArmor/SELinux，避免 unconfined。
- 禁止挂载 docker/containerd socket；节点运维能力与业务 Pod 隔离。
- RBAC 最小权限，限制 create pod、update ephemeralcontainers、secrets get/list、nodes/proxy。
- 使用 admission controller / policy-as-code 拦截高危字段。
- 限制 metadata 访问，使用工作负载身份最小权限，启用网络策略和 IMDS 防护。
- 镜像签名、固定 digest、registry 权限分离、运行时检测和异常 exec/privileged 告警。
