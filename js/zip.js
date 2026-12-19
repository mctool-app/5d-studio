(function (global) {
  "use strict";

  const CRC_TABLE = (function () {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) {
        c = (c & 1) ? ((c >>> 1) ^ 0xedb88320) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function computeCrc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function encodeUtf8(str) {
    return new TextEncoder().encode(str);
  }

  function toDosDateTime(date) {
    const d = date instanceof Date ? date : new Date();
    const year = Math.max(1980, Math.min(2107, d.getFullYear()));
    const month = d.getMonth() + 1;
    const day = d.getDate();
    const hours = d.getHours();
    const minutes = d.getMinutes();
    const seconds = Math.floor(d.getSeconds() / 2);
    const dosTime = (hours << 11) | (minutes << 5) | seconds;
    const dosDate = ((year - 1980) << 9) | (month << 5) | day;
    return { dosTime: dosTime & 0xffff, dosDate: dosDate & 0xffff };
  }

  function isDeflateSupported() {
    return typeof CompressionStream === "function" && typeof Response === "function";
  }

  async function deflateRaw(bytes) {
    const cs = new CompressionStream("deflate-raw");
    const stream = new Blob([bytes]).stream().pipeThrough(cs);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  class ZipBuilder {
    constructor() {
      this.entries = [];
      this.nameSet = new Set();
    }

    addBytes(name, bytes, date) {
      const normalized = String(name).replace(/\\/g, "/").replace(/^\/+/, "");
      if (!normalized) {
        throw new Error("ZIPエントリ名が空です。");
      }
      if (this.nameSet.has(normalized)) {
        throw new Error("ZIPエントリ名が重複しています: " + normalized);
      }
      this.nameSet.add(normalized);
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      this.entries.push({
        name: normalized,
        data,
        date: date || new Date()
      });
    }

    addText(name, text, date) {
      this.addBytes(name, encodeUtf8(String(text)), date);
    }

    async build(options) {
      const opts = options || {};
      const wantDeflate = opts.compression !== "store";
      let deflateAvailable = wantDeflate && isDeflateSupported();
      let deflateFallback = wantDeflate && !deflateAvailable;

      const localParts = [];
      const centralParts = [];
      let localOffset = 0;
      let totalUncompressed = 0;
      let totalCompressed = 0;
      let deflatedCount = 0;

      for (const entry of this.entries) {
        const nameBytes = encodeUtf8(entry.name);
        const rawData = entry.data;
        const crc = computeCrc32(rawData);
        const { dosTime, dosDate } = toDosDateTime(entry.date);

        let method = 0;
        let payload = rawData;

        if (deflateAvailable && rawData.length > 0) {
          try {
            const compressed = await deflateRaw(rawData);
            if (compressed.length < rawData.length) {
              payload = compressed;
              method = 8;
              deflatedCount++;
            }
          } catch (err) {
            console.warn("DEFLATE圧縮に失敗したためSTORE方式に切り替えます:", err);
            deflateAvailable = false;
            deflateFallback = true;
            method = 0;
            payload = rawData;
          }
        }

        totalUncompressed += rawData.length;
        totalCompressed += payload.length;

        // Local file header (30 bytes + filename)
        const localHeader = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(localHeader.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true); // version needed
        lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
        lv.setUint16(8, method, true);
        lv.setUint16(10, dosTime, true);
        lv.setUint16(12, dosDate, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, payload.length, true);
        lv.setUint32(22, rawData.length, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true); // extra field length
        localHeader.set(nameBytes, 30);

        localParts.push(localHeader);
        localParts.push(payload);

        // Central directory header (46 bytes + filename)
        const cdHeader = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(cdHeader.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true); // version made by
        cv.setUint16(6, 20, true); // version needed
        cv.setUint16(8, 0x0800, true); // UTF-8 flag
        cv.setUint16(10, method, true);
        cv.setUint16(12, dosTime, true);
        cv.setUint16(14, dosDate, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, payload.length, true);
        cv.setUint32(24, rawData.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true); // extra length
        cv.setUint16(32, 0, true); // comment length
        cv.setUint16(34, 0, true); // disk start
        cv.setUint16(36, 0, true); // internal attrs
        cv.setUint32(38, 0, true); // external attrs
        cv.setUint32(42, localOffset, true);
        cdHeader.set(nameBytes, 46);

        centralParts.push(cdHeader);
        localOffset += localHeader.length + payload.length;
      }

      let cdSize = 0;
      for (const part of centralParts) {
        cdSize += part.length;
      }

      // End of central directory record (22 bytes)
      const eocdr = new Uint8Array(22);
      const ev = new DataView(eocdr.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, this.entries.length, true);
      ev.setUint16(10, this.entries.length, true);
      ev.setUint32(12, cdSize, true);
      ev.setUint32(16, localOffset, true);
      ev.setUint16(20, 0, true);

      const blob = new Blob([...localParts, ...centralParts, eocdr], {
        type: opts.mimeType || "application/zip"
      });

      const methodUsed = deflatedCount > 0 ? "DEFLATE" : "STORE";
      return {
        blob,
        methodUsed,
        deflateFallback,
        fileCount: this.entries.length,
        uncompressedSize: totalUncompressed,
        compressedSize: totalCompressed
      };
    }

    static isDeflateSupported() {
      return isDeflateSupported();
    }
  }

  global.ZipBuilder = ZipBuilder;
})(window);
