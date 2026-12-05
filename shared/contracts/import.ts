import { z } from 'zod';
import { Id, LocalDate, LocalTime, Warning } from './primitives';

/** Conservative MVP policy (PRD §7.1/§7.7). Not a provider limit; Session B verifies against real W&B/Worker limits. */
export const IMPORT_LIMITS = {
  maxOriginalBytesPerTurn: 10 * 1024 * 1024,
  maxPagesPerTurn: 10,
  maxPagesPerRequest: 1,
  maxDecodedImageBytes: 4 * 1024 * 1024,
  maxImageEdgePx: 2400,
  maxCandidatesPerDocument: 200,
  maxEvidenceChars: 160,
  visionMimeTypes: ['image/png', 'image/jpeg', 'image/webp'] as const,
  acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.ics', '.csv'] as const,
} as const;

const Base64 = z
  .string()
  .min(16)
  .max(Math.ceil((IMPORT_LIMITS.maxDecodedImageBytes * 4) / 3) + 4)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'malformed base64');

export const ImportVisionRequest = z
  .strictObject({
    consent: z.literal(true),
    documentId: Id,
    pages: z
      .array(
        z.strictObject({
          pageNumber: z.number().int().positive().max(500),
          mimeType: z.enum(IMPORT_LIMITS.visionMimeTypes),
          base64: Base64,
        }),
      )
      .min(1)
      .max(IMPORT_LIMITS.maxPagesPerRequest),
    locale: z.string().min(2).max(20),
    timezone: z.string().min(1).max(64),
  })
  .refine((r) => new Set(r.pages.map((p) => p.pageNumber)).size === r.pages.length, 'duplicate page numbers');
export type ImportVisionRequest = z.infer<typeof ImportVisionRequest>;

export const DocumentSourceRef = z.strictObject({
  documentId: Id,
  pageNumber: z.number().int().positive(),
  evidence: z.string().max(IMPORT_LIMITS.maxEvidenceChars).optional(),
  region: z
    .strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().min(0).max(1), height: z.number().min(0).max(1) })
    .optional(),
});
export type DocumentSourceRef = z.infer<typeof DocumentSourceRef>;

export const AMBIGUITY_CODES = [
  'MISSING_DATE',
  'MISSING_TERM_RANGE',
  'MISSING_END_TIME',
  'MISSING_TIME',
  'UNCLEAR_TEXT',
  'TIMEZONE_UNCLEAR',
  'MULTIPLE_MATCHES',
  'POSSIBLE_DUPLICATE',
  'EMBEDDED_INSTRUCTION_IGNORED',
] as const;

export const ExtractedCandidate = z.strictObject({
  candidateId: Id,
  kind: z.enum(['event', 'task', 'changeNotice', 'travel', 'unknown']),
  title: z.string().max(200).nullable(),
  localDate: LocalDate.nullable(),
  weekday: z.number().int().min(1).max(7).nullable(),
  startLocal: LocalTime.nullable(),
  endLocal: LocalTime.nullable(),
  endDayOffset: z.union([z.literal(0), z.literal(1)]).nullable(),
  allDay: z.boolean().nullable(),
  timezone: z.string().max(64).nullable(),
  locationLabel: z.string().max(200).nullable(),
  dueDate: LocalDate.nullable(),
  dueLocal: LocalTime.nullable(),
  recurrenceSuggestion: z
    .strictObject({ rule: z.string().max(200), startDate: LocalDate.nullable(), endDate: LocalDate.nullable() })
    .nullable(),
  notice: z
    .strictObject({
      operation: z.enum(['move', 'cancel', 'update', 'unknown']),
      originalLocalDate: LocalDate.optional(),
      originalStartLocal: LocalTime.optional(),
    })
    .optional(),
  sourceRefs: z.array(DocumentSourceRef).min(1).max(10),
  ambiguityCodes: z.array(z.string().max(40)).max(10),
});
export type ExtractedCandidate = z.infer<typeof ExtractedCandidate>;

export const ImportVisionResult = z.strictObject({
  documentId: Id,
  processedPageNumbers: z.array(z.number().int().positive()).max(IMPORT_LIMITS.maxPagesPerTurn),
  candidates: z.array(ExtractedCandidate).max(IMPORT_LIMITS.maxCandidatesPerDocument),
  warnings: z.array(Warning).max(50),
});
export type ImportVisionResult = z.infer<typeof ImportVisionResult>;

/** Server-side check B must also run: refs point at this document and processed pages only. */
export function validateCandidateRefs(result: ImportVisionResult): string[] {
  const errors: string[] = [];
  const pages = new Set(result.processedPageNumbers);
  const ids = new Set<string>();
  for (const c of result.candidates) {
    if (ids.has(c.candidateId)) errors.push(`duplicate candidateId ${c.candidateId}`);
    ids.add(c.candidateId);
    for (const r of c.sourceRefs) {
      if (r.documentId !== result.documentId) errors.push(`${c.candidateId}: foreign documentId`);
      if (!pages.has(r.pageNumber)) errors.push(`${c.candidateId}: page ${r.pageNumber} not processed`);
    }
  }
  return errors;
}

export const ImportIntent = z.enum(['add', 'reconcile', 'compare', 'cancel', 'planAround', 'replace', 'unspecified']);
export type ImportIntent = z.infer<typeof ImportIntent>;

export const ReviewedDocumentContext = z.strictObject({
  documents: z
    .array(
      z.strictObject({
        documentId: Id,
        label: z.string().max(120).optional(),
        selectedPages: z.array(z.number().int().positive()).max(IMPORT_LIMITS.maxPagesPerTurn),
        processedPages: z.array(z.number().int().positive()).max(IMPORT_LIMITS.maxPagesPerTurn),
        complete: z.boolean(),
      }),
    )
    .max(5),
  candidates: z.array(ExtractedCandidate).max(IMPORT_LIMITS.maxCandidatesPerDocument),
  intent: ImportIntent,
  replacementScope: z.strictObject({ from: LocalDate, through: LocalDate, targetIds: z.array(Id).max(200) }).optional(),
});
export type ReviewedDocumentContext = z.infer<typeof ReviewedDocumentContext>;
