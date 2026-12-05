const path = require("path");
const Database = require("better-sqlite3");
const { Pool, types } = require("pg");

const isPostgres =
  process.env.DB_CLIENT === "postgres" || Boolean(process.env.DATABASE_URL);

// Production Postgres: BIGINT arrives as string and DATE as Date by default.
// Normalize so money math and year filters match SQLite behavior.
types.setTypeParser(types.builtins.INT8, (value) => Number(value));
types.setTypeParser(types.builtins.DATE, (value) => value);

function convertPgPlaceholdersToSqlite(sql) {
  return sql.replace(/\$\d+/g, "?");
}

function createSqliteAdapter() {
  const dbPath = process.env.DB_PATH || path.join(process.cwd(), "data.sqlite");
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  return {
    client: "sqlite",
    async query(text, params = []) {
      const sql = convertPgPlaceholdersToSqlite(text);
      const stmt = sqlite.prepare(sql);
      const normalized = sql.trim().toUpperCase();
      if (normalized.startsWith("SELECT")) {
        return { rows: stmt.all(...params), rowCount: 0 };
      }
      const info = stmt.run(...params);
      return {
        rows: [],
        rowCount: info.changes,
        lastInsertRowid: info.lastInsertRowid,
      };
    },
    async exec(text) {
      sqlite.exec(text);
    },
  };
}

function createPostgresAdapter() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });
  return {
    client: "postgres",
    async query(text, params = []) {
      return pool.query(text, params);
    },
    async exec(text) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const statements = text
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean);
        for (const statement of statements) {
          await client.query(statement);
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

const adapter = isPostgres ? createPostgresAdapter() : createSqliteAdapter();

async function all(text, params = []) {
  const result = await adapter.query(text, params);
  return result.rows;
}

async function get(text, params = []) {
  const rows = await all(text, params);
  return rows[0];
}

async function run(text, params = []) {
  return adapter.query(text, params);
}

module.exports = {
  db: {
    client: adapter.client,
    all,
    get,
    run,
    exec: adapter.exec,
  },
};
