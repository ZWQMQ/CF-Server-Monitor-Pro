// 自动生成，请勿手改；源文件：src/webssh/engine/ssh/transport.ts
// 下游修改：客户端标识改为 CF-Server-Monitor-Pro WebSSH（协议栈来源见 ../CLOUDSSH-NOTICE）
const SSH_VERSION = 'SSH-2.0-CFSM-WebSSH_1.0';
export class SSHTransport {
    remoteVersion = '';
    localVersion = SSH_VERSION;
    versionBuffer = '';
    handleVersionExchange(data) {
        this.versionBuffer += data;
        const lines = this.versionBuffer.split('\r\n');
        for (const line of lines) {
            if (line.startsWith('SSH-')) {
                this.remoteVersion = line;
                return true;
            }
        }
        return false;
    }
    sendVersion(socket) {
        const encoder = new TextEncoder();
        socket.write(encoder.encode(SSH_VERSION + '\r\n'));
    }
    getRemoteVersion() {
        return this.remoteVersion;
    }
    getLocalVersion() {
        return this.localVersion;
    }
}
