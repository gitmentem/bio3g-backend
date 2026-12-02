import { z } from 'zod';

export const faceTemplatesQuerySchema = z.object({
  limit: z.coerce.number().int().positive().max(100).default(20),
  offset: z.coerce.number().int().nonnegative().default(0),
});

export type TFaceTemplatesQuery = z.infer<typeof faceTemplatesQuerySchema>;

export const saveFaceTemplateSchema = z.object({
  employeeId: z.coerce.number().int().positive(),
  faceData: z.string().min(1),
  template: z.string().min(1),
});

export type TSaveFaceTemplateBody = z.infer<typeof saveFaceTemplateSchema>;

export const deleteFaceTemplateSchema = z.object({
  employeeId: z.coerce.number().int().positive(),
});

export type TDeleteFaceTemplateBody = z.infer<typeof deleteFaceTemplateSchema>;

export const setEmployeeAdminSchema = z.object({
  employeeId: z.coerce.number().int().positive(),
  isAdmin: z.boolean(),
  sitePin: z.string().min(1),
});

export type TSetEmployeeAdminBody = z.infer<typeof setEmployeeAdminSchema>;

export const uploadAttendanceSchema = z.object({
  clientPunchId: z.string().uuid().optional(),
  employeeId: z.coerce.number().int().positive(),
  employeePin: z.string().min(1),
  clockTime: z.string().min(1),
  status: z.coerce.number().int().min(0).max(1),
  jobSiteCode: z.string().optional().default(''),
  workSiteActivityCode: z.string().optional().default(''),
  clockGps: z.string().optional().default(''),
  clockPhoto: z.string().optional().default(''),
});

export const uploadAttendanceV2Schema = uploadAttendanceSchema.required({ clientPunchId: true });

export type TUploadAttendanceBody = z.infer<typeof uploadAttendanceSchema>;

export const attendanceHistoryQuerySchema = z
  .object({
    date: z.string().min(1).optional(),
  })
  .default({});

export type TAttendanceHistoryQuery = z.infer<typeof attendanceHistoryQuerySchema>;

export const saveTemplateExpirySchema = z.object({
  expirySeconds: z.coerce.number().int().positive(),
});

export type TSaveTemplateExpiryBody = z.infer<typeof saveTemplateExpirySchema>;

export const ackReaderCommandsSchema = z
  .array(
    z.object({
      commandId: z.coerce.number().int().positive(),
      success: z.boolean(),
    }),
  )
  .min(1);

export type TAckReaderCommandsBody = z.infer<typeof ackReaderCommandsSchema>;

export const employeeLookupParamsSchema = z.object({
  pin: z.string().min(1),
});

export type TEmployeeLookupParams = z.infer<typeof employeeLookupParamsSchema>;

export const verifySitePasswordSchema = z.object({
  sitePassword: z.string().min(1),
});

export type TVerifySitePasswordBody = z.infer<typeof verifySitePasswordSchema>;

