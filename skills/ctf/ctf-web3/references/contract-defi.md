# 合约与 DeFi 模式

按资产流和状态不变量检查，而不是逐项机械套漏洞名：

- 访问控制：初始化、owner/role、代理管理员、签名者、任意目标/任意 calldata、`delegatecall`。
- 重入：外部调用前后的状态更新、跨函数/跨合约/只读重入、回调标准。
- 会计：余额与内部账本差异、份额首次存款、捐赠、舍入方向、精度缩放、坏账和清算。
- 价格：单池现货、低流动性、过期数据、不同 decimals、TWAP 窗口和可操纵抵押品。
- 签名：nonce、deadline、chainId、verifyingContract、域分离、`ecrecover` 零地址和重放。
- 业务：状态机顺序、重复领取、批量调用、闪电贷组合、代币非标准返回值和手续费代币。
- EVM 细节：`tx.origin`、`selfdestruct`/强制转账、CREATE2、存储碰撞、未检查低级调用、短地址/ABI 解码边界。

最小复现应断言成功条件和关键余额变化。Foundry 示例流程：

```bash
forge test -vvvv
cast call CONTRACT 'FUNCTION' --rpc-url RPC
cast storage CONTRACT SLOT --rpc-url RPC
cast send CONTRACT 'FUNCTION' ARGS --private-key KEY --rpc-url RPC
```

闪电贷只是资金来源，不是根因；报告和解题路线应写清真正被破坏的不变量。
