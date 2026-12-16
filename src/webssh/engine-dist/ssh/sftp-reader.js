// 自动生成，请勿手改；源文件：src/webssh/engine/ssh/sftp-reader.ts
import { readUint32 } from './utils.js';
/** Checked SFTP v3 cursor. Lengths are validated BEFORE slicing or advancing. */
export class SFTPReader {
    data;
    offset;
    constructor(data, offset = 0) {
        this.data = data;
        this.offset = offset;
        this.require(0);
    }
    get position() { return this.offset; }
    get remaining() { return this.data.length - this.offset; }
    uint32() {
        this.require(4);
        const value = readUint32(this.data, this.offset);
        this.offset += 4;
        return value;
    }
    stringBytes(maxLength = Number.MAX_SAFE_INTEGER) {
        const length = this.uint32();
        if (length > maxLength)
            throw new Error('SFTP string field limit exceeded');
        this.require(length);
        const bytes = this.data.subarray(this.offset, this.offset + length);
        this.offset += length;
        return bytes;
    }
    end() {
        if (this.remaining !== 0)
            throw new Error('Invalid SFTP response: trailing bytes');
    }
    require(length) {
        if (!Number.isSafeInteger(this.offset) || this.offset < 0 ||
            !Number.isSafeInteger(length) || length < 0 || length > this.remaining) {
            throw new Error('Invalid SFTP response: truncated field');
        }
    }
}
