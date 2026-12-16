// 自动生成，请勿手改；源文件：src/webssh/engine/ssh/crypto.ts
import { writeUint32 } from './utils.js';
function buildMacData(seqNum, packet) {
    const data = new Uint8Array(4 + packet.length);
    writeUint32(data, 0, seqNum);
    data.set(packet, 4);
    return data;
}
export class SSHAESGCMCipher {
    key = null;
    iv;
    rawKey;
    constructor(rawKey, iv) {
        // Copy the IV so we own it; this is the mutable nonce state
        this.iv = new Uint8Array(iv);
        this.rawKey = rawKey;
    }
    async init() {
        const rawKey = this.rawKey;
        if (!rawKey)
            return;
        this.key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM', length: rawKey.length * 8 }, false, ['encrypt', 'decrypt']);
        this.rawKey = null;
    }
    /**
     * Increment the 64-bit invocation counter stored in IV bytes [4..11]
     * using big-endian carry-over logic, per RFC 5647 §7.1.
     */
    incIV() {
        for (let i = 11; i >= 4; i--) {
            this.iv[i]++;
            if (this.iv[i] !== 0) {
                break;
            }
        }
    }
    getAlgorithm(aad) {
        const algorithm = {
            name: 'AES-GCM',
            iv: new Uint8Array(this.iv),
            tagLength: 128,
        };
        if (aad) {
            algorithm.additionalData = aad;
        }
        return algorithm;
    }
    async encrypt(plaintext, _seqNum, aad, _commit = true) {
        if (!this.key)
            throw new Error('Cipher not initialized');
        const algorithm = this.getAlgorithm(aad);
        // SAFETY: getAlgorithm 返回的算法对象仅含 AesGcmParams 支持的分段；
        // WebCrypto 类型签名过窄，运行时与 TS 均接受该形状
        const encrypted = new Uint8Array(await crypto.subtle.encrypt(algorithm, this.key, plaintext));
        this.incIV();
        return encrypted;
    }
    async decrypt(ciphertext, _seqNum, aad, _commit = true) {
        if (!this.key)
            throw new Error('Cipher not initialized');
        const algorithm = this.getAlgorithm(aad);
        try {
            // SAFETY: getAlgorithm 返回的算法对象仅含 AesGcmParams 支持的分段；
            // WebCrypto 类型签名过窄，运行时与 TS 均接受该形状
            const decrypted = new Uint8Array(await crypto.subtle.decrypt(algorithm, this.key, ciphertext));
            this.incIV();
            return decrypted;
        }
        catch (e) {
            console.error('[CRYPTO] Decrypt failed, ciphertextLen:', ciphertext?.length, 'error:', e instanceof Error ? e.message : String(e));
            return null;
        }
    }
}
export class SSHAESCTRCipher {
    key = null;
    counter;
    rawKey;
    constructor(rawKey, iv) {
        if (iv.length !== 16) {
            throw new Error(`AES-CTR requires a 16-byte IV, got ${iv.length}`);
        }
        this.counter = new Uint8Array(iv);
        this.rawKey = rawKey;
    }
    async init() {
        const rawKey = this.rawKey;
        if (!rawKey)
            return;
        this.key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-CTR', length: rawKey.length * 8 }, false, ['encrypt', 'decrypt']);
        this.rawKey = null;
    }
    incCounter(blocks) {
        let carry = blocks;
        for (let i = 15; i >= 0 && carry > 0; i--) {
            const add = carry % 256;
            const sum = this.counter[i] + add;
            this.counter[i] = sum & 0xff;
            carry = Math.floor(carry / 256) + (sum >>> 8);
        }
    }
    async encrypt(plaintext, _seqNum, _aad, commit = true) {
        if (!this.key)
            throw new Error('Cipher not initialized');
        const counter = new Uint8Array(this.counter);
        const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CTR', counter, length: 128 }, this.key, plaintext));
        if (commit) {
            this.incCounter(Math.ceil(plaintext.length / 16));
        }
        return encrypted;
    }
    async decrypt(ciphertext, _seqNum, _aad, commit = true) {
        if (!this.key)
            throw new Error('Cipher not initialized');
        const counter = new Uint8Array(this.counter);
        try {
            const decrypted = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CTR', counter, length: 128 }, this.key, ciphertext));
            if (commit) {
                this.incCounter(Math.ceil(ciphertext.length / 16));
            }
            return decrypted;
        }
        catch (e) {
            console.error('[CRYPTO] AES-CTR decrypt failed, ciphertextLen:', ciphertext?.length, 'error:', e instanceof Error ? e.message : String(e));
            return null;
        }
    }
}
export class SSHHMAC {
    key = null;
    rawKey;
    hash;
    length;
    constructor(algorithm, rawKey) {
        this.rawKey = rawKey;
        if (algorithm === 'hmac-sha1') {
            this.hash = 'SHA-1';
            this.length = 20;
        }
        else if (algorithm === 'hmac-sha2-256') {
            this.hash = 'SHA-256';
            this.length = 32;
        }
        else if (algorithm === 'hmac-sha2-512') {
            this.hash = 'SHA-512';
            this.length = 64;
        }
        else {
            throw new Error(`Unsupported MAC algorithm: ${algorithm}`);
        }
    }
    async init() {
        const rawKey = this.rawKey;
        if (!rawKey)
            return;
        this.key = await crypto.subtle.importKey('raw', rawKey, { name: 'HMAC', hash: this.hash }, false, ['sign', 'verify']);
        this.rawKey = null;
    }
    async sign(packet, seqNum) {
        if (!this.key)
            throw new Error('MAC not initialized');
        return new Uint8Array(await crypto.subtle.sign('HMAC', this.key, buildMacData(seqNum, packet)));
    }
    async verify(packet, seqNum, expected) {
        if (!this.key)
            throw new Error('MAC not initialized');
        return crypto.subtle.verify('HMAC', this.key, expected, buildMacData(seqNum, packet));
    }
}
/**
 * 将 Uint8Array 编码为 base64url 字符串，去除前导零字节（用于 JWK mpint 格式）。
 */
export function base64UrlEncodeUnsigned(buffer) {
    let start = 0;
    while (start < buffer.length - 1 && buffer[start] === 0x00) {
        start++;
    }
    let binary = '';
    for (let i = start; i < buffer.length; i++) {
        binary += String.fromCharCode(buffer[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
