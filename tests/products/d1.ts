import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export function localD1(migrationsDir: string) {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(migrationsDir).sort()) db.exec(readFileSync(path.join(migrationsDir, f), "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => ({
    sql,
    args,
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  const DB = {
    prepare: (sql: string) => stmt(sql),
    batch: async (list: Array<ReturnType<typeof stmt>>) => {
      db.exec("BEGIN");
      try {
        const out = list.map((s) => {
          const results = db.prepare(s.sql).all(...(s.args as never[]));
          const changes = /^\s*(INSERT|UPDATE|DELETE)/i.test(s.sql) ? Number((db.prepare("SELECT changes() AS n").get() as { n: number }).n) : 0;
          return { results, meta: { changes } };
        });
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { db, DB };
}
