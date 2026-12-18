// 自动生成，请勿手改；源文件：src/webssh/engine/exec.ts
// 无头 SSH exec 辅助：供 MCP 工具（webssh_exec）使用。
// 复用 SSHConnection 的 exec 模式，收集输出与退出码，超时或连接关闭即返回。
import { SSHConnection } from './connection.js';
export function runSshExec(socket, config, timeoutMs = 30_000, signal) {
    return new Promise((resolve) => {
        let output = '';
        let exitCode = null;
        let errorMessage = '';
        let finished = false;
        const decoder = new TextDecoder();
        let connection = null;
        let onAbort = null;
        const finish = (result) => {
            if (finished)
                return;
            finished = true;
            clearTimeout(timer);
            if (signal && onAbort) {
                try {
                    signal.removeEventListener('abort', onAbort);
                }
                catch (_) { }
                onAbort = null;
            }
            try {
                connection?.close();
            }
            catch (_) { }
            resolve(result);
        };
        const sink = {
            readyState: 1,
            send(data) {
                if (typeof data === 'string') {
                    let msg = null;
                    try {
                        msg = JSON.parse(data);
                    }
                    catch (_) { }
                    if (msg && typeof msg === 'object') {
                        if (msg.type === 'exec_exit') {
                            exitCode = Number.isFinite(Number(msg.code)) ? Number(msg.code) : null;
                        }
                        else if (msg.type === 'error') {
                            errorMessage = String(msg.message || 'SSH error');
                        }
                        return;
                    }
                    output += data;
                }
                else if (data instanceof Uint8Array) {
                    output += decoder.decode(data, { stream: true });
                }
            },
            close() {
                output += decoder.decode();
                finish({
                    ok: !errorMessage,
                    output,
                    exitCode: exitCode ?? (errorMessage ? null : 0),
                    ...(errorMessage ? { error: errorMessage } : {}),
                });
            },
        };
        const timer = setTimeout(() => {
            errorMessage = errorMessage || `SSH 命令执行超时 (${timeoutMs}ms)`;
            finish({ ok: false, output, exitCode, error: errorMessage });
        }, timeoutMs);
        if (signal) {
            onAbort = () => {
                errorMessage = errorMessage || 'SSH 命令执行已取消';
                finish({ ok: false, output, exitCode, error: errorMessage });
            };
            if (signal.aborted) {
                onAbort();
                return;
            }
            signal.addEventListener('abort', onAbort, { once: true });
        }
        try {
            connection = new SSHConnection(sink, socket, { ...config, execCommand: config.execCommand || '' });
            connection.start();
        }
        catch (error) {
            finish({ ok: false, output, exitCode: null, error: String(error?.message || error) });
        }
    });
}