export const diagnosticEventSchema = z
  .object({
    sequence: z.number().int().positive(),
    utcOffsetMinutes: z.number().int().min(-840).max(840).optional(),
    version: z.literal(1),
    eventId: z.string().uuid(),
    sessionId: z.string().uuid(),
    timestamp: z.string().datetime(),
    action: z.enum([
      'session',
      'scan',
      'recognition',
      'liveness',
      'quality',
      'clock.save',
      'clock.skip',
      'clock.confirmed',
      'upload',
      'sdk.init',
      'sdk.stage',
      'diagnostics.dropped',
    ]),
    outcome: z.enum(['started', 'success', 'failure', 'skipped', 'retry', 'interrupted']),
    appVersion: z.string().regex(/^[0-9.]{1,30}$/),
    platform: z.enum(['android', 'ios']),
    osVersion: z.string().regex(/^[a-zA-Z0-9_.-]{1,50}$/),
    deviceModel: z
      .string()
      .regex(/^[a-zA-Z0-9_.:-]{1,100}$/)
      .optional(),
    sdkVersion: z
      .string()
      .regex(/^[a-zA-Z0-9_.:-]{1,100}$/)
      .optional(),
    attemptId: z.string().uuid().optional(),
    punchId: z.string().uuid().optional(),
    employeeId: z.number().int().positive().optional(),
    durationMs: z.number().nonnegative().max(86400000).optional(),
    reason: z
      .enum([
        'DUPLICATE',
        'NO_LOCATION',
        'NO_MATCH',
        'NOT_CONFIRMED',
        'SDK_BUSY',
        'NO_EMPLOYEE',
        'WRONG_SCOPE',
      ])
      .optional(),
    errorCode: z
      .string()
      .regex(
        /^(HTTP_[0-9]{3}|MYSQL_[0-9]{1,5}|CLOCK_STORAGE_FAILED|CLOCK_MIGRATION_REQUIRED|CLOCK_ID_CONFLICT|DB_POOL_LIMIT_REACHED|DATABASE_CONNECTION_ERROR|UNAUTHORIZED|SQLITE_[0-9]{1,5}|SQLITE_(BUSY|LOCKED|FULL|IOERR|CORRUPT|READONLY|CONSTRAINT)|E(NOSPC|IO|ACCES)|NETWORK|UNEXPECTED|LIVENESS_FAILED|CANCELLED|NO_FACE_TIMEOUT|NO_TEMPLATES|SDK_NOT_INIT|SDK_INIT_FAILED|CAMERA_PERMISSION_DENIED|ACTIVITY_NULL|LICENSE_STATE_ERROR|MATCH_ERROR|SCAN_IN_PROGRESS|CAMERA_ERROR|EXTRACTION_ERROR|FRAME_PROCESSING_ERROR|NO_EMPLOYEE)$/,
      )
      .optional(),
    stage: z
      .string()
      .regex(/^[a-zA-Z0-9_.:-]{1,100}$/)
      .optional(),
    model: z
      .enum([
        '2d_light',
        '2d_ensemble_light',
        'blf_front',
        'blf_back',
        'fda',
        '100m',
        'estimation',
        'light',
      ])
      .optional(),
    camera: z.enum(['front', 'rear']).optional(),
    rapid: z.boolean().optional(),
    livenessEnabled: z.boolean().optional(),
    matchThreshold: z.number().min(0).max(1).optional(),
    livenessThresholdDefault: z.boolean().optional(),
    frameWidth: z.number().int().positive().max(16384).optional(),
    frameHeight: z.number().int().positive().max(16384).optional(),
    faceCount: z.number().int().nonnegative().max(1000).optional(),
    score: z.number().finite().optional(),
    retry: z.number().int().nonnegative().max(1000000).optional(),
    count: z.number().int().nonnegative().optional(),
    verdict: z
      .enum(['real', 'fake', 'live', 'spoof', 'liveness_live', 'liveness_fake', 'other'])
      .optional(),
  })
  .strict();
export const diagnosticBatchSchema = z
  .object({ events: z.array(diagnosticEventSchema).min(1).max(50) })
  .strict();
export type TDiagnosticBatch = z.infer<typeof diagnosticBatchSchema>;

