import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";

/** Opens a RASSID Pro database strictly read-only: the server can never change shop data. */
export function openReadOnly(path: string): DatabaseSync {
  if (!existsSync(path)) throw new Error(`database not found: ${path}`);
  const db = new DatabaseSync(path, { readOnly: true });
  db.exec("PRAGMA query_only = ON");
  return db;
}
