export const AUTO_RESUME_PROMPT='检测到 DSH 进程在本轮完成前退出，上一回合已中止，未完成的工具调用结果未知。请先 native_agents_list、native_task_contract(action=status) 和 native_agents_events 核对真实进度与证据，再从中断处继续：不要重做已完成步骤，不要凭旧回执宣称完成，必要时重新派工或复核。只有用户手动停止的回合不恢复。';

export const AUTO_STALL_PROMPT='主循环检测到上一回合结束后长时间没有新动作，队列或唤醒可能卡住。请立即核对 native_agents_list、native_task_contract(action=status) 和 native_agents_events 的真实进度，然后继续推进当前目标；若确实已无工作可做，请显式收口并说明验收证据，不要静默停住。';

export const AUTO_FALLBACK_PROMPT='上一回合因模型余额或鉴权失败结束，已自动切换到可用的默认模型。请核对 native_agents_list、native_task_contract(action=status) 和 native_agents_events 的真实进度，从中断处继续推进；不要重做已完成步骤，不要凭旧回执宣称完成。';
