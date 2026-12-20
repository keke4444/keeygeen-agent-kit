// Native jobs remain owned by the exact dispatching Session. Read delegation is
// granted only through DSH's live parent capability and its durable child catalog.
export async function nativeReadOwners(ctx, agent) {
  if (!agent || ctx.agents.get(agent.id) !== agent) throw new Error('调用 Agent 已失效');
  const owners = [String(agent.id)];
  const seen = new Set(owners);
  let child = agent;
  while (child.session.header.origin === 'subagent' && child.session.header.parentSession) {
    const parentId = String(child.session.header.parentSession);
    if (seen.has(parentId)) throw new Error('子 Agent 血缘循环');
    const parent = ctx.agents.get(parentId);
    if (!parent || !ctx.agents.isOwnedBy(child.id, parent)) break;
    const service = ctx.get?.('subagents') || ctx.subagents;
    if (!service?.listChildren) break;
    const catalog = await service.listChildren(parent.id);
    if (!catalog.some(row => String(row.id) === String(child.id))) break;
    owners.push(parentId); seen.add(parentId); child = parent;
  }
  return owners;
}

export async function nativeReadOwner(ctx, runtime, agent, id) {
  const owners = await nativeReadOwners(ctx, agent);
  const record = runtime.state.runs[id];
  if (!record || !owners.includes(record.owner)) throw new Error('不存在或不属于当前会话及已授权祖先：' + id);
  return record.owner;
}
