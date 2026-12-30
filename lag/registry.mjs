import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, lstatSync, openSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const week = 7 * 24 * 60 * 60 * 1000
const routes = ['health', 'models', 'chat']
const digest = key => createHash('sha256').update(key).digest()
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value)

function check(condition) {
  if (!condition) throw new Error('Invalid registry operation')
}

function permissions(list, valid) {
  check(Array.isArray(list) && list.length <= 64 && [...list].every(valid))
  return JSON.stringify([...new Set(list)])
}

// Only the local operator holds this interface. Use a dedicated private directory
// outside Git. On Windows provision its inherited ACL before opening the store.
function privatePath(path, directory) {
  const stat = lstatSync(path, { bigint: true })
  check(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1n)
  if (process.platform !== 'win32') {
    check(stat.uid === BigInt(process.getuid()) && (stat.mode & 0o077n) === 0n)
  }
  return stat
}

const schema = `
  BEGIN IMMEDIATE;
  CREATE TABLE callers (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_ref TEXT NOT NULL, purpose TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
    routes TEXT NOT NULL DEFAULT '[]', models TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE keys (
    key_id TEXT PRIMARY KEY, caller_id TEXT NOT NULL REFERENCES callers(id),
    verifier BLOB NOT NULL UNIQUE, created_at INTEGER NOT NULL, revoked_at INTEGER
  ) STRICT;
  CREATE TABLE calls (
    request_id TEXT PRIMARY KEY, started_at INTEGER NOT NULL, caller_id TEXT,
    route TEXT, model TEXT, forwarded INTEGER NOT NULL, status INTEGER,
    result TEXT NOT NULL, elapsed_ms INTEGER,
    prompt_tokens INTEGER, completion_tokens INTEGER, total_tokens INTEGER
  ) STRICT;
  CREATE INDEX calls_time ON calls(started_at);
  PRAGMA user_version = 1;
  COMMIT;
`

// Creation is explicit and exclusive. Never replace a missing or invalid registry.
export function openRegistry(file, { create = false, maxRecords = 10_000, maxAgeMs = week } = {}) {
  check(isAbsolute(file) && typeof create === 'boolean')
  check(Number.isInteger(maxRecords) && maxRecords > 0 && maxRecords <= 10_000)
  check(Number.isInteger(maxAgeMs) && maxAgeMs > 0 && maxAgeMs <= week)
  privatePath(dirname(file), true)
  if (create) closeSync(openSync(file, 'wx', 0o600))
  const original = privatePath(file, false)
  const db = new DatabaseSync(file)

  function verify() {
    const current = privatePath(file, false)
    check(current.dev === original.dev && current.ino === original.ino)
  }

  function prune() {
    db.prepare('DELETE FROM calls WHERE started_at <= ?').run(Date.now() - maxAgeMs)
    db.prepare(`DELETE FROM calls WHERE rowid <= (
      SELECT rowid FROM calls ORDER BY rowid DESC LIMIT 1 OFFSET ?
    )`).run(maxRecords)
  }

  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;')
    if (create) db.exec(schema)
    check(db.prepare('PRAGMA user_version').get().user_version === 1)
    db.prepare('SELECT id, verifier FROM callers JOIN keys ON id=caller_id LIMIT 0').all()
    prune()
  } catch (error) {
    db.close()
    throw error
  }

  // Errors during idle cleanup must not leak database diagnostics. All active
  // writes and reads also enforce retention and fail closed on storage errors.
  const cleanup = setInterval(() => {
    try { verify(); prune() } catch { clearInterval(cleanup) }
  }, Math.min(maxAgeMs, 60_000)).unref()

  function change(sql, ...values) {
    verify()
    check(db.prepare(sql).run(...values).changes === 1)
  }

  return {
    register({ callerId, name, ownerRef, purpose }) {
      check(identifier(callerId))
      for (const field of [name, ownerRef, purpose]) {
        check(typeof field === 'string' && field.trim().length > 0 && field.length <= 256)
      }
      const now = Date.now()
      change(`INSERT INTO callers(id,name,owner_ref,purpose,created_at,updated_at)
              VALUES (?,?,?,?,?,?)`, callerId, name, ownerRef, purpose, now, now)
    },

    // Replace both allowlists in one statement. A new caller has neither.
    setAccess(callerId, { routes: allowedRoutes, models }) {
      change('UPDATE callers SET routes=?, models=?, updated_at=? WHERE id=?',
        permissions(allowedRoutes, item => routes.includes(item)),
        permissions(models, identifier), Date.now(), callerId)
    },

    setEnabled(callerId, enabled) {
      check(typeof enabled === 'boolean')
      change('UPDATE callers SET enabled=?, updated_at=? WHERE id=?', Number(enabled), Date.now(), callerId)
    },

    getCaller(callerId) {
      verify()
      const row = db.prepare('SELECT * FROM callers WHERE id=?').get(callerId)
      check(row)
      const keys = db.prepare('SELECT key_id, created_at, revoked_at FROM keys WHERE caller_id=?').all(callerId)
      return { ...row, routes: JSON.parse(row.routes), models: JSON.parse(row.models), keys }
    },

    // Rotation = issue, verify the new key through HTTPS, then revoke the old ID.
    issue(callerId) {
      const keyId = randomUUID()
      const key = randomBytes(32).toString('base64url')
      change(`INSERT INTO keys(key_id,caller_id,verifier,created_at)
              SELECT ?,id,?,? FROM callers WHERE id=? AND enabled=1`, keyId, digest(key), Date.now(), callerId)
      return { keyId, key }
    },

    revoke(callerId, keyId) {
      change('UPDATE keys SET revoked_at=? WHERE caller_id=? AND key_id=? AND revoked_at IS NULL',
        Date.now(), callerId, keyId)
    },

    authenticate(key) {
      verify()
      if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key)) return null
      const row = db.prepare(`SELECT id, enabled, routes, models, revoked_at
        FROM callers JOIN keys ON id=caller_id WHERE verifier=?`).get(digest(key))
      if (!row) return null
      const allowedRoutes = JSON.parse(row.routes)
      const models = JSON.parse(row.models)
      permissions(allowedRoutes, item => routes.includes(item))
      permissions(models, identifier)
      return { callerId: row.id, enabled: row.enabled === 1, revoked: row.revoked_at !== null,
        routes: allowedRoutes, models }
    },

    // Record a forwarding decision before any upstream I/O. An interrupted
    // attempt remains explicitly pending, never counted as a successful request.
    record(event) {
      verify()
      const { requestId, startedAt, callerId, route, model, forwarded, status, result, elapsedMs, usage } = event
      db.exec('BEGIN IMMEDIATE')
      try {
        db.prepare(`INSERT INTO calls(request_id,started_at,caller_id,route,model,forwarded,
          status,result,elapsed_ms,prompt_tokens,completion_tokens,total_tokens)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(request_id) DO UPDATE SET forwarded=excluded.forwarded,
          status=excluded.status, result=excluded.result, elapsed_ms=excluded.elapsed_ms,
          prompt_tokens=excluded.prompt_tokens,
          completion_tokens=excluded.completion_tokens, total_tokens=excluded.total_tokens`)
          .run(requestId, startedAt, callerId, route, model, Number(forwarded), status ?? null,
            result, elapsedMs ?? null, usage?.prompt_tokens ?? null,
            usage?.completion_tokens ?? null, usage?.total_tokens ?? null)
        prune()
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },

    audit() {
      verify()
      prune()
      return db.prepare('SELECT * FROM calls ORDER BY rowid').all()
    },

    close() {
      clearInterval(cleanup)
      db.close()
    }
  }
}
