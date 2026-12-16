import { describe, expect, it } from "vite-plus/test";
import { csv, isCsvOutput, serializeCsv } from "../src/csv.ts";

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

  it("rejects values outside the declared cell types", () => {
    const bad = csv<Row>([{ name: "count", value: (row) => row.count }]);
    expect(() =>
      serializeCsv(bad, [{ actor: "a", count: Number.NaN, note: null, ok: true }]),
    ).toThrow("finite number");
    const wrong = csv<unknown>([{ name: "x", value: () => ({}) as never }]);
    expect(() => serializeCsv(wrong, [null])).toThrow(TypeError);
  });
});
