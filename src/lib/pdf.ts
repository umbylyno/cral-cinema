// Lettura e divisione del PDF del lotto, interamente nel browser.
// pdf.js estrae il testo di ogni pagina (per gli estrattori), pdf-lib
// ritaglia ogni pagina come PDF singolo da conservare e consegnare.

import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument } from 'pdf-lib';
import type { TextItem } from './extractors';

GlobalWorkerOptions.workerSrc = workerUrl;

export type ParsedBatchPdf = {
  pageCount: number;
  /** Item di testo per pagina, con coordinate. */
  pages: TextItem[][];
  /** PDF singolo per pagina, pronto per l'upload. */
  pagePdfs: Uint8Array[];
};

export async function parseBatchPdf(file: File): Promise<ParsedBatchPdf> {
  const bytes = new Uint8Array(await file.arrayBuffer());

  const doc = await getDocument({ data: bytes.slice() }).promise;
  const pages: TextItem[][] = [];
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const items: TextItem[] = [];
    for (const item of content.items) {
      if ('str' in item) {
        items.push({
          str: item.str,
          x: item.transform[4],
          y: item.transform[5],
        });
      }
    }
    pages.push(items);
  }

  const source = await PDFDocument.load(bytes);
  const pagePdfs: Uint8Array[] = [];
  for (let index = 0; index < source.getPageCount(); index++) {
    const single = await PDFDocument.create();
    const [copied] = await single.copyPages(source, [index]);
    single.addPage(copied);
    pagePdfs.push(await single.save());
  }

  return { pageCount: doc.numPages, pages, pagePdfs };
}
