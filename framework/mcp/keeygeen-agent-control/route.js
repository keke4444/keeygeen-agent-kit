export const LOCAL_PROVIDER = 'keeygeen-local-agent';
/** The pentest preset always keeps the real DSH model; local agents are
 * reached through the keeygeen_pentest MCP tools, never through routing. */
export function resolveExecutionRoute({ selected, engine, presetId, lastDshModel, defaultModel }) {
  const saved = selected.provider === LOCAL_PROVIDER
    ? (lastDshModel?.provider !== LOCAL_PROVIDER && lastDshModel || defaultModel)
    : selected;
  if (presetId === 'keeygeen-pentest') {
    return {
      route: selected.provider === LOCAL_PROVIDER ? { provider: saved.provider, model: saved.model } : selected,
      lastDshModel: { provider: saved.provider, model: saved.model },
      pentest: true,
    };
  }
  if (engine === 'local' && presetId === 'keeygeen-ctf') {
    return { route: { provider: LOCAL_PROVIDER, model: presetId }, lastDshModel: { provider: saved.provider, model: saved.model } };
  }
  return { route: selected.provider === LOCAL_PROVIDER ? { provider: saved.provider, model: saved.model } : selected, lastDshModel: { provider: saved.provider, model: saved.model } };
}
