// 自动生成，请勿手改；源文件：src/webssh/engine/connection.ts
// 下游扩展：最小 SSH 终端会话客户端。
// 基于 newbietan/CloudSSH 的 SSH 协议栈（src/ssh/*）精简改写，仅支持：
//   - 主机密钥指纹校验与 TOFU 回传
//   - password / publickey / none 认证
//   - 单 shell 通道（PTY + xterm-256color）、resize、终端输入输出
// 暂不支持：keyboard-interactive、SFTP、跳板、隧道、会话恢复、服务端发起 rekey。
import { SSH_MSG_CHANNEL_CLOSE, SSH_MSG_CHANNEL_DATA, SSH_MSG_CHANNEL_EOF, SSH_MSG_CHANNEL_EXTENDED_DATA, SSH_MSG_CHANNEL_FAILURE, SSH_MSG_CHANNEL_OPEN_CONFIRMATION, SSH_MSG_CHANNEL_OPEN_FAILURE, SSH_MSG_CHANNEL_REQUEST, SSH_MSG_CHANNEL_SUCCESS, SSH_MSG_CHANNEL_WINDOW_ADJUST, SSH_MSG_DEBUG, SSH_MSG_DISCONNECT, SSH_MSG_EXT_INFO, SSH_MSG_GLOBAL_REQUEST, SSH_MSG_IGNORE, SSH_MSG_KEXINIT, SSH_MSG_KEX_ECDH_REPLY, SSH_MSG_NEWKEYS, SSH_MSG_REQUEST_FAILURE, SSH_MSG_REQUEST_SUCCESS, SSH_MSG_SERVICE_ACCEPT, SSH_MSG_SERVICE_REQUEST, SSH_MSG_UNIMPLEMENTED, SSH_MSG_USERAUTH_FAILURE, SSH_MSG_USERAUTH_INFO_REQUEST, SSH_MSG_USERAUTH_SUCCESS, normalizeTerminalSize, } from './types.js';
import { getCipherSpec, getMacSpec, getMacAlgorithmsForCipher, isCurve25519KEXAlgorithm, KEX_ALGORITHM_ECDH_NISTP256, SUPPORTED_HOST_KEY_ALGORITHMS, } from './ssh/algorithms.js';
import { SSHAuth } from './ssh/auth.js';
import { SSHChannel, SSH_CHANNEL_DEFAULT_MAX_PACKET_SIZE } from './ssh/channel.js';
import { SSHAESCTRCipher, SSHAESGCMCipher, SSHHMAC } from './ssh/crypto.js';
import { assertHostKeyAlgorithm, fingerprintHostKey, parsePresentedHostKey, verifySSHSignature, } from './ssh/host-key.js';
import { filterExtInfo, KEXInitBuilder, negotiate, parseKEXInit, parseServerSigAlgs } from './ssh/kex.js';
import { Curve25519KeyExchange } from './ssh/kex-curve25519.js';
import { ECDHKeyExchange } from './ssh/kex-ecdh.js';
import { KeyDerivation } from './ssh/keys.js';
import { nextSequenceNumber, SSHPacketBuilder, SSHPacketParser } from './ssh/packet.js';
import { SSHTransport } from './ssh/transport.js';
import { concat, encodeString, readUint32 } from './ssh/utils.js';
import { SFTPClient } from './ssh/sftp.js';
import { SSH_FXF_CREAT, SSH_FXF_READ, SSH_FXF_TRUNC, SSH_FXF_WRITE, SSH_FXP_DATA, SSH_FXP_HANDLE, SSH_FXP_NAME, SSH_FXP_STATUS, getFileTypeFromPermissions, } from './ssh/sftp-types.js';
const LOCAL_WINDOW_ADJUST_THRESHOLD = 512 * 1024;
const KEEPALIVE_REQUEST = concat(Uint8Array.of(SSH_MSG_GLOBAL_REQUEST), encodeString('keepalive@openssh.com'), Uint8Array.of(1));
const KEEPALIVE_INTERVAL_MS = 25_000;
const SOCKET_WRITE_TIMEOUT_MS = 60_000;
const MAX_INPUT_QUEUE_BYTES = 4 * 1024 * 1024;
const MAX_VERSION_PREAMBLE_BYTES = 64 * 1024;
const MAX_IDENTIFICATION_BYTES = 255;
function packetString(payload, offset) {
    if (payload.length < offset + 4)
        throw new Error('Truncated SSH string length');
    const start = offset + 4;
    const length = readUint32(payload, offset);
    if (length > payload.length - start)
        throw new Error('Truncated SSH string');
    return payload.subarray(start, start + length);
}
export class SSHConnection {
    textEncoder = new TextEncoder();
    textDecoder = new TextDecoder();
    ws;
    socket;
    config;
    transport = new SSHTransport();
    packetParser = new SSHPacketParser();
    channels = new Map();
    shellChannel;
    encryptCipher = null;
    decryptCipher = null;
    encryptMac = null;
    decryptMac = null;
    activeCipherC2S = getCipherSpec('aes128-gcm@openssh.com');
    activeCipherS2C = getCipherSpec('aes128-gcm@openssh.com');
    pendingReceiveKeys = null;
    seqNumSend = 0;
    sessionID = null;
    socketWriter = null;
    sendMutex = Promise.resolve();
    sendMutexPendingCount = 0;
    channelDataQueue = [];
    channelDataQueueHead = 0;
    channelDataQueueOffset = 0;
    channelDataQueueBytes = 0;
    channelDataFlushInProgress = false;
    windowWaiters = [];
    kexInitLocal = null;
    kexInitRemote = null;
    negotiatedKexAlgorithm = null;
    negotiatedHostKeyAlgorithm = null;
    ecdhKeyPair = null;
    curve25519KeyPair = null;
    kexRawPublicKey = null;
    serverSigAlgs = [];
    activeAuthMethod = null;
    attemptedAuthMethods = new Set();
    state = 'version';
    terminalSize;
    versionRawBuffer = new Uint8Array(0);
    versionPreambleBytes = 0;
    negotiatedCipherC2S = 'aes128-gcm@openssh.com';
    negotiatedCipherS2C = 'aes128-gcm@openssh.com';
    negotiatedMacC2S = 'none';
    negotiatedMacS2C = 'none';
    keepaliveInterval = null;
    lastPacketAt = 0;
    closed = false;
    hostKeyFingerprint = '';
    hostKeyType = 'unknown';
    expectedFingerprint;
    execCommand;
    sftpChannel = null;
    sftpClient = null;
    sftpReady = false;
    sftpConnecting = null;
    sftpReadyResolver = null;
    sftpReadyRejecter = null;
    sftpSendChain = Promise.resolve();
    constructor(ws, socket, config) {
        this.ws = ws;
        this.socket = socket;
        this.config = config;
        this.expectedFingerprint = config.expectedFingerprint || null;
        this.execCommand = config.execCommand || null;
        this.shellChannel = new SSHChannel(SSH_CHANNEL_DEFAULT_MAX_PACKET_SIZE);
        this.channels.set(0, this.shellChannel);
        this.terminalSize = normalizeTerminalSize(config.cols, config.rows) ?? { cols: 100, rows: 30 };
    }
    start() {
        this.sendStatus('正在交换版本信息...', 'version_exchange');
        this.state = 'version';
        this.writeSocket(this.textEncoder.encode(`${this.transport.getLocalVersion()}\r\n`)).catch((error) => {
            this.fail(`发送 SSH 版本失败: ${error.message || error}`, 'connection_error');
        });
        void this.readLoop();
    }
    async readLoop() {
        const reader = this.socket.readable.getReader();
        try {
            while (!this.closed) {
                const result = await reader.read();
                if (this.closed)
                    break;
                if (result.done) {
                    this.sendError('SSH 服务器断开连接 (Socket closed by remote)', 'remote_closed');
                    this.close(true);
                    break;
                }
                const value = result.value;
                this.lastPacketAt = Date.now();
                if (this.state === 'version') {
                    const merged = new Uint8Array(this.versionRawBuffer.length + value.length);
                    merged.set(this.versionRawBuffer);
                    merged.set(value, this.versionRawBuffer.length);
                    this.versionRawBuffer = merged;
                    let scanOffset = 0;
                    let versionFound = false;
                    let remaining = new Uint8Array(0);
                    while (scanOffset < this.versionRawBuffer.length) {
                        let lfIndex = -1;
                        for (let i = scanOffset; i < this.versionRawBuffer.length; i++) {
                            if (this.versionRawBuffer[i] === 0x0a) {
                                lfIndex = i;
                                break;
                            }
                        }
                        const lineEnd = lfIndex === -1 ? this.versionRawBuffer.length : lfIndex + 1;
                        if (this.versionPreambleBytes + lineEnd - scanOffset > MAX_VERSION_PREAMBLE_BYTES) {
                            this.fail('SSH 版本交换前导数据超过大小限制', 'packet_error');
                            return;
                        }
                        if (lfIndex === -1)
                            break;
                        const lineBytes = this.versionRawBuffer.subarray(scanOffset, lineEnd);
                        scanOffset = lfIndex + 1;
                        let lineStr = this.textDecoder.decode(lineBytes);
                        if (lineStr.endsWith('\n'))
                            lineStr = lineStr.slice(0, -1);
                        if (lineStr.endsWith('\r'))
                            lineStr = lineStr.slice(0, -1);
                        if (lineStr.startsWith('SSH-')) {
                            if (lineBytes.length > MAX_IDENTIFICATION_BYTES) {
                                this.fail('SSH 版本标识超过 255 字节', 'packet_error');
                                return;
                            }
                            this.transport.handleVersionExchange(`${lineStr}\r\n`);
                            remaining = this.versionRawBuffer.subarray(scanOffset);
                            versionFound = true;
                            break;
                        }
                        this.versionPreambleBytes += lineBytes.length;
                    }
                    if (versionFound) {
                        this.versionRawBuffer = new Uint8Array(0);
                        this.versionPreambleBytes = 0;
                        this.sendStatus('版本交换完成，正在密钥协商...', 'version_ready');
                        this.state = 'kex';
                        await this.startKEX();
                        if (remaining.length > 0) {
                            this.packetParser.feed(remaining);
                            await this.processPackets();
                        }
                    }
                    else if (scanOffset > 0) {
                        this.versionRawBuffer = this.versionRawBuffer.subarray(scanOffset);
                    }
                }
                else {
                    this.packetParser.feed(value);
                    await this.processPackets();
                }
            }
        }
        catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error);
            this.sendError(`SSH 连接异常: ${errMsg}`, 'connection_error');
            this.close();
        }
        finally {
            try {
                reader.releaseLock();
            }
            catch (_) { }
        }
    }
    buildKexInit() {
        return KEXInitBuilder.build(SUPPORTED_HOST_KEY_ALGORITHMS);
    }
    async startKEX() {
        this.kexInitLocal = this.buildKexInit();
        const packet = await SSHPacketBuilder.build(this.kexInitLocal, 8, null, this.seqNumSend);
        this.seqNumSend = nextSequenceNumber(this.seqNumSend);
        await this.writeSocket(packet);
    }
    async sendKEXECDHInit() {
        if (!this.negotiatedKexAlgorithm)
            throw new Error('KEX algorithm not negotiated');
        let kexInit;
        if (isCurve25519KEXAlgorithm(this.negotiatedKexAlgorithm)) {
            this.curve25519KeyPair = await Curve25519KeyExchange.generateKeyPair();
            this.ecdhKeyPair = null;
            this.kexRawPublicKey = await Curve25519KeyExchange.exportRawPublicKey(this.curve25519KeyPair);
            kexInit = Curve25519KeyExchange.buildInit(this.kexRawPublicKey);
        }
        else if (this.negotiatedKexAlgorithm === KEX_ALGORITHM_ECDH_NISTP256) {
            this.ecdhKeyPair = await ECDHKeyExchange.generateKeyPair();
            this.curve25519KeyPair = null;
            this.kexRawPublicKey = await ECDHKeyExchange.exportRawPublicKey(this.ecdhKeyPair);
            kexInit = ECDHKeyExchange.buildInit(this.kexRawPublicKey);
        }
        else {
            throw new Error(`Unsupported KEX algorithm: ${this.negotiatedKexAlgorithm}`);
        }
        const packet = await SSHPacketBuilder.build(kexInit, 8, null, this.seqNumSend);
        this.seqNumSend = nextSequenceNumber(this.seqNumSend);
        await this.writeSocket(packet);
    }
    async writeSocket(data) {
        if (!this.socketWriter)
            this.socketWriter = this.socket.writable.getWriter();
        let timer;
        try {
            await Promise.race([
                this.socketWriter.write(data),
                new Promise((_, reject) => {
                    timer = setTimeout(() => {
                        try {
                            this.socket.close();
                        }
                        catch (_) { }
                        reject(new Error('Socket write timeout'));
                    }, SOCKET_WRITE_TIMEOUT_MS);
                }),
            ]);
        }
        finally {
            if (timer)
                clearTimeout(timer);
        }
    }
    async buildEncryptedPacket(payload) {
        if (!this.encryptCipher)
            throw new Error('Encryption not initialized');
        const cipher = this.activeCipherC2S;
        const packet = await SSHPacketBuilder.build(payload, cipher.blockSize, (data, seq, aad) => this.encryptCipher.encrypt(data, seq, aad), this.seqNumSend, cipher.aead, this.encryptMac ? (packetData, seq) => this.encryptMac.sign(packetData, seq) : undefined);
        this.seqNumSend = nextSequenceNumber(this.seqNumSend);
        return packet;
    }
    async buildEncryptedChannelDataPacket(chunk, channel) {
        if (!this.encryptCipher)
            throw new Error('Encryption not initialized');
        const cipher = this.activeCipherC2S;
        const packet = await SSHPacketBuilder.buildWithPayloadWriter(chunk.payloadLength, (packet, offset) => channel.writeChannelDataPayload(packet, offset, chunk.source, chunk.sourceOffset, chunk.bytesConsumed), cipher.blockSize, (data, seq, aad) => this.encryptCipher.encrypt(data, seq, aad), this.seqNumSend, cipher.aead, this.encryptMac ? (packetData, seq) => this.encryptMac.sign(packetData, seq) : undefined);
        this.seqNumSend = nextSequenceNumber(this.seqNumSend);
        return packet;
    }
    async processPackets() {
        while (!this.closed) {
            const cipher = this.decryptCipher ? this.activeCipherS2C : null;
            const blockSize = cipher ? cipher.blockSize : 8;
            const hasAuthTag = !!cipher?.aead;
            const macLength = this.decryptCipher && !hasAuthTag ? this.decryptMac?.length ?? 0 : 0;
            try {
                const packet = await this.packetParser.nextPacket(blockSize, this.decryptCipher
                    ? (data, seq, aad, commit) => this.decryptCipher.decrypt(data, seq, aad, commit)
                    : (data) => data, hasAuthTag, macLength, this.decryptMac
                    ? (packet, mac, seq) => this.decryptMac.verify(packet, seq, mac)
                    : undefined);
                if (this.closed)
                    return;
                if (!packet)
                    break;
                await this.handlePacket(packet);
            }
            catch (error) {
                this.sendError(`数据包处理异常: ${error.message || error}`, 'packet_error');
                this.close();
                return;
            }
        }
    }
    async handlePacket(packet) {
        const msgType = packet.payload[0];
        if (msgType === SSH_MSG_DISCONNECT) {
            this.sendStatus('服务器断开连接', 'remote_closed');
            this.close(true);
            return;
        }
        if (msgType === SSH_MSG_IGNORE || msgType === SSH_MSG_DEBUG)
            return;
        if (msgType === SSH_MSG_GLOBAL_REQUEST) {
            await this.handleGlobalRequest(packet.payload);
            return;
        }
        if (msgType === SSH_MSG_REQUEST_SUCCESS || msgType === SSH_MSG_REQUEST_FAILURE || msgType === SSH_MSG_UNIMPLEMENTED) {
            return;
        }
        if (msgType === SSH_MSG_KEXINIT && (this.state === 'ready' || this.state === 'shell' || this.state === 'shell-requested' || this.state === 'exec-requested')) {
            this.sendError('服务器发起密钥重协商，当前版本暂不支持，请重新连接', 'rekey_unsupported');
            this.close();
            return;
        }
        if (this.state === 'kex') {
            await this.handleKEXPacket(msgType, packet.payload);
        }
        else if (this.state === 'auth') {
            await this.handleAuthPacket(msgType, packet.payload);
        }
        else if (this.state === 'shell' || this.state === 'shell-requested' || this.state === 'exec-requested' || this.state === 'ready') {
            await this.handleSessionPacket(msgType, packet.payload);
        }
    }
    async handleGlobalRequest(payload) {
        const name = packetString(payload, 1);
        const flagOffset = 5 + name.length;
        if (payload.length <= flagOffset)
            throw new Error('Truncated SSH global request');
        const requestName = this.textDecoder.decode(name);
        const wantReply = payload[flagOffset] !== 0;
        if (requestName === 'keepalive@openssh.com') {
            if (wantReply)
                await this.sendEncrypted(Uint8Array.of(SSH_MSG_REQUEST_SUCCESS));
            return;
        }
        if (wantReply)
            await this.sendEncrypted(Uint8Array.of(SSH_MSG_REQUEST_FAILURE));
    }
    async handleKEXPacket(msgType, payload) {
        switch (msgType) {
            case SSH_MSG_KEXINIT: {
                if (this.kexInitRemote) {
                    this.fail('重复的密钥交换初始化报文', 'algorithm_error');
                    return;
                }
                this.kexInitRemote = payload;
                try {
                    const serverKex = parseKEXInit(payload);
                    const clientKex = parseKEXInit(this.kexInitLocal);
                    this.negotiatedKexAlgorithm = negotiate(filterExtInfo(clientKex.kexAlgorithms), filterExtInfo(serverKex.kexAlgorithms), 'KEX algorithm');
                    this.negotiatedHostKeyAlgorithm = negotiate(clientKex.hostKeyAlgorithms, serverKex.hostKeyAlgorithms, 'host key algorithm');
                    const cipherC2S = negotiate(clientKex.encryptionC2S, serverKex.encryptionC2S, 'C2S cipher');
                    const cipherS2C = negotiate(clientKex.encryptionS2C, serverKex.encryptionS2C, 'S2C cipher');
                    const macC2S = getCipherSpec(cipherC2S).aead ? 'none' : negotiate(getMacAlgorithmsForCipher(cipherC2S), serverKex.macC2S, 'C2S MAC');
                    const macS2C = getCipherSpec(cipherS2C).aead ? 'none' : negotiate(getMacAlgorithmsForCipher(cipherS2C), serverKex.macS2C, 'S2C MAC');
                    this.negotiatedCipherC2S = cipherC2S;
                    this.negotiatedCipherS2C = cipherS2C;
                    this.negotiatedMacC2S = macC2S;
                    this.negotiatedMacS2C = macS2C;
                    await this.sendKEXECDHInit();
                }
                catch (error) {
                    this.fail(`算法协商失败: ${error.message || error}`, 'algorithm_error');
                }
                break;
            }
            case SSH_MSG_KEX_ECDH_REPLY:
                await this.handleECDHReply(payload);
                break;
            case SSH_MSG_NEWKEYS:
                this.activateReceiveKeys();
                this.state = 'auth';
                try {
                    await this.sendServiceRequest();
                }
                catch (error) {
                    this.fail(`SERVICE_REQUEST 失败: ${error.message || error}`, 'service_error');
                }
                break;
            default:
                break;
        }
    }
    async handleECDHReply(payload) {
        if (this.pendingReceiveKeys)
            throw new Error('Duplicate SSH key exchange reply');
        const { hostKey, serverRawPublicKey, signature } = ECDHKeyExchange.parseReply(payload);
        let presentedKey;
        try {
            if (!this.negotiatedHostKeyAlgorithm)
                throw new Error('Host key algorithm not negotiated');
            assertHostKeyAlgorithm(this.negotiatedHostKeyAlgorithm, hostKey, signature);
            presentedKey = await parsePresentedHostKey(hostKey);
        }
        catch (error) {
            this.fail('主机密钥或证书无效，连接已终止', 'host_key_invalid');
            return;
        }
        if (this.closed)
            return;
        if (!this.negotiatedKexAlgorithm || !this.kexRawPublicKey)
            throw new Error('KEX reply received before KEX init was sent');
        let sharedSecret;
        if (isCurve25519KEXAlgorithm(this.negotiatedKexAlgorithm)) {
            if (!this.curve25519KeyPair)
                throw new Error('Curve25519 key pair not initialized');
            sharedSecret = await Curve25519KeyExchange.computeSharedSecret(this.curve25519KeyPair.privateKey, serverRawPublicKey);
        }
        else if (this.negotiatedKexAlgorithm === KEX_ALGORITHM_ECDH_NISTP256) {
            if (!this.ecdhKeyPair)
                throw new Error('ECDH key pair not initialized');
            sharedSecret = await ECDHKeyExchange.computeSharedSecret(this.ecdhKeyPair.privateKey, serverRawPublicKey);
        }
        else {
            throw new Error(`Unsupported KEX algorithm: ${this.negotiatedKexAlgorithm}`);
        }
        try {
            const H = isCurve25519KEXAlgorithm(this.negotiatedKexAlgorithm)
                ? await Curve25519KeyExchange.computeExchangeHash(this.transport.getLocalVersion(), this.transport.getRemoteVersion(), this.kexInitLocal, this.kexInitRemote, hostKey, this.kexRawPublicKey, serverRawPublicKey, sharedSecret)
                : await ECDHKeyExchange.computeExchangeHash(this.transport.getLocalVersion(), this.transport.getRemoteVersion(), this.kexInitLocal, this.kexInitRemote, hostKey, this.kexRawPublicKey, serverRawPublicKey, sharedSecret);
            if (this.closed)
                return;
            try {
                const verified = await verifySSHSignature(presentedKey.publicKeyBlob, signature, H);
                if (this.closed)
                    return;
                if (!verified) {
                    this.fail('主机密钥签名验证失败，连接已终止', 'host_key_invalid');
                    return;
                }
            }
            catch (error) {
                if (this.closed)
                    return;
                this.fail('主机密钥或证书无效，连接已终止', 'host_key_invalid');
                return;
            }
            this.hostKeyType = presentedKey.keyType;
            this.hostKeyFingerprint = await fingerprintHostKey(presentedKey.publicKeyBlob);
            if (this.closed)
                return;
            if (this.expectedFingerprint && this.expectedFingerprint !== this.hostKeyFingerprint) {
                this.sendStatus('主机密钥指纹与已保存的不一致，连接已阻断', 'host_key_changed');
                try {
                    this.ws.send(JSON.stringify({
                        type: 'host_key_changed', host: this.config.host, port: this.config.port,
                        expectedFingerprint: this.expectedFingerprint, fingerprint: this.hostKeyFingerprint,
                        keyType: this.hostKeyType
                    }));
                }
                catch (_) { }
                this.close();
                return;
            }
            if (!this.expectedFingerprint) {
                this.sendStatus(`首次连接，服务器指纹: ${this.hostKeyFingerprint} (${this.hostKeyType})`, 'host_key_first_seen');
                try {
                    this.ws.send(JSON.stringify({
                        type: 'host_key_verified', host: this.config.host, port: this.config.port,
                        fingerprint: this.hostKeyFingerprint, keyType: this.hostKeyType, firstSeen: true
                    }));
                }
                catch (_) { }
                this.config.onHostKey?.({
                    fingerprint: this.hostKeyFingerprint, keyType: this.hostKeyType,
                    host: this.config.host, port: this.config.port
                });
            }
            else {
                this.sendStatus(`主机密钥验证通过 (${this.hostKeyType})`, 'host_key_accepted');
            }
            if (!this.sessionID)
                this.sessionID = H;
            const cipherC2S = getCipherSpec(this.negotiatedCipherC2S);
            const cipherS2C = getCipherSpec(this.negotiatedCipherS2C);
            const macC2S = getMacSpec(this.negotiatedMacC2S);
            const macS2C = getMacSpec(this.negotiatedMacS2C);
            const derivedKeys = await KeyDerivation.deriveKeys(sharedSecret, H, this.sessionID, cipherC2S.ivLength, cipherS2C.ivLength, macC2S.keyLength, macS2C.keyLength);
            if (this.closed) {
                this.clearKeyMaterial(derivedKeys);
                return;
            }
            await this.sendNewKeys(derivedKeys);
        }
        finally {
            sharedSecret.fill(0);
        }
    }
    async sendNewKeys(keys) {
        const cipherC2S = getCipherSpec(this.negotiatedCipherC2S);
        const cipherS2C = getCipherSpec(this.negotiatedCipherS2C);
        const encKeyC2S = keys.encKeyClientToServer.subarray(0, cipherC2S.keyLength);
        const encKeyS2C = keys.encKeyServerToClient.subarray(0, cipherS2C.keyLength);
        const encrypt = cipherC2S.aead
            ? new SSHAESGCMCipher(encKeyC2S, keys.ivClientToServer)
            : new SSHAESCTRCipher(encKeyC2S, keys.ivClientToServer);
        const decrypt = cipherS2C.aead
            ? new SSHAESGCMCipher(encKeyS2C, keys.ivServerToClient)
            : new SSHAESCTRCipher(encKeyS2C, keys.ivServerToClient);
        const encryptMac = cipherC2S.aead || this.negotiatedMacC2S === 'none'
            ? null : new SSHHMAC(this.negotiatedMacC2S, keys.integrityKeyC2S);
        const decryptMac = cipherS2C.aead || this.negotiatedMacS2C === 'none'
            ? null : new SSHHMAC(this.negotiatedMacS2C, keys.integrityKeyS2C);
        try {
            await encrypt.init();
            await decrypt.init();
            await encryptMac?.init();
            await decryptMac?.init();
        }
        finally {
            this.clearKeyMaterial(keys);
        }
        if (this.closed)
            throw new Error('SSH session closed during key exchange');
        const payload = Uint8Array.of(SSH_MSG_NEWKEYS);
        await this.sendEncryptedPacket(async () => {
            if (this.encryptCipher)
                return this.buildEncryptedPacket(payload);
            const packet = await SSHPacketBuilder.build(payload, 8, null, this.seqNumSend);
            this.seqNumSend = nextSequenceNumber(this.seqNumSend);
            return packet;
        }, undefined, () => {
            this.encryptCipher = encrypt;
            this.encryptMac = encryptMac;
            this.activeCipherC2S = cipherC2S;
        });
        if (this.closed)
            throw new Error('SSH session closed during key exchange');
        this.pendingReceiveKeys = { cipher: decrypt, mac: decryptMac, spec: cipherS2C };
    }
    activateReceiveKeys() {
        const pending = this.pendingReceiveKeys;
        if (!pending)
            throw new Error('SSH NEWKEYS arrived before verified key exchange');
        this.pendingReceiveKeys = null;
        this.decryptCipher = pending.cipher;
        this.decryptMac = pending.mac;
        this.activeCipherS2C = pending.spec;
    }
    clearKeyMaterial(keys) {
        keys.ivClientToServer.fill(0);
        keys.ivServerToClient.fill(0);
        keys.encKeyClientToServer.fill(0);
        keys.encKeyServerToClient.fill(0);
        keys.integrityKeyC2S.fill(0);
        keys.integrityKeyS2C.fill(0);
    }
    async sendServiceRequest() {
        await this.sendEncrypted(concat(Uint8Array.of(SSH_MSG_SERVICE_REQUEST), encodeString('ssh-userauth')));
    }
    async authenticate() {
        this.activeAuthMethod = 'none';
        this.attemptedAuthMethods.add('none');
        await this.sendEncrypted(SSHAuth.buildNoneAuthRequest(this.config.username));
    }
    canUseAuthMethod(method) {
        if (this.config.authMethod === 'none')
            return method === 'none';
        switch (method) {
            case 'none': return true;
            case 'publickey': return this.config.authMethod === 'publickey' && Boolean(this.config.privateKey && this.sessionID);
            case 'password': return typeof this.config.password === 'string' && (this.config.authMethod !== 'publickey' || this.attemptedAuthMethods.has('publickey'));
        }
    }
    selectNextAuthMethod(allowedMethods, previousMethod) {
        const configuredFirst = this.config.authMethod === 'publickey'
            ? ['publickey', 'password'] : ['password'];
        const effective = previousMethod === 'none' && allowedMethods.length === 0 ? configuredFirst : allowedMethods;
        const candidates = configuredFirst.filter((method) => effective.includes(method) && !this.attemptedAuthMethods.has(method) && this.canUseAuthMethod(method));
        return candidates.find((method) => method !== previousMethod) ?? candidates[0] ?? null;
    }
    async authenticateWithMethod(method) {
        if (this.attemptedAuthMethods.has(method) || !this.canUseAuthMethod(method))
            return false;
        let authRequest;
        switch (method) {
            case 'none':
                authRequest = SSHAuth.buildNoneAuthRequest(this.config.username);
                break;
            case 'publickey':
                this.sendStatus('正在使用密钥认证...', 'auth_public_key');
                authRequest = await SSHAuth.buildPublicKeyAuthRequest(this.config.username, this.config.privateKey, this.sessionID, this.serverSigAlgs, false);
                break;
            case 'password':
                authRequest = SSHAuth.buildPasswordAuthRequest(this.config.username, this.config.password ?? '');
                break;
        }
        this.activeAuthMethod = method;
        this.attemptedAuthMethods.add(method);
        await this.sendEncrypted(authRequest);
        return true;
    }
    failAuthentication(message, event) {
        this.activeAuthMethod = null;
        this.sendError(message ?? '认证失败：用户名、凭据无效', event ?? 'auth_failed');
        this.close(true);
    }
    async handleAuthPacket(msgType, payload) {
        switch (msgType) {
            case SSH_MSG_EXT_INFO:
                if (this.serverSigAlgs.length > 0)
                    return;
                try {
                    this.serverSigAlgs = parseServerSigAlgs(payload);
                }
                catch {
                    this.serverSigAlgs = [];
                }
                return;
            case SSH_MSG_SERVICE_ACCEPT:
                this.sendStatus('认证服务已接受，正在认证...', 'auth_service_accepted');
                await this.authenticate();
                break;
            case SSH_MSG_USERAUTH_SUCCESS:
                this.activeAuthMethod = null;
                this.sendStatus('认证成功', 'auth_success');
                this.startKeepalive();
                this.state = 'shell';
                await this.openShell();
                break;
            case SSH_MSG_USERAUTH_FAILURE: {
                let allowedMethods = [];
                let partialSuccess = false;
                try {
                    const result = SSHAuth.handleResponse(payload);
                    allowedMethods = result.allowedMethods ?? [];
                    partialSuccess = result.partialSuccess === true;
                }
                catch {
                    this.failAuthentication('服务器发送了无效的认证失败响应', 'auth_protocol_error');
                    break;
                }
                if (this.config.authMethod === 'none') {
                    this.failAuthentication('服务器拒绝无认证（none）登录', 'auth_none_rejected');
                    break;
                }
                const previousMethod = this.activeAuthMethod;
                if (partialSuccess) {
                    this.attemptedAuthMethods.clear();
                }
                else if (previousMethod && allowedMethods.includes(previousMethod) &&
                    (previousMethod === 'password' || previousMethod === 'publickey') &&
                    this.config.authMethod === previousMethod) {
                    this.failAuthentication(undefined, 'auth_failed');
                    break;
                }
                const nextMethod = this.selectNextAuthMethod(allowedMethods, previousMethod);
                if (nextMethod && await this.authenticateWithMethod(nextMethod))
                    break;
                this.failAuthentication(undefined, 'auth_failed');
                break;
            }
            case SSH_MSG_USERAUTH_INFO_REQUEST:
                if (this.activeAuthMethod === 'password') {
                    this.failAuthentication('服务器要求修改过期密码，当前版本暂不支持', 'auth_password_change_required');
                }
                else if (this.activeAuthMethod === null) {
                    this.failAuthentication('服务器要求 keyboard-interactive 认证，当前版本暂不支持', 'auth_interactive_required');
                }
                else {
                    this.failAuthentication('服务器返回了意外的认证消息', 'auth_protocol_error');
                }
                break;
            default:
                break;
        }
    }
    async openShell() {
        await this.sendEncrypted(this.shellChannel.buildOpenSession(0));
    }
    getChannelIDFromPayload(payload) {
        if (payload.length < 5)
            throw new Error('Truncated SSH channel ID');
        return readUint32(payload, 1);
    }
    async handleSessionPacket(msgType, payload) {
        switch (msgType) {
            case SSH_MSG_CHANNEL_OPEN_CONFIRMATION: {
                const channelID = this.getChannelIDFromPayload(payload);
                const channel = this.channels.get(channelID);
                if (!channel)
                    return;
                channel.handleOpenConfirmation(payload);
                if (channel === this.sftpChannel) {
                    await this.sendEncrypted(channel.buildSubsystemRequest('sftp'));
                }
                else if (channel === this.shellChannel) {
                    if (this.execCommand) {
                        // exec 模式只发送一条 exec 请求，等待 CHANNEL_SUCCESS 后直接进入输出阶段，
                        // 不能继续发送 shell 请求（否则服务器会以 CHANNEL_FAILURE 拒绝）。
                        this.state = 'exec-requested';
                        await this.sendEncrypted(this.shellChannel.buildExecRequest(this.execCommand));
                    }
                    else {
                        await this.sendEncrypted(this.shellChannel.buildPTYRequest(this.terminalSize.cols, this.terminalSize.rows));
                    }
                }
                break;
            }
            case SSH_MSG_CHANNEL_OPEN_FAILURE: {
                const channelID = this.getChannelIDFromPayload(payload);
                const description = this.textDecoder.decode(packetString(payload, 9));
                this.channels.delete(channelID);
                if (this.sftpChannel && channelID === this.sftpChannel.getLocalChannelID()) {
                    this.failSftp(new Error(`SFTP 通道打开被拒绝${description ? `: ${description}` : ''}`));
                }
                else if (channelID === 0) {
                    this.fail(`通道打开被拒绝${description ? `: ${description}` : ''}`, 'channel_rejected');
                }
                break;
            }
            case SSH_MSG_CHANNEL_SUCCESS: {
                const channelID = this.getChannelIDFromPayload(payload);
                if (this.sftpChannel && channelID === this.sftpChannel.getLocalChannelID()) {
                    // 不能在 readLoop 内 await SFTP 版本握手：VERSION 响应需要 readLoop 继续
                    // 读取。这里只发起初始化，让后续 CHANNEL_DATA 通过 feed/processReceivedPackets
                    // 推进 SFTP 握手；否则 readLoop 被阻塞，终端也会看起来“卡死”。
                    void this.initSftp();
                }
                else if (channelID === this.shellChannel.getLocalChannelID() && this.state === 'exec-requested') {
                    this.state = 'ready';
                }
                else if (channelID === this.shellChannel.getLocalChannelID() && this.state === 'shell') {
                    await this.sendEncrypted(this.shellChannel.buildShellRequest());
                    this.state = 'shell-requested';
                }
                else if (channelID === this.shellChannel.getLocalChannelID() && this.state === 'shell-requested') {
                    this.state = 'ready';
                    this.onShellReady();
                }
                break;
            }
            case SSH_MSG_CHANNEL_FAILURE: {
                const channelID = this.getChannelIDFromPayload(payload);
                if (this.sftpChannel && channelID === this.sftpChannel.getLocalChannelID()) {
                    this.failSftp(new Error('SFTP subsystem 请求被拒绝'));
                }
                else if (channelID === this.shellChannel.getLocalChannelID() && this.state === 'exec-requested') {
                    this.fail('SSH exec 请求被拒绝', 'exec_rejected');
                }
                else if (channelID === this.shellChannel.getLocalChannelID()) {
                    this.fail('PTY 或 Shell 请求被拒绝', 'pty_shell_rejected');
                }
                break;
            }
            case SSH_MSG_CHANNEL_DATA: {
                const channelID = this.getChannelIDFromPayload(payload);
                const channel = this.channels.get(channelID);
                if (!channel)
                    return;
                if (channel === this.sftpChannel) {
                    const data = channel.handleChannelData(payload);
                    try {
                        this.sftpClient?.feed(data);
                        this.sftpClient?.processReceivedPackets();
                    }
                    catch (error) {
                        this.failSftp(error instanceof Error ? error : new Error(String(error)));
                    }
                    this.queueLocalWindowAdjust(data.length, channel);
                    return;
                }
                if (channel !== this.shellChannel)
                    return;
                if (this.state === 'shell-requested' || this.state === 'shell' || this.state === 'exec-requested') {
                    this.state = 'ready';
                    this.onShellReady();
                }
                const outputData = channel.handleChannelData(payload);
                if (this.state === 'ready') {
                    this.sendOutput(outputData);
                    this.queueLocalWindowAdjust(outputData.length, channel);
                }
                break;
            }
            case SSH_MSG_CHANNEL_EXTENDED_DATA: {
                const channelID = this.getChannelIDFromPayload(payload);
                const channel = this.channels.get(channelID);
                if (!channel || channel !== this.shellChannel)
                    return;
                const stderrData = packetString(payload, 9);
                if (this.state === 'ready') {
                    this.sendOutput(stderrData);
                    this.queueLocalWindowAdjust(stderrData.length, channel);
                }
                break;
            }
            case SSH_MSG_CHANNEL_WINDOW_ADJUST: {
                const channelID = this.getChannelIDFromPayload(payload);
                const channel = this.channels.get(channelID);
                if (channel) {
                    channel.handleWindowAdjust(payload);
                    this.wakeWindowWaiters();
                }
                break;
            }
            case SSH_MSG_CHANNEL_EOF:
            case SSH_MSG_CHANNEL_CLOSE: {
                const channelID = this.getChannelIDFromPayload(payload);
                if (this.sftpChannel && channelID === this.sftpChannel.getLocalChannelID()) {
                    this.failSftp(new Error('SFTP 通道已关闭'));
                }
                else if (channelID === this.shellChannel.getLocalChannelID()) {
                    this.sendStatus('会话已结束', 'session_ended');
                    this.close(true);
                }
                break;
            }
            case SSH_MSG_CHANNEL_REQUEST: {
                const reqChannelID = this.getChannelIDFromPayload(payload);
                const reqType = packetString(payload, 5);
                const name = this.textDecoder.decode(reqType);
                const offset = 10 + reqType.length;
                if (name === 'exit-status' && payload.length >= offset + 4) {
                    try {
                        this.ws.send(JSON.stringify({ type: 'exec_exit', code: readUint32(payload, offset) }));
                    }
                    catch (_) { }
                }
                else if (name === 'exit-signal') {
                    try {
                        this.ws.send(JSON.stringify({ type: 'exec_exit', code: 1 }));
                    }
                    catch (_) { }
                }
                void reqChannelID;
                break;
            }
            default:
                break;
        }
    }
    onShellReady() {
        this.sendStatus('Shell 已就绪', 'shell_ready');
    }
    sendStatus(message, event) {
        try {
            this.ws.send(JSON.stringify({ type: 'status', message, event }));
        }
        catch (_) { }
    }
    sendError(message, event) {
        try {
            this.ws.send(JSON.stringify({ type: 'error', message, event }));
        }
        catch (_) { }
    }
    sendOutput(data) {
        try {
            this.ws.send(data);
        }
        catch (_) { }
    }
    fail(message, event) {
        this.sendError(message, event);
        this.close();
    }
    wakeWindowWaiters() {
        const waiters = this.windowWaiters;
        this.windowWaiters = [];
        for (const wake of waiters)
            wake();
    }
    async handleWebSocketMessage(data) {
        if (typeof data === 'string') {
            let parsed = null;
            if (data.charCodeAt(0) === 123) {
                try {
                    parsed = JSON.parse(data);
                }
                catch (_) { }
            }
            if (parsed && typeof parsed === 'object') {
                if (parsed.type === 'ping') {
                    const id = typeof parsed.id === 'string' && parsed.id.length <= 128 ? parsed.id : undefined;
                    try {
                        this.ws.send(JSON.stringify({ type: 'pong', ...(id ? { id } : {}) }));
                    }
                    catch (_) { }
                    return;
                }
                if (parsed.type === 'resize') {
                    await this.handleResize(parsed.cols, parsed.rows);
                    return;
                }
            }
            if (this.state !== 'ready')
                return;
            this.enqueueChannelData(this.textEncoder.encode(data));
            return;
        }
        if (this.state !== 'ready')
            return;
        const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
        this.enqueueChannelData(bytes);
    }
    enqueueChannelData(data) {
        if (data.length === 0)
            return;
        if (this.channelDataQueueBytes + data.length > MAX_INPUT_QUEUE_BYTES) {
            this.fail('终端输入积压过多（客户端可能已无响应），连接已关闭', 'input_backlog_closed');
            return;
        }
        this.channelDataQueueBytes += data.length;
        this.channelDataQueue.push(data);
        void this.flushChannelDataQueue();
    }
    async flushChannelDataQueue() {
        if (this.channelDataFlushInProgress || this.closed)
            return;
        this.channelDataFlushInProgress = true;
        try {
            while (!this.closed && this.channelDataQueueHead < this.channelDataQueue.length) {
                const current = this.channelDataQueue[this.channelDataQueueHead];
                const chunk = this.shellChannel.takeChannelDataChunk(current, this.channelDataQueueOffset);
                if (!chunk) {
                    await new Promise((resolve) => {
                        this.windowWaiters.push(resolve);
                        setTimeout(resolve, 3000);
                    });
                    if (this.closed)
                        break;
                    continue;
                }
                await this.sendEncryptedChannelData(chunk, this.shellChannel);
                if (this.closed)
                    break;
                this.channelDataQueueOffset += chunk.bytesConsumed;
                if (this.channelDataQueueOffset >= current.length) {
                    this.channelDataQueueHead++;
                    this.channelDataQueueOffset = 0;
                    this.channelDataQueueBytes -= current.length;
                }
            }
            if (this.channelDataQueueHead > 0) {
                this.channelDataQueue = this.channelDataQueue.slice(this.channelDataQueueHead);
                this.channelDataQueueHead = 0;
            }
        }
        catch (error) {
            if (!this.closed)
                this.fail(`发送数据失败: ${error.message || error}`, 'send_data_failed');
        }
        finally {
            this.channelDataFlushInProgress = false;
        }
    }
    async handleResize(cols, rows) {
        const size = normalizeTerminalSize(cols, rows);
        if (!size)
            return;
        this.terminalSize = size;
        if (this.state !== 'ready')
            return;
        await this.sendEncrypted(this.shellChannel.buildWindowChange(this.terminalSize.cols, this.terminalSize.rows));
    }
    // ── SFTP（按需在已有 SSH 会话上打开 subsystem 通道） ──────────────────────
    async initSftp() {
        try {
            const channel = this.sftpChannel;
            if (!channel)
                throw new Error('SFTP channel missing');
            const client = new SFTPClient();
            this.sftpClient = client;
            client.setSendCallback((data) => {
                this.sftpSendChain = this.sftpSendChain
                    .then(() => this.sendChannelData(channel, data))
                    .catch((error) => this.failSftp(error instanceof Error ? error : new Error(String(error))));
            });
            const versionPromise = client.waitForVersion();
            this.sftpSendChain = this.sftpSendChain.then(() => this.sendChannelData(channel, client.buildInit()));
            await versionPromise;
            this.sftpReady = true;
            this.sendStatus('SFTP 已就绪', 'sftp_ready');
            const resolve = this.sftpReadyResolver;
            this.sftpReadyResolver = null;
            this.sftpReadyRejecter = null;
            resolve?.();
        }
        catch (error) {
            this.failSftp(error instanceof Error ? error : new Error(String(error)));
        }
    }
    failSftp(error) {
        try {
            this.sftpClient?.dispose(error);
        }
        catch (_) { }
        this.sftpClient = null;
        this.sftpReady = false;
        const reject = this.sftpReadyRejecter;
        this.sftpReadyResolver = null;
        this.sftpReadyRejecter = null;
        reject?.(error);
    }
    async ensureSftp() {
        if (this.closed)
            throw new Error('SSH session closed');
        if (this.sftpReady && this.sftpClient)
            return;
        if (!this.sftpConnecting) {
            this.sftpConnecting = new Promise((resolve, reject) => {
                this.sftpReadyResolver = resolve;
                this.sftpReadyRejecter = reject;
                try {
                    const channel = new SSHChannel(SSH_CHANNEL_DEFAULT_MAX_PACKET_SIZE);
                    this.sftpChannel = channel;
                    this.channels.set(1, channel);
                    this.sendEncrypted(channel.buildOpenSession(1)).catch((error) => {
                        this.failSftp(error instanceof Error ? error : new Error(String(error)));
                    });
                }
                catch (error) {
                    this.failSftp(error instanceof Error ? error : new Error(String(error)));
                }
            });
        }
        try {
            await this.sftpConnecting;
        }
        finally {
            this.sftpConnecting = null;
        }
    }
    async sendChannelData(channel, data) {
        let offset = 0;
        while (offset < data.length) {
            if (this.closed)
                throw new Error('SSH session closed');
            const chunk = channel.takeChannelDataChunk(data, offset);
            if (!chunk) {
                await new Promise((resolve) => {
                    this.windowWaiters.push(resolve);
                    setTimeout(resolve, 3000);
                });
                continue;
            }
            await this.sendEncryptedChannelData(chunk, channel);
            offset += chunk.bytesConsumed;
        }
    }
    async requireSftp() {
        await this.ensureSftp();
        if (!this.sftpClient || !this.sftpReady)
            throw new Error('SFTP 尚未就绪');
        return this.sftpClient;
    }
    describeSftpResponse(client, response, prefix) {
        if (response[0] === SSH_FXP_STATUS) {
            const status = client.parseStatusResponse(response);
            if (status.code !== 0)
                return `${prefix}: ${status.message}`;
            return prefix;
        }
        return prefix;
    }
    ensureSftpStatus(client, response, action) {
        if (response[0] !== SSH_FXP_STATUS)
            throw new Error(`${action}: 意外的响应类型 ${response[0]}`);
        const status = client.parseStatusResponse(response);
        if (status.code !== 0)
            throw new Error(`${action}: ${status.message}`);
    }
    async resolveSftpPath(client, path) {
        const p = String(path ?? '.').trim() || '.';
        if (p.startsWith('/'))
            return p;
        const response = await client.realpath(p);
        if (response[0] !== SSH_FXP_NAME) {
            throw new Error(this.describeSftpResponse(client, response, '路径解析失败'));
        }
        const entries = client.parseNameResponse(response);
        if (!entries.length)
            throw new Error('路径解析失败');
        return entries[0].filename;
    }
    async resolveSftpCreatePath(client, path) {
        const raw = String(path ?? '').trim();
        if (raw.startsWith('/'))
            return raw;
        const base = await this.resolveSftpPath(client, '.');
        return `${base.replace(/\/+$/, '')}/${raw}`;
    }
    async sftpList(path = '.') {
        const client = await this.requireSftp();
        const resolved = await this.resolveSftpPath(client, path);
        const dirResponse = await client.openDir(resolved);
        if (dirResponse[0] !== SSH_FXP_HANDLE) {
            throw new Error(this.describeSftpResponse(client, dirResponse, '打开目录失败'));
        }
        const handle = client.parseHandleResponse(dirResponse);
        try {
            const result = await client.listAllEntries(handle, 2000);
            const entries = result.entries
                .filter((entry) => entry.filename !== '.' && entry.filename !== '..')
                .map((entry) => {
                const permissions = entry.attrs.permissions ?? 0;
                return {
                    name: entry.filename,
                    type: getFileTypeFromPermissions(permissions),
                    size: entry.attrs.size ?? 0,
                    mtime: entry.attrs.mtime ?? 0,
                    mode: (permissions & 0o777).toString(8).padStart(3, '0'),
                };
            });
            return { path: resolved, isTruncated: result.isTruncated, entries };
        }
        finally {
            await client.closeHandle(handle).catch(() => { });
        }
    }
    async sftpStat(path) {
        const client = await this.requireSftp();
        const resolved = await this.resolveSftpPath(client, path);
        const response = await client.stat(resolved);
        if (response[0] === SSH_FXP_STATUS) {
            throw new Error(this.describeSftpResponse(client, response, '读取文件属性失败'));
        }
        const attrs = client.parseAttrsResponse(response);
        const permissions = attrs.permissions ?? 0;
        return {
            path: resolved,
            size: attrs.size ?? 0,
            type: getFileTypeFromPermissions(permissions),
            mtime: attrs.mtime ?? 0,
        };
    }
    async sftpRead(path, offset = 0, length = 256 * 1024) {
        const client = await this.requireSftp();
        const resolved = await this.resolveSftpPath(client, path);
        const openResponse = await client.openFile(resolved, SSH_FXF_READ);
        if (openResponse[0] !== SSH_FXP_HANDLE) {
            throw new Error(this.describeSftpResponse(client, openResponse, '打开文件失败'));
        }
        const handle = client.parseHandleResponse(openResponse);
        try {
            const response = await client.readFile(handle, offset, length);
            if (response[0] === SSH_FXP_STATUS) {
                const status = client.parseStatusResponse(response);
                if (status.code === 1)
                    return new Uint8Array(0); // SSH_FX_EOF
                throw new Error(`读取文件失败: ${status.message}`);
            }
            if (response[0] !== SSH_FXP_DATA)
                throw new Error(`读取文件失败: 意外的响应类型 ${response[0]}`);
            return client.parseDataResponse(response);
        }
        finally {
            await client.closeHandle(handle).catch(() => { });
        }
    }
    async sftpWrite(path, offset, data) {
        const client = await this.requireSftp();
        const resolved = await this.resolveSftpCreatePath(client, path);
        const flags = offset === 0
            ? SSH_FXF_WRITE | SSH_FXF_CREAT | SSH_FXF_TRUNC
            : SSH_FXF_WRITE;
        const openResponse = await client.openFile(resolved, flags, 0o644);
        if (openResponse[0] !== SSH_FXP_HANDLE) {
            throw new Error(this.describeSftpResponse(client, openResponse, '打开文件失败'));
        }
        const handle = client.parseHandleResponse(openResponse);
        try {
            let position = offset;
            const chunkSize = 32768;
            for (let i = 0; i < data.length; i += chunkSize) {
                const part = data.subarray(i, i + chunkSize);
                const response = await client.writeFile(handle, position, part);
                this.ensureSftpStatus(client, response, '写入文件失败');
                position += part.length;
            }
            return { path: resolved, offset: position };
        }
        finally {
            await client.closeHandle(handle).catch(() => { });
        }
    }
    async sftpMkdir(path) {
        const client = await this.requireSftp();
        const resolved = await this.resolveSftpCreatePath(client, path);
        const response = await client.mkdir(resolved, 0o755);
        this.ensureSftpStatus(client, response, '创建目录失败');
        return { path: resolved };
    }
    async sftpRemove(path) {
        const client = await this.requireSftp();
        const resolved = await this.resolveSftpPath(client, path);
        const lstatResponse = await client.lstat(resolved);
        let isDir = false;
        if (lstatResponse[0] !== SSH_FXP_STATUS) {
            try {
                const attrs = client.parseAttrsResponse(lstatResponse);
                isDir = getFileTypeFromPermissions(attrs.permissions ?? 0) === 'dir';
            }
            catch (_) { }
        }
        else {
            throw new Error(this.describeSftpResponse(client, lstatResponse, '读取文件属性失败'));
        }
        const response = isDir ? await client.rmdir(resolved) : await client.removeFile(resolved);
        this.ensureSftpStatus(client, response, isDir ? '删除目录失败' : '删除文件失败');
        return { path: resolved, type: isDir ? 'dir' : 'file' };
    }
    async sftpRename(oldPath, newPath) {
        const client = await this.requireSftp();
        const resolvedOld = await this.resolveSftpPath(client, oldPath);
        let resolvedNew = String(newPath ?? '').trim();
        if (!resolvedNew.startsWith('/')) {
            const dir = resolvedOld.slice(0, resolvedOld.lastIndexOf('/') + 1) || '/';
            resolvedNew = `${dir.replace(/\/+$/, '')}/${resolvedNew}`;
        }
        const response = await client.rename(resolvedOld, resolvedNew);
        this.ensureSftpStatus(client, response, '重命名失败');
        return { oldPath: resolvedOld, newPath: resolvedNew };
    }
    async sendEncrypted(payload) {
        if (this.closed)
            throw new Error('SSH session closed');
        await this.sendEncryptedPacket(() => this.buildEncryptedPacket(payload));
    }
    async sendEncryptedChannelData(chunk, channel) {
        if (this.closed)
            throw new Error('SSH session closed');
        await this.sendEncryptedPacket(() => {
            if (channel.isClosed() || this.channels.get(channel.getLocalChannelID()) !== channel) {
                throw new Error('SSH channel closed while writing');
            }
            return this.buildEncryptedChannelDataPacket(chunk, channel);
        });
    }
    async sendEncryptedPacket(buildPacket, beforeWrite, afterWrite) {
        this.sendMutexPendingCount++;
        const operation = this.sendMutex.then(async () => {
            if (this.closed)
                throw new Error('SSH session closed');
            const sequence = this.seqNumSend;
            const encrypted = await buildPacket();
            if (!encrypted)
                return;
            if (this.closed)
                throw new Error('SSH session closed');
            beforeWrite?.(sequence);
            await this.writeSocket(encrypted);
            if (!this.closed)
                afterWrite?.();
        });
        const release = () => {
            if (--this.sendMutexPendingCount === 0)
                this.sendMutex = Promise.resolve();
        };
        this.sendMutex = operation.then(release, release);
        await operation;
    }
    queueLocalWindowAdjust(bytesToAdd, channel) {
        const adjustBytes = channel.queueLocalWindowAdjust(bytesToAdd, LOCAL_WINDOW_ADJUST_THRESHOLD);
        if (adjustBytes === null)
            return;
        void this.sendEncrypted(channel.buildWindowAdjust(adjustBytes)).catch((error) => {
            if (!this.closed)
                this.fail(`发送窗口调整失败: ${error.message || error}`, 'resize_failed');
        });
    }
    startKeepalive() {
        if (this.closed || this.keepaliveInterval !== null)
            return;
        this.keepaliveInterval = setInterval(() => {
            if (this.closed || this.state !== 'ready')
                return;
            void this.sendEncrypted(KEEPALIVE_REQUEST).catch(() => { });
        }, KEEPALIVE_INTERVAL_MS);
    }
    close(normal = false) {
        if (this.closed)
            return;
        this.closed = true;
        if (this.keepaliveInterval !== null) {
            clearInterval(this.keepaliveInterval);
            this.keepaliveInterval = null;
        }
        this.wakeWindowWaiters();
        try {
            this.sftpClient?.dispose(new Error('SSH session closed'));
        }
        catch (_) { }
        this.sftpClient = null;
        this.sftpReady = false;
        const sftpReject = this.sftpReadyRejecter;
        this.sftpReadyResolver = null;
        this.sftpReadyRejecter = null;
        sftpReject?.(new Error('SSH session closed'));
        try {
            this.socket.close();
        }
        catch (_) { }
        try {
            this.socketWriter?.releaseLock();
        }
        catch (_) { }
        this.socketWriter = null;
        try {
            this.ws.close?.(1000, normal ? 'session_ended' : 'ssh_closed');
        }
        catch (_) { }
    }
}