// Strict failure metadata: no arbitrary strings, payloads, SQL or biometric data.
const metric = z.number().finite();
const label = z.string().regex(/^[a-zA-Z0-9_.:-]{1,100}$/);
export const diagnosticFrameSchema = z
  .object({
    timestampMs: metric,
    frameIndex: metric,
    elapsedMs: metric,
    width: metric.optional(),
    height: metric.optional(),
    rotation: metric.optional(),
    previewWidth: metric.optional(),
    previewHeight: metric.optional(),
    scale: metric.optional(),
    faceCount: metric.optional(),
    detectionScore: metric.optional(),
    qualityScore: metric.optional(),
    qualityAvailable: z.boolean().optional(),
    detectionAvailable: z.boolean().optional(),
    qualityThreshold: metric.optional(),
    detectionThreshold: metric.optional(),
    left: metric.optional(),
    top: metric.optional(),
    right: metric.optional(),
    bottom: metric.optional(),
    facePixelWidth: metric.optional(),
    facePixelHeight: metric.optional(),
    exposureTimeNs: metric.optional(),
    iso: metric.optional(),
    focusState: metric.optional(),
    exposureState: metric.optional(),
    whiteBalanceState: metric.optional(),
    focusDistance: metric.optional(),
    cameraMetadataAgeMs: metric.optional(),
    sampleLumaMean: metric.optional(),
    sampleLumaStdDev: metric.optional(),
    sampleEdgeMean: metric.optional(),
    livenessScore: metric.optional(),
    camera: z.enum(['front', 'rear']),
    livenessVerdict: z.enum(['real', 'fake', 'other']).optional(),
    outcome: label,
    errorClass: label.optional(),
    sdkErrorCode: z
      .string()
      .regex(/^0x[0-9a-fA-F]{1,16}$/)
      .optional(),
  })
  .strict();
export const diagnosticContextSchema = z
  .object({
    exitReason: metric.optional(),
    exitStatus: metric.optional(),
    exitTimestampMs: metric.optional(),
    exitPssKb: metric.optional(),
    exitRssKb: metric.optional(),
    appState: z.enum(['active', 'background', 'inactive', 'unknown', 'extension']).optional(),
    networkType: z
      .enum([
        'none',
        'unknown',
        'cellular',
        'wifi',
        'bluetooth',
        'ethernet',
        'wimax',
        'vpn',
        'other',
      ])
      .optional(),
    connected: z.boolean().optional(),
    reachable: z.boolean().optional(),
    memoryAvailableBytes: metric.nonnegative().optional(),
    memoryTotalBytes: metric.nonnegative().optional(),
    heapUsedBytes: metric.nonnegative().optional(),
    heapMaxBytes: metric.nonnegative().optional(),
    freeStorageBytes: metric.nonnegative().optional(),
    lowMemory: z.boolean().optional(),
    powerSave: z.boolean().optional(),
    thermalStatus: metric.optional(),
    batteryPercent: metric.optional(),
    processUptimeMs: metric.nonnegative().optional(),
    pendingClocks: metric.nonnegative().optional(),
    templateCount: metric.nonnegative().optional(),
    requestId: label.optional(),
    httpStatus: metric.optional(),
    attendanceId: metric.optional(),
    responseDuplicate: z.boolean().optional(),
    deviceManufacturer: label.optional(),
    deviceModel: label.optional(),
    sdkVersion: label.optional(),
    matchThreshold: metric.optional(),
    livenessEnabled: z.boolean().optional(),
    model: z.enum(['2d_light', '2d_ensemble_light']).optional(),
    framesObserved: metric.nonnegative().optional(),
    framesEvicted: metric.nonnegative().optional(),
  })
  .strict();
export const diagnosticReportSchema = diagnosticEventSchema
  .extend({
    version: z.literal(2),
    action: z.literal('failure.report'),
    context: diagnosticContextSchema,
    frames: z.array(diagnosticFrameSchema).max(12),
    timeline: z
      .array(
        diagnosticEventSchema.pick({
          timestamp: true,
          action: true,
          outcome: true,
          stage: true,
          errorCode: true,
          durationMs: true,
        }),
      )
      .max(24),
  })
  .strict();
export const diagnosticServerEventSchema = diagnosticEventSchema
  .extend({
    version: z.literal(2),
    action: z.literal('server.upload'),
    platform: z.literal('server'),
    context: diagnosticContextSchema,
  })
  .strict();
export const diagnosticBatchV2Schema = z
  .object({
    events: z
      .array(z.union([diagnosticEventSchema, diagnosticReportSchema]))
      .min(1)
      .max(50),
  })
  .strict();

export type TDiagnosticBatchV2 = z.infer<typeof diagnosticBatchV2Schema>;

export type TStoredDiagnosticBatch = {
  events: (TDiagnosticBatchV2['events'][number] | z.infer<typeof diagnosticServerEventSchema>)[];
};
