/** node:sqlite, as far as server/core/db.ts uses it, on SQLite compiled to JavaScript. In memory only. */
import initSqlJs from 'sql.js/dist/sql-asm.js';

type Value = string | number | null | Uint8Array;
interface Statement {
  bind(params: Value[]): boolean;
  step(): boolean;
  getAsObject(): Record<string, Value>;
  free(): void;
}
interface SqlDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): Statement;
  getRowsModified(): number;
  close(): void;
}

const SQL = (await initSqlJs()) as { Database: new () => SqlDatabase };

export class DatabaseSync {
  #db = new SQL.Database();

  exec(sql: string): void {
    this.#db.exec(sql);
  }
  prepare(sql: string) {
    const query = (params: Value[], limit: number): Record<string, Value>[] => {
      const statement = this.#db.prepare(sql);
      try {
        statement.bind(params);
        const rows: Record<string, Value>[] = [];
        while (rows.length < limit && statement.step()) rows.push(statement.getAsObject());
        return rows;
      } finally {
        statement.free();
      }
    };
    return {
      all: (...params: Value[]) => query(params, Infinity),
      get: (...params: Value[]) => query(params, 1)[0],
      run: (...params: Value[]) => {
        query(params, Infinity);
        return { changes: this.#db.getRowsModified() };
      },
    };
  }
  close(): void {
    this.#db.close();
  }
}
