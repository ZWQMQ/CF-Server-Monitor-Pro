// 自动生成，请勿手改；源文件：src/webssh/engine/ssh/kex-ecdh.ts
import { SSH_MSG_KEX_ECDH_INIT } from '../types.js';
import { concat, encodeString, readUint32, toSSHMPInt } from './utils.js';
function ecdhSubtle() {
    // SAFETY: Workers 运行时基于 WebCrypto 扩展曲线算法；类型缺官方声明，
    // 接口按运行时实际形状定义，此转换仅为补全 TS 签名
    return crypto.subtle;
}
function isAllZero(bytes) {
    for (const byte of bytes) {
        if (byte !== 0)
            return false;
    }
    return true;
}
export class ECDHKeyExchange {
    static async generateKeyPair() {
        return ecdhSubtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    }
    static async exportRawPublicKey(keyPair) {
        return new Uint8Array(await ecdhSubtle().exportKey('raw', keyPair.publicKey));
    }
    static buildInit(clientRawPublicKey) {
        return concat(new Uint8Array([SSH_MSG_KEX_ECDH_INIT]), encodeString(clientRawPublicKey));
    }
    static parseReply(data) {
        let offset = 1;
        const hostKeyLen = readUint32(data, offset);
        offset += 4;
        const hostKey = data.slice(offset, offset + hostKeyLen);
        offset += hostKeyLen;
        const qSLen = readUint32(data, offset);
        offset += 4;
        const serverRawPublicKey = data.slice(offset, offset + qSLen);
        offset += qSLen;
        const sigLen = readUint32(data, offset);
        offset += 4;
        const signature = data.slice(offset, offset + sigLen);
        return { hostKey, serverRawPublicKey, signature };
    }
    static async computeSharedSecret(privateKey, serverRawPublicKey) {
        const serverKey = await ecdhSubtle().importKey('raw', serverRawPublicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
        const sharedBits = await ecdhSubtle().deriveBits({ name: 'ECDH', public: serverKey }, privateKey, 256);
        const sharedSecret = new Uint8Array(sharedBits);
        if (isAllZero(sharedSecret)) {
            throw new Error('ECDH key exchange failed: all-zero shared secret');
        }
        return toSSHMPInt(sharedSecret);
    }
    static async computeExchangeHash(clientVersion, serverVersion, clientKEXInit, serverKEXInit, hostKey, clientRawPublicKey, serverRawPublicKey, sharedSecret) {
        const v_c = encodeString(clientVersion);
        const v_s = encodeString(serverVersion);
        const i_c = encodeString(clientKEXInit);
        const i_s = encodeString(serverKEXInit);
        const k_s = encodeString(hostKey);
        const e = encodeString(clientRawPublicKey);
        const f = encodeString(serverRawPublicKey);
        const k = sharedSecret;
        const data = concat(v_c, v_s, i_c, i_s, k_s, e, f, k);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        return new Uint8Array(hashBuffer);
    }
}
