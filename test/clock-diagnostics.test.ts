import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import type { Db } from '../src/db/pool.js';

// In-memory DB double exercises the real Fastify routes, validation, authentication,
// transaction boundaries and retry behavior. SQL engine/migration verification is separate.
class FakeDatabase {
  receipts = new Map<string, { hash: string; attendanceId: number | null }>();
  attendance: { id: number; params: unknown[] }[] = [];
  events = new Map<string, unknown[]>();
  failAttendance = false;
  failDiagnostic = false;
  loseCommitReply = false;
  engine = 'InnoDB';
  queryLog: string[] = [];
  private queue: Promise<void> = Promise.resolve();
  async query(sql: string, params: unknown[] = []) {
    this.queryLog.push(sql);
    if (sql.includes('information_schema.TABLES'))
      return [
        [
          { tableName: 'attendance', engine: this.engine },
          { tableName: 'mobile_clock_receipts', engine: 'InnoDB' },
        ],
        [],
      ];
    if (sql.includes('FROM reader'))
      return [[{ reader_id: Number(params[0]), sn: 'TEST', override_work_code: '' }], []];
    if (sql.includes('FROM attendance')) {
      if (sql.includes('LIMIT 1')) {
        const hit = this.attendance.find(
          (a) =>
            a.params[2] === params[0] &&
            a.params[3] === params[1] &&
            a.params[4] === params[2] &&
            a.params[5] === params[3] &&
            a.params[0] === params[4],
        );
        return [hit ? [{ attendance_id: hit.id }] : [], []];
      }
      return [[], []];
    }
    if (sql.includes('NOW()')) return [[{ now: '2026-12-01 10:00:00' }], []];
    throw new Error(`Unexpected query: ${sql}`);
  }
  async execute(sql: string, params: unknown[] = []) {
    if (sql.includes('INSERT INTO mobile_clock_receipts')) {
      const key = params.slice(0, 3).join(':');
      if (!this.receipts.has(key))
        this.receipts.set(key, { hash: String(params[3]), attendanceId: null });
    } else if (sql.includes('SELECT attendance_id,payload_hash')) {
      const row = this.receipts.get(params.join(':'));
      return [[{ attendance_id: row?.attendanceId, payload_hash: row?.hash }], []];
    } else if (sql.includes('SELECT a.attendance_id FROM attendance')) {
      const hit = this.attendance.find(
        (a) =>
          a.params[0] === params[0] &&
          a.params[3] === params[1] &&
          a.params[2] === params[2] &&
          a.params[4] === params[3] &&
          a.params[5] === params[4] &&
          !Array.from(this.receipts.values()).some((r) => r.attendanceId === a.id),
      );
      return [hit ? [{ attendance_id: hit.id }] : [], []];
    } else if (sql.includes('SELECT client_punch_id FROM mobile_clock_receipts')) {
      const claimed = Array.from(this.receipts.entries()).find(
        ([key, row]) =>
          key.startsWith(`${params[0]}:${params[1]}:`) && row.attendanceId === params[2],
      );
      return [claimed ? [{ client_punch_id: claimed[0].split(':').at(-1) }] : [], []];
    } else if (sql.includes('INSERT INTO attendance')) {
      if (this.failAttendance) throw Object.assign(new Error('simulated'), { code: 'ECONNRESET' });
      const id = this.attendance.length + 1;
      this.attendance.push({ id, params });
      return [{ insertId: id }, []];
    } else if (sql.includes('UPDATE mobile_clock_receipts')) {
      this.receipts.get(params.slice(1).join(':'))!.attendanceId = Number(params[0]);
    } else if (sql.includes('INSERT INTO mobile_diagnostic_events')) {
      if (this.failDiagnostic) throw new Error('simulated');
      for (let i = 0; i < params.length; i += 9) {
        const entry = params.slice(i, i + 9);
        const key = entry.slice(0, 3).join(':');
        if (!this.events.has(key)) this.events.set(key, entry);
      }
    } else if (!sql.includes('DELETE FROM mobile_diagnostic_events'))
      throw new Error(`Unexpected SQL: ${sql}`);
    return [{ affectedRows: 1 }, []];
  }
  async getConnection() {
    let releaseLock: () => void = () => {};
    const previous = this.queue;
    this.queue = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    await previous;
    const backup = {
      receipts: structuredClone(this.receipts),
      attendance: structuredClone(this.attendance),
      events: structuredClone(this.events),
    };
    let committed = false;
    return {
      execute: this.execute.bind(this),
      beginTransaction: async () => {},
      commit: async () => {
        committed = true;
        if (this.loseCommitReply) {
          this.loseCommitReply = false;
          throw Object.assign(new Error('lost commit response'), { code: 'ECONNRESET' });
        }
      },
      rollback: async () => {
        if (!committed) {
          this.receipts = backup.receipts;
          this.attendance = backup.attendance;
          this.events = backup.events;
        }
      },
      release: () => releaseLock(),
    };
  }
}

