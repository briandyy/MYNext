import { IMPORT_LIMITS } from '@shared/contracts';

export type DocKind = 'pdf' | 'image' | 'ics' | 'csv';

export interface PendingDoc {
  id: string;
  file: File;
  kind: DocKind;
  name: string;
  size: number;
  /** pages available (PDF) or 1 */
  pageCount: number;
  selectedPages: number[];
  thumbs: Record<number, string>;
  error?: string;
}

/** Verify by magic bytes as well as extension/MIME — a renamed file must not slip through (PRD §7.1). */
export async function sniffKind(file: File): Promise<DocKind | null> {
  const name = file.name.toLowerCase();
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const ascii = String.fromCharCode(...head);
  if (ascii.startsWith('%PDF-')) return 'pdf';
  if (head[0] === 0x89 && ascii.slice(1, 4) === 'PNG') return 'image';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image';
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'image';
  // text formats: check extension + that the head decodes as text
  const texty = head.every((b) => b === 9 || b === 10 || b === 13 || b >= 32 || b === 0xef || b === 0xbb || b === 0xbf);
  if (!texty) return null;
  if (name.endsWith('.ics') || file.type === 'text/calendar') return ascii.replace(/^﻿/, '').trimStart().startsWith('BEGIN:VCALENDAR') || ascii.includes('BEGIN') ? 'ics' : null;
  if (name.endsWith('.csv') || file.type === 'text/csv') return 'csv';
  return null;
}

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;
async function pdfjs() {
  if (!pdfjsPromise)
    pdfjsPromise = (async () => {
      const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    })();
  return pdfjsPromise;
}

type PdfDoc = Awaited<ReturnType<Awaited<ReturnType<typeof pdfjs>>['getDocument']>['promise']>;
const openDocs = new Map<string, Promise<PdfDoc>>();

export async function openPdf(id: string, file: File): Promise<PdfDoc> {
  let p = openDocs.get(id);
  if (!p) {
    p = pdfjs().then(async (lib) => lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise);
    openDocs.set(id, p);
  }
  return p;
}

export function closePdf(id: string) {
  const p = openDocs.get(id);
  openDocs.delete(id);
  p?.then((d) => d.loadingTask.destroy()).catch(() => undefined);
}

async function canvasToBase64(canvas: HTMLCanvasElement, maxBytes: number): Promise<{ base64: string; mimeType: 'image/jpeg' }> {
  for (const q of [0.85, 0.72, 0.6, 0.48]) {
    const url = canvas.toDataURL('image/jpeg', q);
    const b64 = url.slice(url.indexOf(',') + 1);
    if ((b64.length * 3) / 4 <= maxBytes) return { base64: b64, mimeType: 'image/jpeg' };
  }
  throw new Error('IMAGE_TOO_LARGE');
}

/** Render one PDF page to a canvas with its long edge capped. Pages are never all held in memory at once. */
export async function renderPdfPage(id: string, file: File, pageNumber: number, maxEdge: number): Promise<HTMLCanvasElement> {
  const doc = await openPdf(id, file);
  const page = await doc.getPage(pageNumber);
  const v1 = page.getViewport({ scale: 1 });
  const scale = Math.min(maxEdge / Math.max(v1.width, v1.height), 3);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport }).promise;
  page.cleanup();
  return canvas;
}

export async function pdfThumb(id: string, file: File, pageNumber: number): Promise<string> {
  const c = await renderPdfPage(id, file, pageNumber, 220);
  return c.toDataURL('image/jpeg', 0.7);
}

async function imageCanvas(file: File, maxEdge: number): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas;
}

export async function imageThumb(file: File): Promise<string> {
  return (await imageCanvas(file, 220)).toDataURL('image/jpeg', 0.7);
}

/** Prepare exactly one page for the vision endpoint: capped edge, re-encoded JPEG, bounded decoded size. */
export async function pagePayload(doc: PendingDoc, pageNumber: number) {
  const canvas = doc.kind === 'pdf' ? await renderPdfPage(doc.id, doc.file, pageNumber, IMPORT_LIMITS.maxImageEdgePx) : await imageCanvas(doc.file, IMPORT_LIMITS.maxImageEdgePx);
  const out = await canvasToBase64(canvas, IMPORT_LIMITS.maxDecodedImageBytes);
  canvas.width = 0;
  canvas.height = 0;
  return { pageNumber, ...out };
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
