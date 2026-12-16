// 自动生成，请勿手改；源文件：src/webssh/engine/ssh/keys.ts
import { concat } from './utils.js';
export class KeyDerivation {
    static async deriveKeys(sharedSecret, exchangeHash, sessionID, ivLengthC2S = 12, ivLengthS2C = 12, integrityKeyLengthC2S = 32, integrityKeyLengthS2C = 32) {
        const ivC2S = await KeyDerivation.expandKey(sharedSecret, exchangeHash, 'A', sessionID, ivLengthC2S);
        const ivS2C = await KeyDerivation.expandKey(sharedSecret, exchangeHash, 'B', sessionID, ivLengthS2C);
        const keyC2S = await KeyDerivation.expandKey(sharedSecret, exchangeHash, 'C', sessionID, 32);
        const keyS2C = await KeyDerivation.expandKey(sharedSecret, exchangeHash, 'D', sessionID, 32);
        const intKeyC2S = await KeyDerivation.expandKey(sharedSecret, exchangeHash, 'E', sessionID, integrityKeyLengthC2S);
        const intKeyS2C = await KeyDerivation.expandKey(sharedSecret, exchangeHash, 'F', sessionID, integrityKeyLengthS2C);
        return {
            ivClientToServer: ivC2S,
            ivServerToClient: ivS2C,
            encKeyClientToServer: keyC2S,
            encKeyServerToClient: keyS2C,
            integrityKeyC2S: intKeyC2S,
            integrityKeyS2C: intKeyS2C,
            sessionID,
        };
    }
    static async expandKey(K, H, X, sessionId, needed) {
        const hashLen = 32;
        const rounds = Math.ceil(needed / hashLen);
        const result = new Uint8Array(needed);
        let offset = 0;
        const XBytes = new TextEncoder().encode(X);
        // K1 = HASH(K || H || X || sessionId)
        let currentHash = new Uint8Array(await crypto.subtle.digest('SHA-256', concat(K, H, XBytes, sessionId)));
        result.set(currentHash.slice(0, Math.min(hashLen, needed)), 0);
        offset += hashLen;
        // For Kn (n > 1): Kn = HASH(K || H || K1 || ... || Kn-1)
        for (let i = 1; i < rounds; i++) {
            const prevKeys = result.slice(0, offset);
            currentHash = new Uint8Array(await crypto.subtle.digest('SHA-256', concat(K, H, prevKeys)));
            const remaining = needed - offset;
            result.set(currentHash.slice(0, Math.min(hashLen, remaining)), offset);
            offset += hashLen;
        }
        return result;
    }
}