test('clock diagnostics contract, tenant scope, commit acknowledgements and idempotency', async () => {
  const app = await buildApp(
    loadEnv({
      NODE_ENV: 'production',
      DB_USER: 'local-test',
      DB_PASSWORD: 'not-a-real-password',
      DB_NAME: 'local-test',
      JWT_SECRET: 'isolated-test-secret',
    }),
  );
  const database = new FakeDatabase();
  app.dbPools.getPool = async () => database as unknown as Db;
  await app.ready();
  const auth = (siteId = 7) => ({
    authorization: `Bearer ${app.jwt.sign({
      sub: 'test',
      kind: 'site',
      serverAddress: 'test',
      siteId,
      siteCode: 'TEST',
      siteName: 'Test',
      readerId: 5,
      tokenUse: 'access',
    })}`,
  });
  const punch = {
    clientPunchId: randomUUID(),
    employeeId: 1,
    employeePin: 'test',
    clockTime: '2026-12-01 10:00:00',
    status: 0,
  };
  const upload = (payload: unknown = punch, headers = auth()) =>
    app.inject({ method: 'POST', url: '/api/v1/sync/attendance/upload', headers, payload });
  try {
    assert.equal((await upload(punch, {})).statusCode, 401);
    const missingId = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/attendance/upload-v2',
      headers: auth(),
      payload: { employeeId: 1, employeePin: 'test', clockTime: '2026-12-01 10:00:00', status: 0 },
    });
    assert.equal(missingId.statusCode, 400);
    const first = await upload();
    assert.equal(first.statusCode, 200);
    assert.equal(first.json().data.attendanceId, 1);
    const replay = await upload();
    assert.equal(replay.json().data.duplicate, true);
    assert.equal(replay.json().data.attendanceId, 1);
    assert.equal(database.attendance.length, 1);
    assert.equal((await upload({ ...punch, status: 1 })).statusCode, 409);
    const concurrent = { ...punch, clientPunchId: randomUUID() };
    const results = await Promise.all(Array.from({ length: 6 }, () => upload(concurrent)));
    assert(results.every((r) => r.statusCode === 200));
    assert.equal(database.attendance.length, 2);
    const before = database.receipts.size;
    database.failAttendance = true;
    assert.equal((await upload({ ...punch, clientPunchId: randomUUID() })).statusCode, 503);
    assert.equal(database.receipts.size, before);
    assert.equal(database.attendance.length, 2);
    database.failAttendance = false;
    const lost = { ...punch, clientPunchId: randomUUID() };
    database.loseCommitReply = true;
    assert.equal((await upload(lost)).statusCode, 503);
    assert.equal((await upload(lost)).json().data.attendanceId, 3);
    assert.equal(database.attendance.length, 3);
    assert.equal((await upload(punch, auth(8))).statusCode, 200);
    assert.equal(database.attendance.length, 4);
    const legacy = {
      employeeId: 2,
      employeePin: 'test',
      clockTime: '2026-12-01 11:00:00',
      status: 0,
    };
    assert.equal((await upload(legacy)).statusCode, 200);
    assert.equal((await upload(legacy)).json().data.duplicate, true);
    assert.equal((await upload({ ...legacy, status: 1 })).json().data.uploaded, true); // same second, different direction
    const legacyCount = database.attendance.length;
    const upgraded = await upload({ ...legacy, clientPunchId: randomUUID() });
    assert.equal(upgraded.statusCode, 200);
    assert.equal(upgraded.json().data.duplicate, true);
    assert.equal(database.attendance.length, legacyCount);
    const imported = {
      employeeId: 44,
      employeePin: 'test',
      clockTime: '2026-12-01 12:00:00',
      status: 0,
    };
    await upload(imported);
    const beforeImportLink = database.attendance.length;
    const afterImport = await upload({ ...imported, clientPunchId: randomUUID() });
    assert.equal(afterImport.statusCode, 200);
    assert.equal(afterImport.json().data.duplicate, true);
    assert.equal(database.attendance.length, beforeImportLink);
    const event = {
      sequence: 1,
      version: 1,
      eventId: randomUUID(),
      sessionId: randomUUID(),
      timestamp: new Date().toISOString(),
      action: 'clock.save',
      outcome: 'failure',
      appVersion: '0.0.17',
      platform: 'android',
      osVersion: '34',
      errorCode: 'SQLITE_FULL',
    };
    const ingest = (events: unknown[], headers = auth()) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/sync/diagnostics/batch',
        headers,
        payload: { events },
      });
    assert.equal((await ingest([event], {})).statusCode, 401);
    const received = await ingest([event]);
    assert.equal(received.statusCode, 200);
    assert.deepEqual(received.json().data.acceptedEventIds, [event.eventId]);
    await ingest([event]);
    assert.equal(database.events.size, 1);
    assert(database.events.has(`7:5:${event.eventId}`));
    await ingest([event], auth(8));
    assert.equal(database.events.size, 2);
    for (const field of [
      'password',
      'token',
      'photo',
      'faceTemplate',
      'rawSql',
      'siteId',
      'readerId',
    ])
      assert.equal((await ingest([{ ...event, [field]: 'forbidden' }])).statusCode, 400);
    assert.equal((await ingest([{ ...event, version: 2 }])).statusCode, 400);
    assert.equal(
      (await ingest([{ ...event, errorCode: 'SELECT_password_FROM_employee' }])).statusCode,
      400,
    );
    assert.equal((await ingest(Array(51).fill(event))).statusCode, 400);
    database.failDiagnostic = true;
    const failed = await ingest([{ ...event, eventId: randomUUID() }]);
    assert.equal(failed.statusCode, 503);
    assert.equal(database.events.size, 2);
    database.failDiagnostic = false;
    const batch = Array.from({ length: 50 }, (_, i) => ({
      ...event,
      eventId: randomUUID(),
      sequence: i + 1,
    }));
    const batchReply = await ingest(batch);
    assert.equal(batchReply.statusCode, 200);
    assert.equal(batchReply.json().data.acceptedEventIds.length, 50);
    assert.equal(database.events.size, 52);
    await app.inject({
      method: 'GET',
      url: '/api/v1/sync/attendance?date=2026-12-01',
      headers: auth(),
    });
    assert(
      database.queryLog.some(
        (sql) => sql.includes('LEFT JOIN employee') && sql.includes('att.attendance_site_id ='),
      ),
    );
  } finally {
    await app.close();
  }
});

test('nontransactional attendance engine refuses UUID uploads without recording success', async () => {
  const app = await buildApp(
    loadEnv({
      NODE_ENV: 'production',
      DB_USER: 'test',
      DB_PASSWORD: 'test',
      DB_NAME: 'test',
      JWT_SECRET: 'isolated-test-secret',
    }),
  );
  const database = new FakeDatabase();
  database.engine = 'MyISAM';
  app.dbPools.getPool = async () => database as unknown as Db;
  try {
    const token = app.jwt.sign({
      sub: 'test',
      kind: 'site',
      serverAddress: 'test',
      siteId: 7,
      siteCode: 'TEST',
      siteName: 'Test',
      readerId: 5,
      tokenUse: 'access',
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/attendance/upload-v2',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        clientPunchId: randomUUID(),
        employeeId: 1,
        employeePin: 'test',
        clockTime: '2026-12-01 10:00:00',
        status: 0,
      },
    });
    assert.equal(response.statusCode, 503);
    assert.equal(response.json().data.code, 'CLOCK_MIGRATION_REQUIRED');
    assert.equal(database.attendance.length, 0);
  } finally {
    await app.close();
  }
});
