// 自动生成，请勿手改；源文件：src/webssh/engine/ssh/exec-error.ts
export const SSH_EXEC_ERROR_CODES = [
    'exec_channel_rejected',
    'exec_channel_timeout',
    'exec_channel_closed',
    'exec_rejected',
    'exec_timeout',
    'exec_transport_closed',
    'exec_cancelled',
    'exec_result_unknown',
    'exec_failed',
];
/** Fixed protocol outcomes. Never include command text or upstream diagnostics. */
export class SshExecError extends Error {
    code;
    outcome;
    constructor(code, outcome) {
        super(code);
        this.code = code;
        this.outcome = outcome;
    }
}
