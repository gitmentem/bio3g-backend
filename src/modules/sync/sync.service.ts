import { createHash } from 'node:crypto';
import type { RowDataPacket } from 'mysql2';
import type { FastifyInstance } from 'fastify';
import type { TAckReaderCommandsBody } from './sync.schemas.js';
import {
  attendanceExists,
  insertAttendance,
  listAttendanceByDate,
} from '../../db/repositories/attendance.repository.js';
import {
  employeeExistsForSite,
  findEmployeeByPin,
  listEmployees,
  setEmployeeAdminStatus,
} from '../../db/repositories/employees.repository.js';
import {
  countFaceTemplates,
  deleteFaceTemplate,
  findFaceTemplateByEmployeeId,
  listFaceTemplates,
  saveFaceTemplate,
} from '../../db/repositories/face-templates.repository.js';
import {
  createAppReader,
  findReaderById,
  findReaderBySerialNumber,
  updateReaderSeen,
  type IReaderRecord,
} from '../../db/repositories/readers.repository.js';
import {
  findReaderCommandById,
  listActiveReaderCommandRows,
  recordReaderCommandOutcome,
} from '../../db/repositories/reader-commands.repository.js';
import { parseReaderCommand } from './reader-command-types.js';
import { getDbNow, withPoolLease, withTransaction } from '../../db/pool.js';
import { setSerialNumberReader } from '../../db/repositories/serial-numbers.repository.js';
import {
  listJobSiteCodes,
  listWorkSiteActivityCodes,
} from '../../db/repositories/site-codes.repository.js';
import {
  getTemplateExpirySeconds,
  saveTemplateExpirySeconds,
} from '../../db/repositories/template-expiry.repository.js';
import { findSiteByCodeAndPassword } from '../../db/repositories/sites.repository.js';
import { AppError } from '../../plugins/response.js';
import type { IJwtUserPayload } from '../../types/auth.js';

async function getUserDb(app: FastifyInstance, user: IJwtUserPayload) {
  return app.dbPools.getPool(user.serverAddress);
}

export async function resolveReader(
  db: Awaited<ReturnType<typeof getUserDb>>,
  user: IJwtUserPayload,
): Promise<IReaderRecord> {
  if (user.readerId) {
    const reader = await findReaderById(db, user.readerId);
    if (reader) {
      return reader;
    }
  }

  if (!user.serialNumber) {
    throw new AppError('Reader serial number is required', 400, 'READER_SERIAL_REQUIRED');
  }

  const existingReader = await findReaderBySerialNumber(db, user.serialNumber);
  if (existingReader) {
    await setSerialNumberReader(db, {
      serialNumber: user.serialNumber,
      readerId: existingReader.readerId,
    });
    return existingReader;
  }

  const readerId = await createAppReader(db, {
    serialNumber: user.serialNumber,
    siteId: user.siteId,
  });
  await setSerialNumberReader(db, {
    serialNumber: user.serialNumber,
    readerId,
  });

  const createdReader = await findReaderById(db, readerId);
  if (!createdReader) {
    throw new AppError('Reader could not be created', 500, 'READER_CREATE_FAILED');
  }

  return createdReader;
}

export async function getEmployees(app: FastifyInstance, user: IJwtUserPayload) {
  const db = await getUserDb(app, user);
  return listEmployees(db, {
    siteId: user.siteId,
    readerId: user.readerId,
  });
}

export async function getEmployeeByPin(
  app: FastifyInstance,
  user: IJwtUserPayload,
  options: { pin: string },
) {
  const db = await getUserDb(app, user);
  return withPoolLease(db, async () => {
    const employee = await findEmployeeByPin(db, { siteId: user.siteId, pin: options.pin });

    if (!employee) {
      return { employee: null, faceTemplate: null };
    }

    const faceTemplate = await findFaceTemplateByEmployeeId(db, {
      siteId: user.siteId,
      employeeId: Number(employee.employeeId),
    });

    return { employee, faceTemplate };
  });
}

export async function getFaceTemplateCount(app: FastifyInstance, user: IJwtUserPayload) {
  const db = await getUserDb(app, user);
  return countFaceTemplates(db, {
    siteId: user.siteId,
    readerId: user.readerId,
  });
}

export async function getFaceTemplates(
  app: FastifyInstance,
  user: IJwtUserPayload,
  options: { limit: number; offset: number },
) {
  const db = await getUserDb(app, user);
  return listFaceTemplates(db, {
    siteId: user.siteId,
    readerId: user.readerId,
    limit: options.limit,
    offset: options.offset,
  });
}

