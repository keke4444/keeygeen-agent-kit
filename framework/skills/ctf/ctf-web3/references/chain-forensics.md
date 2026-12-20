# 链上状态与交易取证

1. 确认链 ID、区块范围、合约创建交易、实现地址和代理类型。
2. 读取交易 input、receipt、logs、internal calls 和状态差异；事件是线索，不保证真实状态完整。
3. 代理合约先定位 implementation/admin/beacon 槽，再按实现 ABI 解码调用和存储。
4. 对未知字节码用 selector、事件签名、反编译和动态 trace 交叉恢复接口。
5. 追踪资产时同时记录原生币、ERC20、LP/份额、债务与跨合约内部账本。

常用命令：

```bash
cast chain-id --rpc-url RPC
cast code CONTRACT --rpc-url RPC
cast tx TX_HASH --rpc-url RPC
cast receipt TX_HASH --rpc-url RPC
cast run TX_HASH --rpc-url RPC
```

如果题目要求地址、区块、交易哈希、事件参数或攻击者收益，直接从已验证交易链提取并按 flag 格式组合，不继续做完整协议报告。
