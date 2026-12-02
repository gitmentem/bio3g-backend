import { ingestDiagnostics } from './sync.service.js';
import type { IJwtUserPayload } from '../../types/auth.js';
import type { TDiagnosticBatch } from './sync.schemas.js';
import type { FastifyInstance } from 'fastify';
import {
  ackReaderCommands,
  deleteFaceTemplate,
  faceTemplatesCount,
  listAttendance,
  listJobSiteCodes,
  listEmployees,
  listFaceTemplates,
  listReaderCommands,
  listWorkSiteActivityCodes,
  lookupEmployeeByPin,
  saveFaceTemplate,
  saveTemplateExpiryDuration,
  status,
  templateExpiry,
  updateEmployeeAdmin,
  uploadAttendanceClock,
  verifyPassword,
} from './sync.controller.js';
import {
  diagnosticBatchSchema,
  diagnosticBatchV2Schema,
  ackReaderCommandsSchema,
  attendanceHistoryQuerySchema,
  deleteFaceTemplateSchema,
  employeeLookupParamsSchema,
  faceTemplatesQuerySchema,
  saveFaceTemplateSchema,
  saveTemplateExpirySchema,
  setEmployeeAdminSchema,
  uploadAttendanceSchema,
  uploadAttendanceV2Schema,
  verifySitePasswordSchema,
} from './sync.schemas.js';

export async function syncRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/diagnostics/batch-v2',
    {
      preHandler: app.authenticateUser,
      bodyLimit: 65536,
      schema: { body: diagnosticBatchV2Schema },
    },
    async (req, reply) =>
      reply.ok(
        await ingestDiagnostics(
          app,
          req.user as IJwtUserPayload,
          req.body as import('./sync.schemas.js').TDiagnosticBatchV2,
        ),
      ),
  );
  // Dedicated v2 path prevents old deployments from silently discarding punch IDs.
  app.post(
    '/attendance/upload-v2',
    { preHandler: app.authenticateUser, schema: { body: uploadAttendanceV2Schema } },
    uploadAttendanceClock,
  );
  app.post(
    '/diagnostics/batch',
    { preHandler: app.authenticateUser, bodyLimit: 65536, schema: { body: diagnosticBatchSchema } },
    async (req, reply) =>
      reply.ok(
        await ingestDiagnostics(app, req.user as IJwtUserPayload, req.body as TDiagnosticBatch),
      ),
  );

  app.get('/status', { preHandler: app.authenticateUser }, status);

  app.get(
    '/attendance',
    {
      preHandler: app.authenticateUser,
      schema: { querystring: attendanceHistoryQuerySchema },
    },
    listAttendance,
  );

  app.get('/employees', { preHandler: app.authenticateUser }, listEmployees);

  app.get(
    '/employees/:pin',
    {
      preHandler: app.authenticateUser,
      schema: { params: employeeLookupParamsSchema },
    },
    lookupEmployeeByPin,
  );

  app.post(
    '/employees/admin',
    {
      preHandler: app.authenticateUser,
      schema: { body: setEmployeeAdminSchema },
    },
    updateEmployeeAdmin,
  );

  app.post(
    '/site/verify-password',
    {
      preHandler: app.authenticateUser,
      schema: { body: verifySitePasswordSchema },
    },
    verifyPassword,
  );

  app.get('/job-site-codes', { preHandler: app.authenticateUser }, listJobSiteCodes);

  app.get(
    '/work-site-activity-codes',
    { preHandler: app.authenticateUser },
    listWorkSiteActivityCodes,
  );

  app.get('/face-templates/count', { preHandler: app.authenticateUser }, faceTemplatesCount);

  app.get('/template-expiry', { preHandler: app.authenticateUser }, templateExpiry);

  app.post(
    '/template-expiry/save',
    {
      preHandler: app.authenticateUser,
      schema: { body: saveTemplateExpirySchema },
    },
    saveTemplateExpiryDuration,
  );

  app.get(
    '/face-templates',
    {
      preHandler: app.authenticateUser,
      schema: { querystring: faceTemplatesQuerySchema },
    },
    listFaceTemplates,
  );

  app.post(
    '/face-templates/save',
    {
      preHandler: app.authenticateUser,
      schema: { body: saveFaceTemplateSchema },
    },
    saveFaceTemplate,
  );

  app.post(
    '/face-templates/delete',
    {
      preHandler: app.authenticateUser,
      schema: { body: deleteFaceTemplateSchema },
    },
    deleteFaceTemplate,
  );

  app.post(
    '/attendance/upload',
    {
      preHandler: app.authenticateUser,
      schema: { body: uploadAttendanceSchema },
    },
    uploadAttendanceClock,
  );

  app.get('/reader-commands', { preHandler: app.authenticateUser }, listReaderCommands);

  app.post(
    '/reader-commands/ack',
    {
      preHandler: app.authenticateUser,
      schema: { body: ackReaderCommandsSchema },
    },
    ackReaderCommands,
  );
}
