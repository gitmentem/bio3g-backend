import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { IJwtUserPayload } from '../../types/auth.js';
import type {
  TAckReaderCommandsBody,
  TAttendanceHistoryQuery,
  TDeleteFaceTemplateBody,
  TEmployeeLookupParams,
  TFaceTemplatesQuery,
  TSaveFaceTemplateBody,
  TSaveTemplateExpiryBody,
  TSetEmployeeAdminBody,
  TUploadAttendanceBody,
  TVerifySitePasswordBody,
} from './sync.schemas.js';
import {
  acknowledgeReaderCommands,
  deleteEmployeeFaceTemplate,
  getAttendanceHistory,
  getEmployeeByPin,
  getEmployees,
  getFaceTemplateCount,
  getFaceTemplates,
  getJobSiteCodes,
  getReaderCommands,
  getSyncStatus,
  getTemplateExpiry,
  getWorkSiteActivityCodes,
  saveEmployeeFaceTemplate,
  saveTemplateExpiry,
  setEmployeeAdmin,
  uploadAttendance,
  ingestDiagnostics,
  verifySitePassword,
} from './sync.service.js';

export async function status(req: FastifyRequest, reply: FastifyReply) {
  const result = await getSyncStatus(req.server, req.user as IJwtUserPayload);
  return reply.ok(result);
}

export async function listEmployees(req: FastifyRequest, reply: FastifyReply) {
  const employees = await getEmployees(req.server, req.user as IJwtUserPayload);
  return reply.ok({ employees });
}

export async function lookupEmployeeByPin(req: FastifyRequest, reply: FastifyReply) {
  const params = req.params as TEmployeeLookupParams;
  const result = await getEmployeeByPin(req.server, req.user as IJwtUserPayload, params);
  return reply.ok(result);
}

export async function listAttendance(req: FastifyRequest, reply: FastifyReply) {
  const query = req.query as TAttendanceHistoryQuery;
  const result = await getAttendanceHistory(req.server, req.user as IJwtUserPayload, query);
  return reply.ok(result);
}

export async function faceTemplatesCount(req: FastifyRequest, reply: FastifyReply) {
  const count = await getFaceTemplateCount(req.server, req.user as IJwtUserPayload);
  return reply.ok({ count });
}

export async function listFaceTemplates(req: FastifyRequest, reply: FastifyReply) {
  const query = req.query as TFaceTemplatesQuery;
  const templates = await getFaceTemplates(req.server, req.user as IJwtUserPayload, query);

  return reply.ok({
    templates,
    pagination: {
      limit: query.limit,
      offset: query.offset,
    },
  });
}

export async function templateExpiry(req: FastifyRequest, reply: FastifyReply) {
  const result = await getTemplateExpiry(req.server, req.user as IJwtUserPayload);
  return reply.ok(result);
}

export async function saveTemplateExpiryDuration(req: FastifyRequest, reply: FastifyReply) {
  const body = req.body as TSaveTemplateExpiryBody;
  const result = await saveTemplateExpiry(req.server, req.user as IJwtUserPayload, body);
  return reply.ok({
    ...result,
    message: 'Template expiry duration saved',
  });
}

export async function listJobSiteCodes(req: FastifyRequest, reply: FastifyReply) {
  const jobSiteCodes = await getJobSiteCodes(req.server, req.user as IJwtUserPayload);
  return reply.ok({ jobSiteCodes });
}

export async function listWorkSiteActivityCodes(req: FastifyRequest, reply: FastifyReply) {
  const workSiteActivityCodes = await getWorkSiteActivityCodes(
    req.server,
    req.user as IJwtUserPayload,
  );
  return reply.ok({ workSiteActivityCodes });
}

export async function saveFaceTemplate(req: FastifyRequest, reply: FastifyReply) {
  const body = req.body as TSaveFaceTemplateBody;
  await saveEmployeeFaceTemplate(req.server, req.user as IJwtUserPayload, body);
  return reply.ok({ message: 'Face template saved' });
}

export async function deleteFaceTemplate(req: FastifyRequest, reply: FastifyReply) {
  const body = req.body as TDeleteFaceTemplateBody;
  await deleteEmployeeFaceTemplate(req.server, req.user as IJwtUserPayload, body);
  return reply.ok({ message: 'Face template deleted' });
}

export async function updateEmployeeAdmin(req: FastifyRequest, reply: FastifyReply) {
  const body = req.body as TSetEmployeeAdminBody;
  const result = await setEmployeeAdmin(req.server, req.user as IJwtUserPayload, body);
  return reply.ok({
    ...result,
    message: result.isAdmin ? 'Employee promoted to admin' : 'Employee removed as admin',
  });
}

export async function uploadAttendanceClock(req: FastifyRequest, reply: FastifyReply) {
  const body = req.body as TUploadAttendanceBody;
  const requestId = randomUUID();
  const started = performance.now();
  reply.header('X-Bio3g-Request-Id', requestId);
  const record = (
    outcome: 'success' | 'failure',
    context: { attendanceId?: number; responseDuplicate?: boolean; httpStatus: number },
    errorCode?: string,
  ) => {
    if (!body.clientPunchId || !req.url.split('?')[0]?.endsWith('/attendance/upload-v2')) return;
    // Independent best-effort evidence. Never replace the clock transaction's result/error.
    void ingestDiagnostics(req.server, req.user as IJwtUserPayload, {
      events: [
        {
          version: 2,
          eventId: randomUUID(),
          sessionId: requestId,
          sequence: 1,
          timestamp: new Date().toISOString(),
          action: 'server.upload',
          outcome,
          appVersion: '1',
          platform: 'server',
          osVersion: 'node',
          punchId: body.clientPunchId,
          stage: 'server.attendance.transaction',
          durationMs: performance.now() - started,
          context: { ...context, requestId },
          ...(errorCode ? { errorCode } : {}),
        },
      ],
    }).catch(() => req.log.warn({ requestId }, 'Clock diagnostic persistence failed'));
  };
  try {
    const result = await uploadAttendance(req.server, req.user as IJwtUserPayload, body);
    record('success', {
      httpStatus: 200,
      ...('attendanceId' in result ? { attendanceId: result.attendanceId } : {}),
      responseDuplicate: result.duplicate,
    });
    return reply.ok({ ...result, requestId });
  } catch (error) {
    const failure = error as { code?: string; statusCode?: number };
    const code =
      typeof failure.code === 'string' &&
      /^(MYSQL_[0-9]{1,5}|CLOCK_STORAGE_FAILED|CLOCK_MIGRATION_REQUIRED|CLOCK_ID_CONFLICT|DB_POOL_LIMIT_REACHED|DATABASE_CONNECTION_ERROR|UNAUTHORIZED)$/.test(
        failure.code,
      )
        ? failure.code
        : 'UNEXPECTED';
    record('failure', { httpStatus: failure.statusCode ?? 500 }, code);
    throw error;
  }
}

export async function listReaderCommands(req: FastifyRequest, reply: FastifyReply) {
  const result = await getReaderCommands(req.server, req.user as IJwtUserPayload);
  return reply.ok(result);
}

export async function ackReaderCommands(req: FastifyRequest, reply: FastifyReply) {
  const body = req.body as TAckReaderCommandsBody;
  await acknowledgeReaderCommands(req.server, req.user as IJwtUserPayload, body);
  return reply.ok({});
}

export async function verifyPassword(req: FastifyRequest, reply: FastifyReply) {
  const body = req.body as TVerifySitePasswordBody;
  const result = await verifySitePassword(req.server, req.user as IJwtUserPayload, body);
  return reply.ok(result);
}
