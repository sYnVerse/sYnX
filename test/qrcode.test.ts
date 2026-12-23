import { describe, it, expect } from "vitest";
import { generateQrMatrix, renderQrUnicode } from "../mobile/scripts/qrcode.js";

describe("qrcode script module", () => {
  describe("generateQrMatrix", () => {
    it("generates a 21x21 Version 1 matrix for short strings with valid finder patterns", () => {
      const matrix = generateQrMatrix("hello");
      expect(matrix).toHaveLength(21);
      for (const row of matrix) {
        expect(row).toHaveLength(21);
        for (const cell of row) {
          expect(typeof cell).toBe("boolean");
        }
      }

      // Top-left finder pattern border & center 3x3
      const finderOrigins: [number, number][] = [
        [0, 0],
        [0, 14],
        [14, 0],
      ];
      for (const [topR, leftC] of finderOrigins) {
        for (let r = 0; r < 7; r++) {
          expect(matrix[topR][leftC + r]).toBe(true);
          expect(matrix[topR + 6][leftC + r]).toBe(true);
          expect(matrix[topR + r][leftC]).toBe(true);
          expect(matrix[topR + r][leftC + 6]).toBe(true);
        }
        for (let r = 2; r <= 4; r++) {
          for (let c = 2; c <= 4; c++) {
            expect(matrix[topR + r][leftC + c]).toBe(true);
          }
        }
      }
    });

    it("scales up matrix version for typical R2 preview APK URLs", () => {
      const apkUrl = "https://apk.christran.io/synx/synx-5.6.2-bld-1234.apk";
      const matrix = generateQrMatrix(apkUrl);
      // 52 bytes fits in Version 3 (29x29, 55 data byte capacity - 2 header = 53 bytes)
      expect(matrix).toHaveLength(29);
      expect(matrix[0]).toHaveLength(29);
      // Always-dark module at (4 * version + 9, 8) -> (21, 8)
      expect(matrix[21][8]).toBe(true);
    });

    it("handles multi-byte UTF-8 payloads without throwing", () => {
      const matrix = generateQrMatrix("https://example.com/café");
      expect(matrix.length).toBeGreaterThanOrEqual(21);
      expect(matrix.length).toBe(matrix[0].length);
    });

    it("supports Version 7+ (version info blocks) and throws beyond Version 10 capacity", () => {
      const v7Payload = "a".repeat(140); // exceeds v6 (136 - 2 = 134 bytes), fits v7 (156 - 2 = 154 bytes)
      const v7Matrix = generateQrMatrix(v7Payload);
      expect(v7Matrix).toHaveLength(45); // 7 * 4 + 17

      const tooLong = "x".repeat(300);
      expect(() => generateQrMatrix(tooLong)).toThrow(/maximum supported length/i);
    });
  });

  describe("renderQrUnicode", () => {
    it("renders half-block Unicode characters with the default quietZone of 2", () => {
      const url = "https://apk.christran.io/synx/synx-5.6.2-bld-1234.apk";
      const matrix = generateQrMatrix(url);
      const rendered = renderQrUnicode(url);
      const lines = rendered.split("\n");

      const expectedWidth = matrix.length + 2 * 2;
      const expectedHeight = Math.ceil(expectedWidth / 2);

      expect(lines).toHaveLength(expectedHeight);
      for (const line of lines) {
        expect(line).toHaveLength(expectedWidth);
        expect(line).toMatch(/^[█▀▄ ]+$/);
      }

      // First row is the 2-module top quiet zone -> all spaces
      expect(lines[0]).toBe(" ".repeat(expectedWidth));
      // Left and right 2-module quiet zones on every line
      for (const line of lines) {
        expect(line.startsWith("  ")).toBe(true);
        expect(line.endsWith("  ")).toBe(true);
      }
    });

    it("respects custom quietZone values including 0", () => {
      const matrix = generateQrMatrix("hello");
      const renderedNoZone = renderQrUnicode("hello", { quietZone: 0 });
      const lines = renderedNoZone.split("\n");

      expect(lines).toHaveLength(Math.ceil(matrix.length / 2));
      expect(lines[0]).toHaveLength(matrix.length);
      // Top-left finder starts at (0,0) and (1,0) both dark -> '█'
      expect(lines[0][0]).toBe("█");
    });

    it("produces deterministic output for identical inputs", () => {
      const url = "https://apk.christran.io/synx/synx-3.7.0-bld-555-.apk";
      expect(renderQrUnicode(url)).toBe(renderQrUnicode(url));
    });
  });
});
