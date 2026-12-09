export type MappingIssue = "missingName" | "missingImage" | "duplicateNumber" | "noNumber" | "emptyName";

export type MappingRow = {
    number: number | null;
    fileName?: string;
    imageIndex?: number;
    name: string;
    issues: MappingIssue[];
};

/** 从文件名取编号：只认文件名主体为纯数字（如 1.png、012.jpg），其余视为无编号。 */
export function parseFileNumber(fileName: string) {
    const stem = fileName.replace(/\.[^.]+$/, "").trim();
    return /^\d+$/.test(stem) ? Number(stem) : null;
}

/** 数字自然排序，避免 1, 10, 2 的字典序问题。 */
export function naturalCompare(a: string, b: string) {
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/** 解码 TXT：严格 UTF-8（自动去 BOM），失败抛错以便提示用户选择编码。 */
export function decodeText(bytes: Uint8Array, encoding: "utf-8" | "gbk" = "utf-8") {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: false }).decode(bytes);
}

/** 解析名称清单：每个有效非空行一个名称，CSV 取第一列。 */
export function parseNameLines(text: string) {
    return text
        .replace(/^\uFEFF/, "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
}

/** 按图片编号与 TXT 行号（从 1 开始）建立映射，并标出所有异常。 */
export function buildSkuMapping(fileNames: string[], names: string[]): MappingRow[] {
    const byNumber = new Map<number, number[]>();
    const rows: MappingRow[] = [];
    fileNames.forEach((fileName, imageIndex) => {
        const number = parseFileNumber(fileName);
        if (number === null) rows.push({ number: null, fileName, imageIndex, name: "", issues: ["noNumber"] });
        else byNumber.set(number, [...(byNumber.get(number) || []), imageIndex]);
    });
    const maxNumber = Math.max(names.length, ...byNumber.keys(), 0);
    for (let number = 1; number <= maxNumber; number += 1) {
        const indexes = byNumber.get(number) || [];
        const name = names[number - 1] ?? "";
        const base = { number, name };
        if (!indexes.length) {
            rows.push({ ...base, issues: ["missingImage"] });
            continue;
        }
        for (const imageIndex of indexes) {
            const issues: MappingIssue[] = [];
            if (indexes.length > 1) issues.push("duplicateNumber");
            if (number > names.length) issues.push("missingName");
            else if (!name.trim()) issues.push("emptyName");
            rows.push({ ...base, fileName: fileNames[imageIndex], imageIndex, issues });
        }
    }
    // 编号 0 等不在 1..N 区间的数字图片
    for (const [number, indexes] of byNumber) if (number < 1) indexes.forEach((imageIndex) => rows.push({ number, fileName: fileNames[imageIndex], imageIndex, name: "", issues: ["missingName"] }));
    return rows.sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
}

export function mappingHasErrors(rows: MappingRow[]) {
    return rows.some((row) => row.issues.length > 0);
}

/** 清理文件系统非法字符，保留中文。 */
export function sanitizeFileName(name: string) {
    return (
        name
            .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
            .replace(/\s+/g, "")
            .replace(/\.+$/, "")
            .slice(0, 80) || "未命名"
    );
}

/** 给一组文件名去重：重复的追加 _2、_3。 */
export function dedupeFileNames(names: string[]) {
    const used = new Map<string, number>();
    return names.map((name) => {
        const dot = name.lastIndexOf(".");
        const stem = dot > 0 ? name.slice(0, dot) : name;
        const ext = dot > 0 ? name.slice(dot) : "";
        const key = name.toLowerCase();
        const count = used.get(key) || 0;
        used.set(key, count + 1);
        if (!count) return name;
        let next = `${stem}_${count + 1}${ext}`;
        while (used.has(next.toLowerCase())) next = `${stem}_${count + 1}_${used.size}${ext}`;
        used.set(next.toLowerCase(), 1);
        return next;
    });
}

export function padNumber(value: number, width = 3) {
    return String(value).padStart(width, "0");
}
