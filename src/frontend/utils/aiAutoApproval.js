// Auto 模式下高危命令确认的倒计时参数与纯函数状态。
// 与 CloudSSH 的 Auto 审批交互一致，但倒计时使用 5 秒。
export const AI_AUTO_APPROVE_MS = 5000

export function createAutoApprovalState(now = Date.now()) {
  return {
    deadline: now + AI_AUTO_APPROVE_MS,
    remainingMs: AI_AUTO_APPROVE_MS,
    remainingSeconds: Math.ceil(AI_AUTO_APPROVE_MS / 1000),
    progress: 100,
    expired: false
  }
}

export function getAutoApprovalState(deadline, now = Date.now()) {
  const remainingMs = Math.max(0, Number(deadline) - now)
  return {
    remainingMs,
    remainingSeconds: Math.ceil(remainingMs / 1000),
    progress: Math.max(0, Math.min(100, (remainingMs / AI_AUTO_APPROVE_MS) * 100)),
    expired: remainingMs <= 0
  }
}
