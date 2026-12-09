import { expect, test } from "bun:test";

import { buildSkuMapping, decodeText, dedupeFileNames, mappingHasErrors, naturalCompare, parseFileNumber, parseNameLines, sanitizeFileName } from "../src/lib/batch/sku-mapping";
import { containBox, contrastRatio, detectSubjectBox, fitSingleLine } from "../src/lib/batch/layout";
import { pickScenes, BUILTIN_PRESETS } from "../src/lib/batch/presets";
import { runWithConcurrency } from "../src/lib/batch/batch-queue";

test("parses numeric file stems only", () => {
    expect(parseFileNumber("1.png")).toBe(1);
    expect(parseFileNumber("012.JPG")).toBe(12);
    expect(parseFileNumber("a1.png")).toBeNull();
    expect(parseFileNumber("1 (1).png")).toBeNull();
});

test("natural sort avoids 1,10,2 ordering", () => {
    expect(["10.png", "2.png", "1.png", "11.png"].sort(naturalCompare)).toEqual(["1.png", "2.png", "10.png", "11.png"]);
});

test("maps by file number, not upload order", () => {
    const rows = buildSkuMapping(["3.png", "1.jpg", "2.png"], ["一米", "一点五米", "两米"]);
    expect(rows.map((row) => [row.number, row.fileName, row.name])).toEqual([
        [1, "1.jpg", "一米"],
        [2, "2.png", "一点五米"],
        [3, "3.png", "两米"],
    ]);
    expect(mappingHasErrors(rows)).toBe(false);
});

test("flags count mismatch, duplicates, gaps, empty names and non-numeric files", () => {
    const rows = buildSkuMapping(["1.png", "1.jpg", "3.png", "cover.png", "5.png"], ["a", "", "c"]);
    const issues = (number: number | null) => rows.filter((row) => row.number === number).flatMap((row) => row.issues);
    expect(issues(1)).toEqual(["duplicateNumber", "duplicateNumber"]);
    expect(issues(2)).toEqual(["missingImage"]);
    expect(issues(3)).toEqual([]);
    expect(issues(4)).toEqual(["missingImage"]);
    expect(issues(5)).toEqual(["missingName"]);
    expect(issues(null)).toEqual(["noNumber"]);
    expect(mappingHasErrors(rows)).toBe(true);

    const empty = buildSkuMapping(["1.png", "2.png"], ["a", "  "]);
    expect(empty[1].issues).toEqual(["emptyName"]);
});

test("decodes UTF-8 with BOM and rejects invalid bytes", () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("绿色包塑钢管 1 米\r\n\r\n绿色包塑钢管 2 米\n")]);
    expect(parseNameLines(decodeText(bom))).toEqual(["绿色包塑钢管 1 米", "绿色包塑钢管 2 米"]);
    const gbk = new Uint8Array([0xc2, 0xcc, 0xc9, 0xab]); // “绿色” in GBK
    expect(() => decodeText(gbk)).toThrow();
    expect(decodeText(gbk, "gbk")).toBe("绿色");
});

test("sanitizes and dedupes output file names", () => {
    expect(sanitizeFileName('绿色包塑钢管 1/2"米?')).toBe("绿色包塑钢管12米");
    expect(sanitizeFileName("///")).toBe("未命名");
    expect(dedupeFileNames(["001_a.png", "001_a.png", "002_b.png", "001_A.png"])).toEqual(["001_a.png", "001_a_2.png", "002_b.png", "001_A_3.png"]);
});

test("single-line fit shrinks font, then reports too long", () => {
    const measure = (text: string, size: number, spacing: number) => text.length * (size + spacing);
    expect(fitSingleLine("abcd", 200, { maxFontSize: 40, minFontSize: 12 }, measure)).toEqual({ ok: true, fontSize: 40, letterSpacing: 0 });
    expect(fitSingleLine("abcdefghij", 200, { maxFontSize: 40, minFontSize: 12 }, measure)).toEqual({ ok: true, fontSize: 20, letterSpacing: 0 });
    expect(fitSingleLine("x".repeat(100), 200, { maxFontSize: 40, minFontSize: 12 }, measure).ok).toBe(false);
});

test("contrast and contain helpers", () => {
    expect(Math.round(contrastRatio([0, 0, 0], [255, 255, 255]))).toBe(21);
    expect(contrastRatio([255, 255, 255], [250, 250, 250])).toBeLessThan(1.1);
    expect(containBox(400, 200, { x: 0, y: 0, w: 100, h: 100 })).toEqual({ x: 0, y: 25, w: 100, h: 50 });
});

test("detects subject box on near-white background", () => {
    const width = 10;
    const height = 10;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (const [x, y] of [
        [3, 2],
        [6, 7],
    ]) data.set([20, 120, 40, 255], (y * width + x) * 4);
    expect(detectSubjectBox(data, width, height)).toEqual({ x: 3, y: 2, w: 4, h: 6 });
    expect(detectSubjectBox(new Uint8ClampedArray(400).fill(255), 10, 10)).toBeNull();
});

test("scene picking honors user N and strategy", () => {
    const base = BUILTIN_PRESETS.find((preset) => preset.executor === "scene")!.scene!;
    for (const perImage of [2, 5]) {
        const params = { ...base, perImage };
        const perInput = Array.from({ length: 10 }, (_, i) => pickScenes(params, i));
        expect(perInput.flat().length).toBe(10 * perImage);
        perInput.forEach((scenes) => expect(new Set(scenes).size).toBe(perImage));
    }
    const shared = { ...base, perImage: 3, strategy: "shared" as const };
    expect(pickScenes(shared, 0)).toEqual(pickScenes(shared, 7));
    const many = pickScenes({ ...base, perImage: 8, scenes: ["A", "B"] }, 0);
    expect(new Set(many).size).toBe(8);
});

test("queue respects concurrency limit and stops after abort", async () => {
    let active = 0;
    let peak = 0;
    const done: number[] = [];
    await runWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
        active += 1;
        peak = Math.max(peak, active);
        try {
            await new Promise((resolve) => setTimeout(resolve, 5));
            if (item === 2) throw new Error("boom");
            done.push(item);
        } finally {
            active -= 1;
        }
    });
    expect(peak).toBeLessThanOrEqual(3);
    expect(done.sort()).toEqual([1, 3, 4, 5, 6, 7]);

    const controller = new AbortController();
    const started: number[] = [];
    await runWithConcurrency(
        [1, 2, 3, 4, 5],
        1,
        async (item) => {
            started.push(item);
            if (item === 2) controller.abort();
        },
        controller.signal,
    );
    expect(started).toEqual([1, 2]);
});