export async function getJobSiteCodes(app: FastifyInstance, user: IJwtUserPayload) {
  const db = await getUserDb(app, user);
  return listJobSiteCodes(db, user.siteId);
}

export async function getWorkSiteActivityCodes(app: FastifyInstance, user: IJwtUserPayload) {
  const db = await getUserDb(app, user);
  return listWorkSiteActivityCodes(db, user.siteId);
}

export async function saveEmployeeFaceTemplate(
  app: FastifyInstance,
  user: IJwtUserPayload,
  options: { employeeId: number; faceData: string; template: string },
) {
  const db = await getUserDb(app, user);
  await withPoolLease(db, async () => {
    const employeeExists = await employeeExistsForSite(db, {
      siteId: user.siteId,
      employeeId: options.employeeId,
    });

    if (!employeeExists) {
      throw new AppError('Employee not found', 404, 'EMPLOYEE_NOT_FOUND');
    }

    await saveFaceTemplate(db, {
      siteId: user.siteId,
      employeeId: options.employeeId,
      faceData: options.faceData,
      template: options.template,
    });
  });
}

export async function deleteEmployeeFaceTemplate(
  app: FastifyInstance,
  user: IJwtUserPayload,
  options: { employeeId: number },
) {
  const db = await getUserDb(app, user);
  await deleteFaceTemplate(db, {
    siteId: user.siteId,
    employeeId: options.employeeId,
  });
}

export async function setEmployeeAdmin(
  app: FastifyInstance,
  user: IJwtUserPayload,
  options: { employeeId: number; isAdmin: boolean; sitePin: string },
) {
  const db = await getUserDb(app, user);
  return withPoolLease(db, async () => {
    const site = await findSiteByCodeAndPassword(db, user.siteCode, options.sitePin);
    if (!site || site.siteId !== user.siteId) {
      throw new AppError('Invalid site PIN', 401, 'INVALID_SITE_PIN');
    }

    const employeeExists = await employeeExistsForSite(db, {
      siteId: user.siteId,
      employeeId: options.employeeId,
    });
    if (!employeeExists) {
      throw new AppError('Employee not found', 404, 'EMPLOYEE_NOT_FOUND');
    }

    await setEmployeeAdminStatus(db, {
      siteId: user.siteId,
      employeeId: options.employeeId,
      isAdmin: options.isAdmin,
    });

    return {
      employeeId: options.employeeId,
      isAdmin: options.isAdmin,
    };
  });
}

export async function verifySitePassword(
  app: FastifyInstance,
  user: IJwtUserPayload,
  options: { sitePassword: string },
) {
  const db = await getUserDb(app, user);
  const site = await findSiteByCodeAndPassword(db, user.siteCode, options.sitePassword);

  return { isValid: site?.siteId === user.siteId };
}

const transactionalAttendancePools = new WeakSet<object>();
async function requireTransactionalAttendance(db: Awaited<ReturnType<typeof getUserDb>>) {
  if (transactionalAttendancePools.has(db)) return;
  const [rows] = await db.query<RowDataPacket[]>(`SELECT TABLE_NAME AS tableName, ENGINE AS engine
    FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('attendance','mobile_clock_receipts')`);
  if (rows.length !== 2 || rows.some((row) => String(row.engine).toLowerCase() !== 'innodb'))
    throw new AppError(
      'Transactional clock schema migration is required',
      503,
      'CLOCK_MIGRATION_REQUIRED',
    );
  transactionalAttendancePools.add(db);
}

