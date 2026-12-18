// 自动生成，请勿手改；源文件：src/webssh/engine/ssh/utils.ts
const textEncoder = new TextEncoder();
export function concat(...arrays) {
    let totalLength = 0;
    for (const arr of arrays) {
        totalLength += arr.length;
    }
    const result = new Uint8Array(totalLength);
    let offset = 0;
    for (const arr of arrays) {
        result.set(arr, offset);
        offset += arr.length;
    }
    return result;
}
export function readUint32(data, offset) {
    return (((data[offset] << 24) |
        (data[offset + 1] << 16) |
        (data[offset + 2] << 8) |
        data[offset + 3]) >>>
        0);
}
export function writeUint32(data, offset, value) {
    data[offset] = (value >>> 24) & 0xff;
    data[offset + 1] = (value >>> 16) & 0xff;
    data[offset + 2] = (value >>> 8) & 0xff;
    data[offset + 3] = value & 0xff;
}
export function encodeUint32(value) {
    const buf = new Uint8Array(4);
    writeUint32(buf, 0, value);
    return buf;
}
export function encodeString(input) {
    const encoded = typeof input === 'string' ? textEncoder.encode(input) : input;
    const result = new Uint8Array(4 + encoded.length);
    writeUint32(result, 0, encoded.length);
    result.set(encoded, 4);
    return result;
}
export function toSSHMPInt(bytes) {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) {
        start++;
    }
    const significant = bytes.subarray(start);
    const needsLeadingZero = significant.length > 0 && (significant[0] & 0x80) !== 0;
    const valueOffset = needsLeadingZero ? 5 : 4;
    const result = new Uint8Array(valueOffset + significant.length);
    writeUint32(result, 0, significant.length + (needsLeadingZero ? 1 : 0));
    result.set(significant, valueOffset);
    return result;
}
