import initSqlJs, { type SqlJsStatic } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { computeAnalyticsFromDb } from "./analytics";
import { getDefaultTimeZone } from "./time";
import type { AnalyticsResult } from "./types";

let sqlPromise: Promise<SqlJsStatic> | null = null;

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    sqlPromise = initSqlJs({
      locateFile: () => wasmUrl,
    });
  }
  return sqlPromise;
}

export async function analyzeSqliteBytes(
  bytes: Uint8Array,
  fileName: string,
  tzName = getDefaultTimeZone()
): Promise<AnalyticsResult> {
  const SQL = await getSqlJs();
  const db = new SQL.Database(bytes);
  try {
    return computeAnalyticsFromDb(db, fileName, tzName);
  } finally {
    db.close();
  }
}
