window.__ModuleLoader__.load({
  id: '@keeygeen/dsh-local-agent-control',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'keeygeen-agent-control';
    const supported = new Set(['keeygeen-ctf', 'pentestgpt', 'pentestagent', 'keeygeen-duo', 'keeygeen-trio']);
    const groupPresets = new Set(['keeygeen-duo', 'keeygeen-trio']);
    const activeStatuses = new Set(['pending', 'queued', 'submitting', 'submitted', 'awaiting-registration', 'starting', 'running', 'in_progress', 'stopping', 'stop-requested', 'waiting', 'waiting_approval', 'awaiting_approval', 'approval_pending', 'pending_approval']);
    const zh = {
      groupPrompt: '附加要求', groupPromptHelp: '组合模式的执行方式由预设固定；各本地 Agent 使用自己的模型配置。本页仅保存附加要求，不修改模型名称、提供商或凭证。', fixedEngine: '固定执行方式', groupHealth: '成员后端健康', groupTitle: '多 Agent 任务监控', duoPolicy: '二合一：DSH 负责规划和分配任务，PentestGPT 与 PentestAgent 负责执行；在对话中给出目标，由 DSH 分配具体任务。', trioPolicy: '三合一：将原始目标交给 KeeYGeeN CTF Agent、PentestGPT 和 PentestAgent，各后端自行规划和执行；DSH 只展示状态与结果，不拆分或改写任务。', planner: '规划与分工', dshPlanner: '由 DSH 规划分配', backendPlanner: '各 Agent 自主规划；DSH 仅监控', members: '执行成员', noRuns: '尚未收到后端任务回执。在对话中发送目标开始。', stopMember: '停止此任务', stopAll: '停止全部本地任务', memberBackend: '执行后端', mission: '所属任务组', observedAt: '最近观察时间', stopRequested: '已发送停止请求，等待后端终态', stopConfirmed: '后端已确认终止', memberFailure: '后端操作失败', settledErrors: '任务已结束，存在失败项', submissionUnknown: '提交结果未知，请核查后端，避免重复提交', toolSearch: '搜索工具名称或路径', toolsCount: '已检测工具', chatOnly: '任务直接在对话输入框发送，此处只管理执行配置和状态。', tab: 'Agent 控制', loadTools: '刷新 Kali 工具清单', saveFirst: '请先保存上方配置，再提交本地任务。', title: 'Agent 执行控制', subtitle: '当前会话的执行引擎、模型和本地任务状态', loading: '正在读取会话配置…', refresh: '刷新状态', health: '检查连接', save: '保存配置', saving: '处理中…', preset: '当前预设', engine: '执行引擎', dsh: 'DSH Agent', local: '本地 Agent', localUnavailable: '本地后端未接入', unsupported: '此面板适用于 KeeYGeeN CTF Agent、PentestGPT、PentestAgent，以及二合一和三合一预设。请在新会话中选择对应预设。', engineHelp: 'DSH 模式使用 DSH 的模型与工具；本地模式由对应后端执行任务。', backend: '本地后端', connected: '可用', unavailable: '不可用', modelMode: '模型来源', backendModel: '后端配置', dshModel: '跟随 DSH 模型名称', model: '模型名称', modelPlaceholder: '留空使用后端默认模型', modelHelp: '跟随 DSH 只传递模型名称，不传递 API 密钥。后端必须自行配置该模型所需的提供商和凭证。', prompt: '会话 Prompt', promptPlaceholder: '可选：为本地任务补充执行要求', promptHelp: '配置是否生效以 Host 和后端的返回结果为准。', tools: 'Kali 已安装工具', toolsHelp: '直接读取 Docker 内 Kali 的 PATH 和 Agent 虚拟环境中的可执行文件。已安装不代表当前 Agent 已接入或实际运行验证；工具调用仍由所选执行引擎负责。', noTools: '点击刷新读取容器内实际安装的工具。', taskTitle: '提交本地任务', taskHelp: '此处提交会创建真实后端任务；普通 DSH 对话仍在“对话”页查看。', name: '任务名称', description: '任务描述', url: '目标 URL（可选）', category: '题目类别', start: '提交本地任务', stop: '停止任务', stopHelp: '停止操作等待后端响应；只有收到确认后才更新状态。', status: '任务状态', idle: '空闲', taskId: '任务 ID', stage: '当前阶段', summary: '最近结果', error: '错误', guidance: '查看使用说明', notice: '说明', runningLock: '任务运行期间锁定执行配置，避免任务中途切换引擎。', approval: '此后端要求人工批准。若任务进入待批准状态，请在后端完成批准；本面板不会绕过审批。', pendingApproval: '待人工批准', saved: '配置已保存', nameRequired: '请填写任务名称和任务描述。', stale: '读取失败，显示的是上次已知状态。', notLocal: '选择本地 Agent 并保存配置后，可以在这里提交任务。', running: '运行中', queued: '排队中', starting: '启动中', stopping: '停止请求处理中', stopped: '已停止', completed: '已完成', failed: '失败', cancelled: '已取消', unknown: '未知', readonly: '当前接入不支持覆盖此项。'
    };
    const en = {
      groupPrompt: 'Additional requirements', groupPromptHelp: 'The preset fixes the execution policy. Each local Agent owns its model settings. This page saves additional requirements only; it does not change model names, providers or credentials.', fixedEngine: 'Fixed execution policy', groupHealth: 'Member backend health', groupTitle: 'Multi-Agent task monitor', duoPolicy: 'Two in one: DSH plans and assigns work; PentestGPT and PentestAgent execute. Send the goal in Chat and DSH will assign concrete tasks.', trioPolicy: 'Three in one: KeeYGeeN CTF Agent, PentestGPT and PentestAgent receive the original goal and independently plan and execute. DSH observes status and results without decomposing or rewriting the task.', planner: 'Planning and assignment', dshPlanner: 'DSH plans and dispatches', backendPlanner: 'Agents plan independently; DSH monitors only', members: 'Executing members', noRuns: 'No backend task receipt yet. Send a goal in Chat to start.', stopMember: 'Stop this task', stopAll: 'Stop all local tasks', memberBackend: 'Backend', mission: 'Mission group', observedAt: 'Last observed', stopRequested: 'Stop requested; waiting for a backend terminal state', stopConfirmed: 'Backend confirmed termination', memberFailure: 'Backend operation failed', settledErrors: 'Settled with errors', submissionUnknown: 'Submission outcome unknown; check the backend before retrying', toolSearch: 'Search tool name or path', toolsCount: 'Detected tools', chatOnly: 'Send tasks in Chat. This panel manages execution settings and status only.', tab: 'Agent control', saveFirst: 'Save settings above before submitting a local task.', loadTools: 'Refresh Kali tools', title: 'Agent execution control', subtitle: 'Execution engine, model and local task status for this session', loading: 'Reading session settings…', refresh: 'Refresh status', health: 'Check connection', save: 'Save settings', saving: 'Working…', preset: 'Preset', engine: 'Execution engine', dsh: 'DSH Agent', local: 'Local Agent', localUnavailable: 'Local backend is not connected', unsupported: 'This panel supports KeeYGeeN CTF Agent, PentestGPT, PentestAgent, and the two-in-one and three-in-one presets. Select one of these presets in a new session.', engineHelp: 'DSH mode uses DSH models and tools; local mode delegates execution to the corresponding backend.', backend: 'Local backend', connected: 'Available', unavailable: 'Unavailable', modelMode: 'Model source', backendModel: 'Backend settings', dshModel: 'Follow DSH model name', model: 'Model name', modelPlaceholder: 'Leave empty to use the backend default', modelHelp: 'Following DSH passes the model name only, never API keys. The backend must configure its own provider and credentials for that model.', prompt: 'Session prompt', promptPlaceholder: 'Optional requirements for local execution', promptHelp: 'Host and backend responses determine whether settings are accepted.', tools: 'Installed Kali tools', toolsHelp: 'Read actual executables from the Kali container PATH and Agent virtual environments. Installed does not mean connected to this Agent or tested by execution. The selected engine owns tool execution.', noTools: 'Refresh to read tools installed inside the container.', taskTitle: 'Submit local task', taskHelp: 'Submitting here creates a real backend task. View normal DSH messages on the Chat tab.', name: 'Task name', description: 'Task description', url: 'Target URL (optional)', category: 'Challenge category', start: 'Submit local task', stop: 'Stop task', stopHelp: 'Stopping waits for the backend response. Status changes only after acknowledgement.', status: 'Task status', idle: 'Idle', taskId: 'Task ID', stage: 'Current stage', summary: 'Latest result', error: 'Error', guidance: 'Usage guidance', notice: 'Information', runningLock: 'Execution settings are locked while a task is active to avoid changing engines mid-task.', approval: 'This backend requires human approval. Complete approval in the backend if requested; this panel never bypasses it.', pendingApproval: 'Awaiting human approval', saved: 'Settings saved', nameRequired: 'Enter a task name and description.', stale: 'Refresh failed; showing the last known state.', notLocal: 'Select Local Agent and save settings before submitting a task here.', running: 'Running', queued: 'Queued', starting: 'Starting', stopping: 'Stop requested', stopped: 'Stopped', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled', unknown: 'Unknown', readonly: 'This integration does not support overriding this field.'
    };
    Object.assign(zh, { sharedModelTitle: '本地 Agent 统一模型配置', sharedModelHelp: '这套模型配置由 KeeYGeeN CTF Agent、PentestGPT 和 PentestAgent 三个后端共用，保存影响后续新任务，已有任务保持原配置。具体支持情况以下方列表为准；DSH 对话模型仍由 DSH 自身配置。', sharedSource: '配置来源', sourceBackend: '使用各后端现有配置', sourceLocal: '本地模型服务', sourceCustom: '自定义 API', sourceDsh: '使用 DSH 模型配置', apiBase: 'API 地址', apiProtocol: 'API 协议', apiKey: 'API Key', keySaved: '已保存密钥；留空保留', keyEmpty: '未配置密钥', keyHelp: '密钥仅以密码输入，不回显或保存到浏览器。输入为空时保留服务端已有密钥。', fetchModels: '获取模型', chooseModel: '选择已发现模型', manualModel: '模型 ID（可手填）', contextWindow: '上下文窗口', maxTokens: '最大输出 Token', testModel: '测试模型', saveModel: '保存统一模型', refreshModel: '读取已保存配置', modelSaved: '统一模型配置已保存', modelsFound: '发现模型', testPassed: '模型测试成功', testFailed: '模型测试失败', modelSupport: '后端支持情况', supportYes: '支持', supportNo: '不支持', supportUnknown: '后端未报告支持情况', positiveTokens: '上下文窗口和最大输出 Token 必须为正整数。', modelLoading: '正在读取统一模型配置…', modelReadFailed: '统一模型配置读取失败', modelNoDiscovery: '尚未获取模型，可以直接填写模型 ID。', sharedImpact: '保存后影响这套统一配置的后续本地任务，不会重启正在运行的任务。' });
    Object.assign(en, { sharedModelTitle: 'Shared local Agent model configuration', sharedModelHelp: 'KeeYGeeN CTF Agent, PentestGPT and PentestAgent share this configuration. Saving affects subsequent new tasks; existing tasks retain their original settings. Actual support is listed below. DSH chat models remain configured in DSH.', sharedSource: 'Configuration source', sourceBackend: 'Keep each backend configuration', sourceLocal: 'Local model service', sourceCustom: 'Custom API', sourceDsh: 'Use DSH model configuration', apiBase: 'API base URL', apiProtocol: 'API protocol', apiKey: 'API Key', keySaved: 'Key saved; leave empty to retain', keyEmpty: 'No key configured', keyHelp: 'The key is password-only and is never echoed or stored in the browser. An empty value preserves the existing server-side key.', fetchModels: 'Fetch models', chooseModel: 'Choose discovered model', manualModel: 'Model ID (manual entry allowed)', contextWindow: 'Context window', maxTokens: 'Maximum output tokens', testModel: 'Test model', saveModel: 'Save shared model', refreshModel: 'Read saved configuration', modelSaved: 'Shared model configuration saved', modelsFound: 'Models discovered', testPassed: 'Model test succeeded', testFailed: 'Model test failed', modelSupport: 'Backend support', supportYes: 'Supported', supportNo: 'Unsupported', supportUnknown: 'Backend support was not reported', positiveTokens: 'Context window and maximum output tokens must be positive integers.', modelLoading: 'Reading shared model configuration…', modelReadFailed: 'Could not read shared model configuration', modelNoDiscovery: 'No models fetched yet. You can enter the model ID directly.', sharedImpact: 'Saving affects subsequent local tasks using this configuration; it does not restart running tasks.' });
    const css = `.kgac{max-width:1000px;margin:0 auto;padding:24px 18px 36px;color:var(--dsw-alias-label-primary);font:inherit}.kgac *{box-sizing:border-box}.kgac h2{font-size:19px;margin:0 0 8px}.kgac h3{font-size:15px;margin:0 0 16px}.kgac p{line-height:1.65;margin:6px 0 12px}.kgac .kgac-muted{color:var(--dsw-alias-label-secondary);font-size:13px}.kgac .kgac-section{border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:18px;margin-top:18px;background:var(--dsw-alias-background-primary,transparent)}.kgac .kgac-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.kgac label.kgac-field{display:flex;flex-direction:column;gap:7px;font-size:13px}.kgac input,.kgac select,.kgac textarea{width:100%;padding:9px 10px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-background-primary,transparent);color:var(--dsw-alias-label-primary);font:inherit}.kgac textarea{resize:vertical;min-height:90px}.kgac input:focus-visible,.kgac select:focus-visible,.kgac textarea:focus-visible,.kgac button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}.kgac button{font:inherit;padding:8px 13px;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-background-secondary,transparent);color:var(--dsw-alias-label-primary);cursor:pointer}.kgac button:disabled,.kgac input:disabled,.kgac select:disabled,.kgac textarea:disabled{opacity:.55;cursor:not-allowed}.kgac .kgac-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}.kgac .kgac-radio{display:flex;flex-wrap:wrap;gap:18px;margin:10px 0}.kgac .kgac-radio label{display:flex;align-items:center;gap:7px}.kgac .kgac-radio input{width:auto}.kgac .kgac-error{border-inline-start:3px solid var(--dsw-alias-state-error-primary,var(--dsw-alias-label-primary));padding:10px 12px;white-space:pre-wrap;overflow-wrap:anywhere}.kgac .kgac-notice{border-inline-start:3px solid var(--dsw-alias-state-business-primary);padding:8px 12px;white-space:pre-wrap;overflow-wrap:anywhere}.kgac dl{margin:0;display:grid;grid-template-columns:120px minmax(0,1fr);gap:10px}.kgac dt{color:var(--dsw-alias-label-secondary)}.kgac dd{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}.kgac ul{padding-inline-start:20px;line-height:1.7}.kgac .kgac-wide{grid-column:1/-1}@media(max-width:620px){.kgac{padding:16px 10px}.kgac .kgac-grid{grid-template-columns:1fr}.kgac dl{grid-template-columns:90px minmax(0,1fr)}}`;
    function messageOf(error) {
      if (typeof error === 'string') return error;
      return error && (error.message || error.reason || error.code) || String(error || 'Unknown error');
    }
    function printable(value) {
      if (value === null || value === undefined) return '';
      return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    }
    function isActive(task) {
      return !!task && task.terminal !== true && activeStatuses.has(String(task.status || '').toLowerCase());
    }
    const terminalStatuses = new Set(['completed', 'done', 'succeeded', 'success', 'failed', 'error', 'aborted', 'cancelled', 'canceled', 'stopped', 'rejected', 'expired']);
    const approvalStatuses = new Set(['pending_approval', 'waiting_approval', 'awaiting_approval', 'approval_pending', 'waiting-approval']);
    function isTerminal(task) {
      return !!task && (task.terminal === true || terminalStatuses.has(String(task.status || '').toLowerCase()));
    }
    function groupOf(snapshot) {
      const value = snapshot && (snapshot.group || snapshot.groups);
      if (!value || typeof value !== 'object') return { runs: [], status: 'idle', terminal: false };
      const assignments = Array.isArray(value.assignments) ? value.assignments : Array.isArray(value.runs) ? value.runs : [];
      return { ...value, runs: assignments.map(run => ({ ...run, assignmentId: run.id || run.assignmentId || run.runId })) };
    }
    function statusText(status, t) {
      const lower = String(status || 'unknown').toLowerCase();
      const key = ({ submitting: 'starting', submitted: 'queued', 'awaiting-registration': 'queued', 'stop-requested': 'stopping', pending: 'queued', in_progress: 'running', succeeded: 'completed', success: 'completed', done: 'completed', canceled: 'cancelled', aborted: 'cancelled', rejected: 'cancelled', waiting_approval: 'pendingApproval', awaiting_approval: 'pendingApproval', approval_pending: 'pendingApproval', pending_approval: 'pendingApproval', 'settled-with-errors': 'settledErrors', 'submission-unknown': 'submissionUnknown' })[lower] || lower;
      return new Set(['idle', 'queued', 'starting', 'running', 'stopping', 'stopped', 'completed', 'failed', 'cancelled', 'unknown', 'pendingApproval', 'settledErrors', 'submissionUnknown']).has(key) ? t(key) : String(status);
    }
    function isGroupActive(snapshot) {
      return groupOf(snapshot).runs.some(run => !isTerminal(run));
    }
    return {
      inject: ['slots', 'locale', 'connection'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'keeygeen-agent-control: locale');
        const t = ctx.locale.bind(NS);
        async function call(sessionId, action, extra) {
          const result = await ctx.connection.rpc.call('/api', 'keeyAgentControl/action', { args: { sessionId, action, ...(extra || {}) } });
          if (!result || result.ok !== true) throw new Error(messageOf(result && result.error));
          return result.value;
        }
        function SharedModelConfig({ sessionId }) {
          const [form, setForm] = React.useState({ source: 'backend', baseURL: '', model: '', contextWindow: '', maxTokens: '', protocol: 'openai-completions' });
          const [keyInput, setKeyInput] = React.useState('');
          const [keyConfigured, setKeyConfigured] = React.useState(false);
          const [support, setSupport] = React.useState(null);
          const [models, setModels] = React.useState([]);
          const [busy, setBusy] = React.useState('');
          const [error, setError] = React.useState('');
          const [notice, setNotice] = React.useState('');
          const [loaded, setLoaded] = React.useState(false);
          const [lastTest, setLastTest] = React.useState(null);
          const mounted = React.useRef(false);
          const revision = React.useRef(0);
          const pending = React.useRef(false);
          const applyRead = value => {
            const saved = value && value.settings && typeof value.settings === 'object' ? value.settings : value || {};
            setForm({ source: ['backend', 'local', 'custom', 'dsh'].includes(saved.source) ? saved.source : 'backend', baseURL: typeof saved.baseURL === 'string' ? saved.baseURL : '', model: typeof saved.model === 'string' ? saved.model : '', contextWindow: saved.contextWindow === undefined || saved.contextWindow === null ? '' : String(saved.contextWindow), maxTokens: saved.maxTokens === undefined || saved.maxTokens === null ? '' : String(saved.maxTokens), protocol: saved.protocol === 'openai-responses' ? 'openai-responses' : 'openai-completions' });
            setKeyConfigured(value && value.keyConfigured === true || saved.keyConfigured === true);
            setSupport(value && value.support !== undefined ? value.support : saved.support !== undefined ? saved.support : null);
            setLastTest(value && value.lastTest || saved.lastTest || null);
            setLoaded(true);
          };
          const settingsForRequest = () => {
            const settings = { source: form.source, baseURL: form.baseURL.trim(), model: form.model.trim(), protocol: form.protocol };
            for (const field of ['contextWindow', 'maxTokens']) {
              if (form[field] === '') continue;
              const number = Number(form[field]);
              if (!Number.isSafeInteger(number) || number <= 0) throw new Error(t('positiveTokens'));
              settings[field] = number;
            }
            return settings;
          };
          async function operate(action) {
            if (pending.current) return;
            const version = revision.current;
            pending.current = true; setBusy(action); setError(''); setNotice('');
            const safeMessage = value => { const message = messageOf(value); return keyInput ? message.split(keyInput).join('[redacted]') : message; };
            try {
              const extra = action === 'modelRead' ? undefined : { settings: settingsForRequest(), ...(keyInput.trim() ? { apiKey: keyInput.trim() } : {}) };
              const value = await call(sessionId, action, extra);
              if (!mounted.current || revision.current !== version) return;
              if(action==='modelSave'||action==='modelRead')setKeyInput('');
              if (action === 'modelRead') applyRead(value);
              else if (action === 'modelSave') {
                if (value && (value.source || value.settings)) applyRead(value);
                else { const saved = await call(sessionId, 'modelRead'); if (!mounted.current || revision.current !== version) return; applyRead(saved); }
                setNotice(t('modelSaved'));
              } else if (action === 'modelDiscover') {
                if (!value || !Array.isArray(value.models)) throw new Error('Invalid model discovery response');
                const entries = value.models.filter(model => model && typeof model.id === 'string');
                setModels(entries); setNotice(t('modelsFound') + ': ' + entries.length);
                if (value.support !== undefined) setSupport(value.support);
              } else if (action === 'modelTest') {
                const message = value && value.message ? safeMessage(value.message) : '';
                setLastTest(value && { ok: value.ok === true, message, at: value.at || Date.now() });
                if (!value || value.ok !== true) setError(t('testFailed') + (message ? ': ' + message : ''));
                else setNotice(t('testPassed') + (message ? ': ' + message : ''));
              }
            } catch (reason) {
              if (mounted.current && revision.current === version) {
                const message = messageOf(reason);
                setError(keyInput ? message.split(keyInput).join('[redacted]') : message);
              }
            } finally { if (revision.current === version) { pending.current = false; if (mounted.current) setBusy(''); } }
          }
          React.useEffect(() => {
            mounted.current = true; revision.current += 1; pending.current = false; setKeyInput(''); setModels([]); setLoaded(false); setError(''); setNotice('');
            operate('modelRead');
            return () => { mounted.current = false; revision.current += 1; pending.current = false; };
          }, [sessionId]);
          const update = (name, value) => setForm(previous => ({ ...previous, [name]: value }));
          const field = (label, child) => h('label', { className: 'kgac-field' }, h('span', null, label), child);
          const button = (label, action) => h('button', { type: 'button', disabled: !!busy, onClick: () => operate(action) }, busy === action ? t('saving') : label);
          const custom = form.source === 'custom' || form.source === 'local';
          const supportRows = Array.isArray(support) ? support.map((item, index) => typeof item === 'string' ? { name: item, detail: t('supportYes') } : { name: item.name || item.backend || item.id || String(index + 1), supported: item.supported === undefined ? item.available : item.supported, detail: item.reason || item.message || '' }) : support && typeof support === 'object' ? Object.entries(support).map(([name, item]) => typeof item === 'boolean' ? { name, supported: item } : typeof item === 'string' ? { name, detail: item } : { name, supported: item && (item.supported === undefined ? item.available : item.supported), detail: item && (item.reason || item.message) || '' }) : [];
          return h('div', { className: 'kgac-section', 'data-shared-model-config': true }, h('h3', null, t('sharedModelTitle')), h('p', { className: 'kgac-muted' }, t('sharedModelHelp')),
            !loaded && !error && h('p', { role: 'status' }, t('modelLoading')),
            error && h('div', { role: 'alert', className: 'kgac-error' }, error), notice && h('p', { role: 'status', className: 'kgac-notice' }, notice),
            h('div', { className: 'kgac-grid' },
              field(t('sharedSource'), h('select', { value: form.source, disabled: !!busy, onChange: event => update('source', event.target.value) }, [['backend', 'sourceBackend'], ['local', 'sourceLocal'], ['custom', 'sourceCustom'], ['dsh', 'sourceDsh']].map(([value, label]) => h('option', { key: value, value }, t(label))))),
              field(t('apiProtocol'), h('select', { value: form.protocol, disabled: !!busy || !custom, onChange: event => update('protocol', event.target.value) }, ['openai-completions', 'openai-responses'].map(value => h('option', { key: value, value }, value)))),
              field(t('apiBase'), h('input', { type: 'url', value: form.baseURL, disabled: !!busy || !custom, autoComplete: 'off', onChange: event => update('baseURL', event.target.value) })),
              field(t('apiKey'), h('input', { type: 'password', value: keyInput, disabled: !!busy || !custom, autoComplete: 'new-password', spellCheck: false, placeholder: t(keyConfigured ? 'keySaved' : 'keyEmpty'), onChange: event => setKeyInput(event.target.value) })),
              field(t('manualModel'), h('input', { type: 'text', value: form.model, disabled: !!busy || !custom, autoComplete: 'off', onChange: event => update('model', event.target.value) })),
              models.length > 0 && field(t('chooseModel'), h('select', { value: models.some(model => model.id === form.model) ? form.model : '', disabled: !!busy || !custom, onChange: event => {
                const selected = models.find(model => model.id === event.target.value);
                if (!selected) return;
                setForm(previous => ({ ...previous, model: selected.id, ...(Number.isSafeInteger(selected.contextWindow) && selected.contextWindow > 0 ? { contextWindow: String(selected.contextWindow) } : {}), ...(Number.isSafeInteger(selected.maxTokens) && selected.maxTokens > 0 ? { maxTokens: String(selected.maxTokens) } : {}) }));
              } }, h('option', { value: '' }, t('chooseModel')), models.map(model => h('option', { key: model.id, value: model.id }, model.name && model.name !== model.id ? model.name + ' · ' + model.id : model.id)))),
              field(t('contextWindow'), h('input', { type: 'number', min: 1, step: 1, value: form.contextWindow, disabled: !!busy || !custom, onChange: event => update('contextWindow', event.target.value) })),
              field(t('maxTokens'), h('input', { type: 'number', min: 1, step: 1, value: form.maxTokens, disabled: !!busy || !custom, onChange: event => update('maxTokens', event.target.value) }))),
            h('p', { className: 'kgac-muted' }, t('keyHelp')), custom && models.length === 0 && h('p', { className: 'kgac-muted' }, t('modelNoDiscovery')), h('p', { className: 'kgac-muted' }, t('sharedImpact')),
            h('div', { className: 'kgac-actions' }, custom && button(t('fetchModels'), 'modelDiscover'), button(t('testModel'), 'modelTest'), button(t('saveModel'), 'modelSave'), button(t('refreshModel'), 'modelRead')),
            lastTest && h('p', { className: lastTest.ok ? 'kgac-muted' : 'kgac-error', role: 'status' }, t(lastTest.ok ? 'testPassed' : 'testFailed') + (lastTest.message ? ': ' + lastTest.message : '') + (lastTest.at ? ' · ' + new Date(lastTest.at).toLocaleString() : '')),
            h('h3', { style: { marginTop: 18 } }, t('modelSupport')), supportRows.length ? h('ul', null, supportRows.map(item => h('li', { key: item.name }, item.name + ' — ' + (item.supported === true ? t('supportYes') : item.supported === false ? t('supportNo') : '') + (item.detail ? (item.supported === undefined ? '' : ': ') + item.detail : item.supported === undefined ? t('supportUnknown') : '')))) : h('p', { className: 'kgac-muted' }, t('supportUnknown')));
        }
        function Panel({ sessionId }) {
          const [, setLocaleRevision] = React.useState(0);
          const [snapshot, setSnapshot] = React.useState(null);
          const [settings, setSettings] = React.useState({ engine: 'dsh', modelMode: 'backend', model: '', prompt: '' });
          const [toolQuery, setToolQuery] = React.useState('');
          const [busy, setBusy] = React.useState('');
          const [error, setError] = React.useState('');
          const [notice, setNotice] = React.useState('');
          const mounted = React.useRef(false);
          const epoch = React.useRef(0);
          const pending = React.useRef(false);
          const settingsHydrated = React.useRef(false);
          React.useEffect(() => ctx.locale.subscribe(() => setLocaleRevision(x => x + 1)), []);
          const acceptSnapshot = React.useCallback((value, syncSettings) => {
            if (!value || typeof value !== 'object') throw new Error('Invalid Agent control response');
            setSnapshot(previous => ({...value,tools:value.tools?.length?value.tools:previous?.tools||[]}));
            if (syncSettings) setSettings({ engine: value.engine === 'local' ? 'local' : 'dsh', modelMode: value.modelMode === 'dsh' ? 'dsh' : 'backend', model: typeof value.model === 'string' ? value.model : '', prompt: typeof value.prompt === 'string' ? value.prompt : '' });
          }, []);
          const perform = React.useCallback(async (action, extra, options = {}) => {
            const version = epoch.current;
            if (pending.current && options.quiet) return;
            while (pending.current) {
              await new Promise(resolve => setTimeout(resolve, 30));
              if (!mounted.current || epoch.current !== version) return;
            }
            pending.current = true;
            if (!options.quiet) setBusy(action);
            try {
              const value = await call(sessionId, action, extra);
              if (!mounted.current || epoch.current !== version) return;
              if (action === 'guidance') {
                setNotice(typeof value === 'string' ? value : printable(value && (value.message || value.guidance || value)));
              } else if (action === 'tools') {
                const tools = Array.isArray(value) ? value : Array.isArray(value && value.tools) ? value.tools : Array.isArray(value && value.inventory) ? value.inventory : null;
                if (tools === null) throw new Error('Invalid tool inventory response');
                setSnapshot(previous => previous ? { ...previous, tools, toolsSource: value.source, toolsObservedAt: value.observedAt } : previous);
                if (value && value.reason) setNotice(String(value.reason));
              } else {
                const syncSettings = action === 'configure' || action === 'read' && !settingsHydrated.current;
                acceptSnapshot(value, syncSettings);
                if (syncSettings) settingsHydrated.current = true;
                if (action === 'configure') setNotice(t('saved'));
              }
              setError('');
              return value;
            } catch (reason) {
              if (mounted.current && epoch.current === version) setError(messageOf(reason));
            } finally {
              if (epoch.current === version) { pending.current = false; if (mounted.current) setBusy(''); }
            }
          }, [sessionId, acceptSnapshot]);
          React.useEffect(() => {
            mounted.current = true;
            epoch.current += 1;
            pending.current = false;
            settingsHydrated.current = false;
            setSnapshot(null); setError(''); setNotice('');
            setToolQuery('');
            perform('read');
            return () => { mounted.current = false; epoch.current += 1; pending.current = false; };
          }, [sessionId, perform]);
          const running = snapshot && (groupPresets.has(snapshot.presetId) ? isGroupActive(snapshot) : snapshot.engine === 'local' && isActive(snapshot.task));
          const shouldPoll = !!snapshot && (groupPresets.has(snapshot.presetId) || snapshot.engine === 'local');
          React.useEffect(() => {
            if (!shouldPoll) return;
            perform('status', undefined, { quiet: true });
            const timer = setInterval(() => perform('status', undefined, { quiet: true }), 2000);
            return () => clearInterval(timer);
          }, [shouldPoll, sessionId, perform]);
          const update = (key, value) => setSettings(previous => ({ ...previous, [key]: value }));
          const field = (label, child, wide) => h('label', { className: 'kgac-field' + (wide ? ' kgac-wide' : '') }, h('span', null, label), child);
          const button = (label, onClick, disabled) => h('button', { type: 'button', onClick, disabled: !!disabled }, label);
          const root = (...children) => h('section', { className: 'kgac', 'aria-label': t('tab') }, h('style', null, css), ...children);
          if (!snapshot) return root(h('h2', null, t('title')), error ? h('div', { className: 'kgac-error', role: 'alert' }, error) : h('p', { role: 'status' }, t('loading')), button(t('refresh'), () => perform('read'), busy));
          if (!supported.has(snapshot.presetId)) return root(h('h2', null, t('title')), h('p', null, t('unsupported')), h('p', { className: 'kgac-muted' }, t('preset') + ': ' + (snapshot.presetId || '—')));
          const grouped = groupPresets.has(snapshot.presetId);
          const group = groupOf(snapshot);
          const members = snapshot.presetId === 'keeygeen-duo' ? ['PentestGPT', 'PentestAgent'] : ['KeeYGeeN CTF Agent', 'PentestGPT', 'PentestAgent'];
          const backend = snapshot.backend || {};
          const capabilities = snapshot.capabilities || {};
          const disabled = !!busy || !!running;
          const task = snapshot.task;
          const status = task ? String(task.status || 'unknown') : 'idle';
          const lowerStatus = status.toLowerCase();
          const statusKey = ({ submitting: 'starting', submitted: 'queued', 'awaiting-registration': 'queued', 'stop-requested': 'stopping', pending: 'queued', in_progress: 'running', succeeded: 'completed', success: 'completed', done: 'completed', canceled: 'cancelled', waiting_approval: 'pendingApproval', awaiting_approval: 'pendingApproval', approval_pending: 'pendingApproval', pending_approval: 'pendingApproval' })[lowerStatus] || lowerStatus;
          const knownStatuses = new Set(['idle', 'queued', 'starting', 'running', 'stopping', 'stopped', 'completed', 'failed', 'cancelled', 'unknown', 'pendingApproval']);
          const statusLabel = knownStatuses.has(statusKey) ? t(statusKey) : status;
          const savedLocal = snapshot.engine === 'local';
          return root(
            h('h2', null, t('title')), h('p', { className: 'kgac-muted' }, t('subtitle')),h('p',{className:'kgac-notice'},t('chatOnly')),
            h('dl', null, h('dt', null, t('preset')), h('dd', null, snapshot.presetId), grouped ? h(React.Fragment, null, h('dt', null, t('planner')), h('dd', null, t(snapshot.presetId === 'keeygeen-duo' ? 'dshPlanner' : 'backendPlanner')), h('dt', null, t('members')), h('dd', null, members.join(' / ')), h('dt', null, t('fixedEngine')), h('dd', null, t(snapshot.presetId === 'keeygeen-duo' ? 'dsh' : 'local')), h('dt', null, t('groupHealth')), h('dd', null, t(backend.available ? 'connected' : 'unavailable'))) : h(React.Fragment, null, h('dt', null, t('backend')), h('dd', null, (backend.name || '—') + ' · ' + t(backend.available ? 'connected' : 'unavailable')))),
            h('div',{className:'kgac-section','data-execution-source':true},h('strong',null,'当前保存引擎 / Saved engine'),h('p',null,snapshot.engine==='local'?'本地 Agent':'DSH Agent'),h('strong',null,'最近实际请求 / Last actual request'),h('p',null,snapshot.lastExecution?`${snapshot.lastExecution.engine==='local'?'本地 Agent':'DSH Agent'} · ${snapshot.lastExecution.provider} / ${snapshot.lastExecution.model} · ${new Date(snapshot.lastExecution.at).toLocaleString()}`:'本会话尚无新请求记录 / No new request recorded'),h('p',{className:'kgac-muted'},'这里记录实际请求路由，不以模型自述身份作为切换证据。切换不会删除已有对话历史。')),
            error && h('div', { className: 'kgac-error', role: 'alert' }, error, h('p', { className: 'kgac-muted' }, t('stale'))),
            notice && h('div', { className: 'kgac-notice', role: 'status' }, notice),
            grouped && snapshot.coordination && h('p', { className: 'kgac-notice' }, snapshot.coordination === 'dsh' ? t('dshPlanner') : snapshot.coordination === 'backends' ? t('backendPlanner') : printable(snapshot.coordination)),
            grouped && !backend.available && backend.reason && h('div', { className: 'kgac-error', role: 'alert' }, backend.reason),
            grouped && h('div', { className: 'kgac-section' }, h('h3', null, t('groupTitle')), h('p', { className: 'kgac-notice' }, t(snapshot.presetId === 'keeygeen-duo' ? 'duoPolicy' : 'trioPolicy')),
              h('p', { role: 'status' }, t('status') + ': ' + statusText(group.status, t)),
              group.runs.length === 0 ? h('p', { className: 'kgac-muted' }, t('noRuns')) : group.runs.map(run => h('article', { key: run.assignmentId, className: 'kgac-section', 'aria-label': (run.name || run.backend) + ' · ' + run.assignmentId },
                h('h3', null, run.name || run.backend), h('dl', null,
                  h('dt', null, t('memberBackend')), h('dd', null, run.backend),
                  h('dt', null, t('status')), h('dd', { role: 'status' }, statusText(run.status, t)),
                  h('dt', null, t('taskId')), h('dd', null, run.taskId || run.workspace || '—'),
                  run.missionId && h(React.Fragment, null, h('dt', null, t('mission')), h('dd', null, run.missionId)),
                  run.observedAt && h(React.Fragment, null, h('dt', null, t('observedAt')), h('dd', null, new Date(run.observedAt).toLocaleString())),
                  run.summary && h(React.Fragment, null, h('dt', null, t('summary')), h('dd', null, printable(run.summary)))),
                (run.approvalRequired || approvalStatuses.has(String(run.status || '').toLowerCase())) && h('p', { className: 'kgac-notice' }, t('approval')),
                run.stopRequested && h('p', { className: 'kgac-muted' }, t(run.stopConfirmed ? 'stopConfirmed' : 'stopRequested')),
                run.error && h('div', { role: 'alert', className: 'kgac-error' }, t('memberFailure') + ': ' + messageOf(run.error)),
                button(t('stopMember'), () => perform('stop', { runId: run.assignmentId }), !!busy || isTerminal(run) || !(run.taskId || run.workspace)))),
              h('div', { className: 'kgac-actions' }, button(t('refresh'), () => perform('status'), busy), button(t('stopAll'), () => perform('stop'), !!busy || !group.runs.some(run => !isTerminal(run) && (run.taskId || run.workspace))))),
            grouped && h('div', { className: 'kgac-section' }, h('h3', null, t('groupPrompt')), h('p', { className: 'kgac-muted' }, t('groupPromptHelp')),
              field(t('prompt'), h('textarea', { value: settings.prompt, placeholder: t('promptPlaceholder'), disabled: disabled || capabilities.prompt === false, onChange: e => update('prompt', e.target.value), rows: 4 })),
              running && h('p', { className: 'kgac-muted' }, t('runningLock')),
              h('div', { className: 'kgac-actions' }, button(busy === 'configure' ? t('saving') : t('save'), () => perform('configure', { settings: { prompt: settings.prompt } }), disabled), button(t('health'), () => perform('health'), busy))),
            !grouped && h('div', { className: 'kgac-section' }, h('h3', null, t('engine')),
              h('div', { className: 'kgac-radio', role: 'group', 'aria-label': t('engine') },
                h('label', null, h('input', { type: 'radio', name: 'kgac-engine-' + sessionId, value: 'dsh', checked: settings.engine === 'dsh', disabled, onChange: () => update('engine', 'dsh') }), t('dsh')),
                h('label', null, h('input', { type: 'radio', name: 'kgac-engine-' + sessionId, value: 'local', checked: settings.engine === 'local', disabled: disabled || !backend.available, onChange: () => update('engine', 'local') }), t('local'))),
              h('p', { className: 'kgac-muted' }, t('engineHelp')),
              !backend.available && h('p', { className: 'kgac-notice' }, backend.reason || t('localUnavailable')),
              backend.approvalRequired && h('p', { className: 'kgac-notice' }, t('approval')),
              field(t('prompt'), h('textarea', { value: settings.prompt, placeholder: t('promptPlaceholder'), disabled: disabled || capabilities.prompt === false, onChange: e => update('prompt', e.target.value), rows: 4 }), true),
              h('p', { className: 'kgac-muted' }, t('promptHelp')),
              running && h('p', { className: 'kgac-muted' }, t('runningLock')),
              h('div', { className: 'kgac-actions' }, button(busy === 'configure' ? t('saving') : t('save'), () => perform('configure', { settings: { engine: settings.engine, prompt: settings.prompt } }), disabled), button(t('health'), () => perform('health'), busy), button(t('guidance'), () => perform('guidance'), busy))),
            h(SharedModelConfig, { sessionId }),
            h('div', { className: 'kgac-section' }, h('h3', null, t('tools')), h('p', { className: 'kgac-muted' }, t('toolsHelp')), button(t('loadTools'), () => perform('tools'), busy),
              Array.isArray(snapshot.tools) && snapshot.tools.length ? h(React.Fragment,null,h('p',null,t('toolsCount')+': '+snapshot.tools.length),field(t('toolSearch'),h('input',{value:toolQuery,onChange:e=>setToolQuery(e.target.value),type:'search'})),h('div',{style:{maxHeight:300,overflowY:'auto'}},h('ul',null,snapshot.tools.filter(tool=>[tool.name,tool.path].join(' ').toLowerCase().includes(toolQuery.toLowerCase())).map(tool=>h('li',{key:tool.name},h('strong',null,tool.name),' — ',h('code',null,tool.path)))))) : h('p', { className: 'kgac-muted' }, t('noTools'))),
            !grouped && h('div', { className: 'kgac-section' }, h('h3', null, t('status')),
              h('dl', null, h('dt', null, t('status')), h('dd', { role: 'status' }, statusLabel), h('dt', null, t('taskId')), h('dd', null, task && (task.taskId || task.id) || '—'), task && task.stage && h(React.Fragment, null, h('dt', null, t('stage')), h('dd', null, printable(task.stage))), task && task.summary && h(React.Fragment, null, h('dt', null, t('summary')), h('dd', null, printable(task.summary)))),
              (task && task.error || snapshot.error) && h('div', { role: 'alert', className: 'kgac-error' }, messageOf(task && task.error || snapshot.error)),
              h('div', { className: 'kgac-actions' }, button(t('refresh'), () => perform('status'), busy), button(busy === 'stop' ? t('saving') : t('stop'), () => perform('stop'), !!busy || !savedLocal || !isActive(task))), h('p', { className: 'kgac-muted' }, t('stopHelp')))
          );
        }
        function ComposerControl({sessionId}) {
          const [open,setOpen]=React.useState(false);
          return h('div',{style:{width:'100%'}},h('button',{type:'button',onClick:()=>setOpen(!open),'aria-expanded':open},t('tab')),open&&h('div',{style:{maxHeight:'55vh',overflowY:'auto'}},h(Panel,{sessionId})));
        }
        ctx.slots.inject('conversation.hero.options',()=>ctx.slots.register({name:'conversation.hero.options',id:'keeygeen-agent-control-entry',order:25,inject:sessionId=>({sessionId})},ComposerControl));
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view', id: 'keeygeen-agent-control', order: 25,
          label: () => t('tab'), locale: NS,
          inject: sessionId => ({ sessionId })
        }, Panel));
      }
    };
  }
});
