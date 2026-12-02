import type { PoolConnection } from 'mysql2/promise';
import type { RowDataPacket } from 'mysql2';
import type { Db } from '../pool.js';
import { execute, query } from '../pool.js';

export interface IAttendanceUploadInput {
  attendanceSiteId: number;
  employeeId: number;
  employeePin: string;
  readerId: number;
  clockTime: string;
  status: number;
  workCode: string;
  jobCode: string;
  clockGps: string;
  clockPhoto: string;
}

export interface IAttendanceRecord {
  attendanceId: number;
  employeeId: number;
  employeePin: string;
  employeeName: string;
  employeeStatus: string;
  readerId: number;
  readerName: string;
  clockTime: string;
  status: number;
}

interface IAttendanceRow extends RowDataPacket {
  attendance_id: number;
  employee_id: number;
  employee_pin: string | null;
  employee_name: string | null;
  employee_status: string | null;
  reader_id: number;
  reader_name: string | null;
  clock: string;
  status: number;
}

function toAttendanceRecord(row: IAttendanceRow): IAttendanceRecord {
  return {
    attendanceId: Number(row.attendance_id),
    employeeId: Number(row.employee_id),
    employeePin: row.employee_pin === null ? '' : String(row.employee_pin),
    employeeName: row.employee_name === null ? '' : String(row.employee_name),
    employeeStatus: row.employee_status === null ? '' : String(row.employee_status),
    readerId: Number(row.reader_id),
    readerName: row.reader_name === null ? '' : String(row.reader_name),
    clockTime: String(row.clock),
    status: Number(row.status),
  };
}

export async function attendanceExists(
  db: Db,
  options: {
    employeeId: number;
    readerId: number;
    clockTime: string;
    status: number;
    siteId: number;
  },
): Promise<boolean> {
  const rows = await query<Array<RowDataPacket & { attendance_id: number }>>(
    db,
    `
      SELECT attendance_id
      FROM attendance
      WHERE employee_id = ?
        AND reader_id = ?
        AND clock = ? AND status = ? AND attendance_site_id = ?
      LIMIT 1
    `,
    [options.employeeId, options.readerId, options.clockTime, options.status, options.siteId],
  );

  return rows.length > 0;
}

export async function insertAttendance(
  db: Db | PoolConnection,
  input: IAttendanceUploadInput,
): Promise<number> {
  const sql = `
      INSERT INTO attendance (
        attendance_site_id,
        employee_pin,
        employee_id,
        reader_id,
        clock,
        mode,
        status,
        work,
        job,
        downloaded,
        mask,
        temperature,
        clock_gps,
        clock_photo,
        site_activity_code
      )
      VALUES (?, ?, ?, ?, ?, 15, ?, ?, ?, 'No', 0, 0.0, ?, ?, NULL)
    `;
  const params = [
    input.attendanceSiteId,
    input.employeePin,
    input.employeeId,
    input.readerId,
    input.clockTime,
    input.status,
    input.workCode,
    input.jobCode,
    input.clockGps,
    input.clockPhoto,
  ];
  const result =
    'getConnection' in db
      ? await execute(db, sql, params)
      : (await db.execute<import('mysql2').ResultSetHeader>(sql, params))[0];
  return result.insertId;
}

export async function listAttendanceByDate(
  db: Db,
  options: { siteId: number; date: string },
): Promise<IAttendanceRecord[]> {
  const rows = await query<IAttendanceRow[]>(
    db,
    `
      SELECT
        att.attendance_id,
        att.employee_id,
        COALESCE(emp.pin, att.employee_pin) AS employee_pin,
        emp.name AS employee_name,
        emp.status AS employee_status,
        att.reader_id,
        rdr.name AS reader_name,
        att.clock,
        att.status
      FROM attendance AS att
      LEFT JOIN employee AS emp
        ON att.employee_id = emp.employee_id
      LEFT JOIN reader AS rdr
        ON att.reader_id = rdr.reader_id
      WHERE (att.attendance_site_id = ?
        OR (COALESCE(att.attendance_site_id,0) = 0 AND emp.site_id = ?))
        AND DATE(att.clock) = ?
      ORDER BY emp.name ASC, att.employee_id ASC, att.clock ASC, att.attendance_id ASC
    `,
    [options.siteId, options.siteId, options.date],
  );

  return rows.map(toAttendanceRecord);
}
