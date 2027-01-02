import { describe, expect, it } from "vite-plus/test";
import {
  csv,
  csvContentDisposition,
  isCsvOutput,
  serializeCsv,
  serializeCsvChunks,
} from "./csv.ts";

interface Row {
  actor: string;
  count: number;
  note: string | null | undefined;
  ok: boolean;
}

const output = csv<Row>(
  [
    { name: "actor_id", value: (row) => row.actor },
    { name: "count", value: (row) => row.count },
    { name: "note", value: (row) => row.note },
    { name: "ok", value: (row) => row.ok },
  ],
  { filename: "rows.csv" },
);

async function* streamRows(): AsyncIterable<Row> {
  yield { actor: "a", count: 1, note: null, ok: true };
  yield { actor: "b", count: 2, note: null, ok: false };
}

describe("csv declaration", () => {
  it("declares columns, content type, and filename", () => {
    expect(isCsvOutput(output)).toBe(true);
    expect(isCsvOutput({})).toBe(false);
    expect(isCsvOutput(null)).toBe(false);
    expect(output.contentType).toBe("text/csv; charset=utf-8");
    expect(output.filename).toBe("rows.csv");
    expect(Object.isFrozen(output)).toBe(true);
    expect(Object.isFrozen(output.columns)).toBe(true);
  });

  it("serializes declared columns with quoting and formula neutralization", () => {
    const text = serializeCsv(output, [
      { actor: "=2+5", count: -3, note: 'a,"b"\nc', ok: true },
      { actor: " +2+5", count: 0, note: null, ok: false },
      { actor: "-2+5", count: 1.5, note: undefined, ok: true },
      { actor: "@2+5", count: 2, note: "\t=2+5", ok: false },
      { actor: "\r=2+5", count: 3, note: "plain", ok: true },
    ]);
    expect(text).toBe(
      "actor_id,count,note,ok\n" +
        '\'=2+5,-3,"a,""b""\nc",true\n' +
        "' +2+5,0,,false\n" +
        "'-2+5,1.5,,true\n" +
        "'@2+5,2,'\t=2+5,false\n" +
        '"\'\r=2+5",3,plain,true\n',
    );
  });

  it("serializes only the header for no rows", () => {
    expect(serializeCsv(output, [])).toBe("actor_id,count,note,ok\n");
  });

  it("rejects invalid declarations", () => {
    expect(() => csv(undefined as never)).toThrow(TypeError);
    expect(() => csv([])).toThrow("at least one column");
    expect(() => csv([null] as never)).toThrow("name and a value extractor");
    expect(() => csv([{ name: 42, value: () => "" }] as never)).toThrow(TypeError);
    expect(() => csv([{ name: "", value: () => "" }])).toThrow("non-empty string");
    expect(() =>
      csv([
        { name: "a", value: () => "" },
        { name: "a", value: () => "" },
      ]),
    ).toThrow("repeat the column name: a");
    expect(() => csv([{ name: "a", value: "x" }] as never)).toThrow("value extractor function");
    expect(() => csv([{ name: "a", value: () => "" }], { filename: 42 } as never)).toThrow(
      TypeError,
    );
    expect(() => csv([{ name: "a", value: () => "" }], { filename: "" })).toThrow(
      "plain file name",
    );
    expect(() => csv([{ name: "a", value: () => "" }], { filename: "a/b.csv" })).toThrow(
      "plain file name",
    );
  });

  it("serializes bigint and date cells", () => {
    const dated = csv<{ at: Date; total: bigint }>([
      { name: "at", value: (row) => row.at },
      { name: "total", value: (row) => row.total },
    ]);
    expect(
      serializeCsv(dated, [
        { at: new Date("2026-12-17T00:00:00Z"), total: 9_007_199_254_740_993n },
      ]),
    ).toBe("at,total\n2026-12-17T00:00:00.000Z,9007199254740993\n");
    expect(() => serializeCsv(dated, [{ at: new Date(Number.NaN), total: 1n }])).toThrow(
      "valid date",
    );
  });

  it("streams chunks from async rows", async () => {
    const chunks: string[] = [];
    for await (const chunk of serializeCsvChunks(output, streamRows())) {
      chunks.push(chunk);
    }
    expect(chunks).toEqual(["actor_id,count,note,ok\n", "a,1,,true\n", "b,2,,false\n"]);
  });

  it("encodes non-ascii download filenames", () => {
    expect(csvContentDisposition("rows.csv")).toBe('attachment; filename="rows.csv"');
    expect(csvContentDisposition("監査'log.csv")).toContain("%27");
    expect(csvContentDisposition("監査.csv")).toBe(
      "attachment; filename=\"__.csv\"; filename*=UTF-8''%E7%9B%A3%E6%9F%BB.csv",
    );
  });

  it("rejects values outside the declared cell types", () => {
    const bad = csv<Row>([{ name: "count", value: (row) => row.count }]);
    expect(() =>
      serializeCsv(bad, [{ actor: "a", count: Number.NaN, note: null, ok: true }]),
    ).toThrow("finite number");
    const wrong = csv<unknown>([{ name: "x", value: () => ({}) as never }]);
    expect(() => serializeCsv(wrong, [null])).toThrow(TypeError);
  });
});

describe("csv header formula neutralization", () => {
  it("neutralizes formula-like column names like string cells", () => {
    const declared = csv<Record<string, string>>([
      { name: "=2+5", value: () => "a" },
      { name: " +2+5", value: () => "b" },
      { name: "-2+5", value: () => "c" },
      { name: "@2+5", value: () => "d" },
      { name: "\t=2+5", value: () => "e" },
      { name: "plain=name", value: () => "f" },
    ]);
    expect(serializeCsv(declared, [{}])).toBe(
      "'=2+5,' +2+5,'-2+5,'@2+5,'\t=2+5,plain=name\na,b,c,d,e,f\n",
    );
  });

  it("still quotes header names containing separators after neutralization", () => {
    const declared = csv<Record<string, string>>([
      { name: "=a,b", value: () => "x" },
      { name: 'say "hi"', value: () => "y" },
    ]);
    expect(serializeCsv(declared, [{}])).toBe('"\'=a,b","say ""hi"""\nx,y\n');
    expect(serializeCsv(declared, [])).toBe('"\'=a,b","say ""hi"""\n');
  });
});