export async function uploadAttendance(
  app: FastifyInstance,
  user: IJwtUserPayload,
  options: {
    clientPunchId?: string | undefined;
    employeeId: number;
    employeePin: string;
    clockTime: string;
    status: number;
    jobSiteCode: string;
    workSiteActivityCode: string;
    clockGps: string;
    clockPhoto: string;
  },
) {
  const db = await getUserDb(app, user);
  try {
    return await withPoolLease(db, async () => {
      const reader = await resolveReader(db, user);

      if (options.clientPunchId) {
        await requireTransactionalAttendance(db);
        const clientPunchId = options.clientPunchId;
        const hash = createHash('sha256')
          .update(
            JSON.stringify([
              options.employeeId,
              options.employeePin,
              options.clockTime,
              options.status,
              options.jobSiteCode,
              options.workSiteActivityCode,
              options.clockGps,
              options.clockPhoto,
            ]),
          )
          .digest('hex');
        return withTransaction(db, async (conn) => {
          await conn.execute(
            `INSERT INTO mobile_clock_receipts(site_id,reader_id,client_punch_id,payload_hash)
          VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE client_punch_id=VALUES(client_punch_id)`,
            [user.siteId, reader.readerId, clientPunchId, hash],
          );
          const [rows] = await conn.execute<RowDataPacket[]>(
            `SELECT attendance_id,payload_hash FROM mobile_clock_receipts
          WHERE site_id=? AND reader_id=? AND client_punch_id=? FOR UPDATE`,
            [user.siteId, reader.readerId, clientPunchId],
          );
          const receipt = rows[0]!;
          if (receipt.payload_hash !== hash)
            throw new AppError(
              'Punch ID was already used for different data',
              409,
              'CLOCK_ID_CONFLICT',
            );
          if (receipt.attendance_id)
            return {
              uploaded: false,
              duplicate: true,
              clientPunchId,
              attendanceId: Number(receipt.attendance_id),
            };
          // A .dat manual import (or old lost acknowledgement) has no client ID.
          // Link only an unclaimed legacy row; never collapse two distinct UUID punches.
          const [legacyRows] = await conn.execute<RowDataPacket[]>(
            `SELECT a.attendance_id FROM attendance AS a
          WHERE a.attendance_site_id=? AND a.reader_id=? AND a.employee_id=? AND a.clock=? AND a.status=?
          AND NOT EXISTS (SELECT 1 FROM mobile_clock_receipts AS r WHERE r.site_id=? AND r.reader_id=? AND r.attendance_id=a.attendance_id)
          ORDER BY a.attendance_id LIMIT 1 FOR UPDATE`,
            [
              user.siteId,
              reader.readerId,
              options.employeeId,
              options.clockTime,
              options.status,
              user.siteId,
              reader.readerId,
            ],
          );
          if (legacyRows[0]) {
            const attendanceId = Number(legacyRows[0].attendance_id);
            // Locking read rechecks ownership if another request claimed this row while we waited.
            const [claimed] = await conn.execute<RowDataPacket[]>(
              `SELECT client_punch_id FROM mobile_clock_receipts
            WHERE site_id=? AND reader_id=? AND attendance_id=? FOR UPDATE`,
              [user.siteId, reader.readerId, attendanceId],
            );
            if (!claimed.length) {
              await conn.execute(
                `UPDATE mobile_clock_receipts SET attendance_id=? WHERE site_id=? AND reader_id=? AND client_punch_id=?`,
                [attendanceId, user.siteId, reader.readerId, clientPunchId],
              );
              return { uploaded: false, duplicate: true, clientPunchId, attendanceId };
            }
          }
          const attendanceId = await insertAttendance(conn, {
            attendanceSiteId: user.siteId,
            employeeId: options.employeeId,
            employeePin: options.employeePin,
            readerId: reader.readerId,
            clockTime: options.clockTime,
            status: options.status,
            workCode: reader.overrideWorkCode || options.workSiteActivityCode,
            jobCode: options.jobSiteCode,
            clockGps: options.clockGps,
            clockPhoto: options.clockPhoto,
          });
          await conn.execute(
            `UPDATE mobile_clock_receipts SET attendance_id=? WHERE site_id=? AND reader_id=? AND client_punch_id=?`,
            [attendanceId, user.siteId, reader.readerId, clientPunchId],
          );
          return { uploaded: true, duplicate: false, clientPunchId, attendanceId };
        });
      }
      const duplicate = await attendanceExists(db, {
        employeeId: options.employeeId,
        readerId: reader.readerId,
        clockTime: options.clockTime,
        status: options.status,
        siteId: user.siteId,
      });

      if (duplicate) {
        return {
          uploaded: false,
          duplicate: true,
        };
      }

      await insertAttendance(db, {
        attendanceSiteId: user.siteId,
        employeeId: options.employeeId,
        employeePin: options.employeePin,
        readerId: reader.readerId,
        clockTime: options.clockTime,
        status: options.status,
        workCode: reader.overrideWorkCode || options.workSiteActivityCode,
        jobCode: options.jobSiteCode,
        clockGps: options.clockGps,
        clockPhoto: options.clockPhoto,
      });

      return {
        uploaded: true,
        duplicate: false,
      };
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    const errno = (error as { errno?: unknown })?.errno;
    const code =
      typeof errno === 'number' && Number.isInteger(errno) && errno > 0 && errno <= 65535
        ? `MYSQL_${errno}`
        : 'CLOCK_STORAGE_FAILED';
    throw new AppError('Clock storage failed', 503, code);
  }
}

export async function getAttendanceHistory(
  app: FastifyInstance,
  user: IJwtUserPayload,
  options: { date?: string | undefined },
) {
  const db = await getUserDb(app, user);
  const today = (await getDbNow(db)).slice(0, 10);
  const date = options.date ?? today;
  const attendance = await listAttendanceByDate(db, {
    siteId: user.siteId,
    date,
  });

  return {
    attendance,
    date,
  };
}

export async function getSyncStatus(app: FastifyInstance, user: IJwtUserPayload) {
  const db = await getUserDb(app, user);
  return withPoolLease(db, async () => {
    const reader = await resolveReader(db, user);

    await updateReaderSeen(db, {
      readerId: reader.readerId,
    });

    return {
      online: true,
      serverTime: await getDbNow(db),
    };
  });
}

export async function getTemplateExpiry(app: FastifyInstance, user: IJwtUserPayload) {
  const db = await getUserDb(app, user);
  const expirySeconds = await getTemplateExpirySeconds(db, user.siteId);

  return {
    expirySeconds: expirySeconds ?? 2,
  };
}

export async function saveTemplateExpiry(
  app: FastifyInstance,
  user: IJwtUserPayload,
  options: { expirySeconds: number },
) {
  const db = await getUserDb(app, user);
  await saveTemplateExpirySeconds(db, {
    siteId: user.siteId,
    expirySeconds: options.expirySeconds,
  });

  return {
    expirySeconds: options.expirySeconds,
  };
}

export async function getReaderCommands(app: FastifyInstance, user: IJwtUserPayload) {
  const db = await getUserDb(app, user);
  return withPoolLease(db, async () => {
    const reader = await resolveReader(db, user);

    const rows = await listActiveReaderCommandRows(db, { readerId: reader.readerId });

    const commands = [];
    for (const row of rows) {
      const parsed = parseReaderCommand(row.command);
      if (parsed.length === 0) {
        await recordReaderCommandOutcome(db, { command: row, success: false });
        continue;
      }

      for (const item of parsed) {
        commands.push({
          commandId: row.command_id,
          type: item.type,
          data: item.data,
        });
      }
    }

    return { commands };
  });
}

export async function acknowledgeReaderCommands(
  app: FastifyInstance,
  user: IJwtUserPayload,
  results: TAckReaderCommandsBody,
) {
  const db = await getUserDb(app, user);
  await withPoolLease(db, async () => {
    const reader = await resolveReader(db, user);

    for (const result of results) {
      const command = await findReaderCommandById(db, {
        readerId: reader.readerId,
        commandId: result.commandId,
      });

      if (!command) {
        continue;
      }

      await recordReaderCommandOutcome(db, { command, success: result.success });
    }
  });
}

export async function ingestDiagnostics(
  app: FastifyInstance,
  user: IJwtUserPayload,
  body: import('./sync.schemas.js').TStoredDiagnosticBatch,
) {
  const db = await getUserDb(app, user);
  try {
    return await withPoolLease(db, async () => {
      const reader = await resolveReader(db, user);
      await withTransaction(db, async (conn) => {
        const placeholders = body.events
          .map(() => '(?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(3))')
          .join(',');
        const params = body.events.flatMap((event) => [
          user.siteId,
          reader.readerId,
          event.eventId,
          event.timestamp.slice(0, 23).replace('T', ' '),
          event.action,
          event.outcome,
          event.attemptId ?? null,
          event.punchId ?? null,
          JSON.stringify(event),
        ]);
        await conn.execute(
          `INSERT INTO mobile_diagnostic_events
        (site_id,reader_id,event_id,occurred_at,action,outcome,attempt_id,client_punch_id,payload_json,received_at)
        VALUES ${placeholders} ON DUPLICATE KEY UPDATE event_id=VALUES(event_id)`,
          params,
        );
        await conn.execute(
          `DELETE FROM mobile_diagnostic_events WHERE site_id=? AND reader_id=?
        AND received_at < UTC_TIMESTAMP() - INTERVAL 14 DAY`,
          [user.siteId, reader.readerId],
        );
        // The nested derived table works on legacy MySQL as well as MySQL 8.
        await conn.execute(
          `DELETE FROM mobile_diagnostic_events WHERE site_id=? AND reader_id=? AND event_id NOT IN
        (SELECT event_id FROM (SELECT event_id FROM mobile_diagnostic_events WHERE site_id=? AND reader_id=?
          ORDER BY received_at DESC,event_id DESC LIMIT 20000) AS retained)`,
          [user.siteId, reader.readerId, user.siteId, reader.readerId],
        );
      });
      return { acceptedEventIds: body.events.map((e) => e.eventId) };
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('Diagnostic storage failed', 503, 'DIAGNOSTICS_STORAGE_FAILED');
  }
}
