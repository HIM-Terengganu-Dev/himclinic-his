import {
  PDFDocument,
  PDFFont,
  PDFImage,
  PDFPage,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { StockCountItem, StockCountSession } from '@/types/stockCount';
import {
  STOCK_COUNT_FORM_META,
  formatAuditDateDisplay,
  formatQty,
  getStripsPerSku,
} from '@/lib/utils/stockCount';

const PAGE_WIDTH = 595.28; // A4 portrait pt
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2; // 499.28 pt
const FOOTER_RESERVE_Y = 66; // y coordinate above which body content must stay

// Column widths summing strictly to CONTENT_WIDTH (499.28)
const COL_NO = 25;
const COL_ITEMS = 176;
const COL_SYS = 55;
const COL_MANUAL = 68;
const COL_DAMAGE = 52;
const COL_MISSING = 52;
const COL_RECOUNTED =
  CONTENT_WIDTH - (COL_NO + COL_ITEMS + COL_SYS + COL_MANUAL + COL_DAMAGE + COL_MISSING); // ~71.28
const COL_REMARKS = COL_DAMAGE + COL_MISSING + COL_RECOUNTED;

const BLACK = rgb(0, 0, 0);
const MUTED_TEXT = rgb(0.28, 0.28, 0.28);
const MISMATCH_BG = rgb(0.992, 0.937, 0.937); // subtle soft red (#FDEFEF)
const MISMATCH_TEXT = rgb(0.65, 0.09, 0.09);

/**
 * Strip/normalize characters unsupported by StandardFonts WinAnsi encoding
 * so pdf-lib never crashes on user-typed Unicode remarks.
 */
function safeWinAnsi(text: string | null | undefined): string {
  if (!text) return '';
  return String(text)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u00D7/g, 'x')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, '');
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const clean = safeWinAnsi(text).trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Break extremely long unbroken token (e.g. SKU code) character by character
      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, size) <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawCenteredText(
  page: PDFPage,
  text: string,
  x: number,
  width: number,
  y: number,
  font: PDFFont,
  size: number,
  color = BLACK
) {
  const clean = safeWinAnsi(text);
  const tw = font.widthOfTextAtSize(clean, size);
  page.drawText(clean, {
    x: x + Math.max(0, (width - tw) / 2),
    y,
    font,
    size,
    color,
  });
}

function drawHeaderBox(
  page: PDFPage,
  fonts: { regular: PDFFont; bold: PDFFont },
  session: StockCountSession,
  pageNumber: number,
  totalPages: number
): number {
  const topY = PAGE_HEIGHT - 34;
  const height = 80;
  const bottomY = topY - height;
  const splitX = MARGIN_X + CONTENT_WIDTH * 0.64; // ~367.5
  const midY = bottomY + 36; // horizontal divider (top=44pt, bottom=36pt)

  // Outer thick border matching HIM-FRM-OP-003
  page.drawRectangle({
    x: MARGIN_X,
    y: bottomY,
    width: CONTENT_WIDTH,
    height,
    borderColor: BLACK,
    borderWidth: 2,
  });

  // Inner vertical divider
  page.drawLine({
    start: { x: splitX, y: topY },
    end: { x: splitX, y: bottomY },
    thickness: 1.5,
    color: BLACK,
  });

  // Inner horizontal divider
  page.drawLine({
    start: { x: MARGIN_X, y: midY },
    end: { x: MARGIN_X + CONTENT_WIDTH, y: midY },
    thickness: 1.5,
    color: BLACK,
  });

  // Left top: COMPANY
  page.drawText('COMPANY:', {
    x: MARGIN_X + 6,
    y: topY - 14,
    font: fonts.bold,
    size: 11.5,
    color: BLACK,
  });
  drawCenteredText(
    page,
    STOCK_COUNT_FORM_META.company,
    MARGIN_X,
    splitX - MARGIN_X,
    midY + 12,
    fonts.bold,
    12.5
  );

  // Left bottom: TITLE
  page.drawText('TITLE:', {
    x: MARGIN_X + 6,
    y: midY - 14,
    font: fonts.bold,
    size: 11.5,
    color: BLACK,
  });
  drawCenteredText(
    page,
    STOCK_COUNT_FORM_META.title,
    MARGIN_X,
    splitX - MARGIN_X,
    bottomY + 10,
    fonts.bold,
    12.5
  );

  // Right top rows — evenly spaced inside 44pt box (12 + 8 + 12 + 12)
  const rRow1Y = topY - 12;
  const rRow2Y = topY - 20;
  const rRow3Y = topY - 32;

  // Sub-lines inside right top box
  page.drawLine({
    start: { x: splitX, y: rRow1Y },
    end: { x: MARGIN_X + CONTENT_WIDTH, y: rRow1Y },
    thickness: 0.7,
    color: BLACK,
  });
  page.drawLine({
    start: { x: splitX, y: rRow2Y },
    end: { x: MARGIN_X + CONTENT_WIDTH, y: rRow2Y },
    thickness: 0.7,
    color: BLACK,
  });
  page.drawLine({
    start: { x: splitX, y: rRow3Y },
    end: { x: MARGIN_X + CONTENT_WIDTH, y: rRow3Y },
    thickness: 0.7,
    color: BLACK,
  });

  const labelX = splitX + 5;
  const colonX = splitX + 60;
  const valueX = splitX + 68;
  const metaSize = 8.1;

  // Doc No.
  page.drawText('Doc. No.', { x: labelX, y: rRow1Y + 3.2, font: fonts.bold, size: metaSize, color: BLACK });
  page.drawText(':', { x: colonX, y: rRow1Y + 3.2, font: fonts.bold, size: metaSize, color: BLACK });
  page.drawText(safeWinAnsi(session.docNo || STOCK_COUNT_FORM_META.docNo), {
    x: valueX,
    y: rRow1Y + 3.2,
    font: fonts.bold,
    size: metaSize,
    color: BLACK,
  });

  // Revision
  page.drawText('Revision', { x: labelX, y: rRow3Y + 3.2, font: fonts.regular, size: metaSize, color: BLACK });
  page.drawText(':', { x: colonX, y: rRow3Y + 3.2, font: fonts.regular, size: metaSize, color: BLACK });
  page.drawText(safeWinAnsi(session.revision || STOCK_COUNT_FORM_META.revision), {
    x: valueX,
    y: rRow3Y + 3.2,
    font: fonts.regular,
    size: metaSize,
    color: BLACK,
  });

  // Page No. (always accurate X of Y!)
  page.drawText('Page No.', { x: labelX, y: midY + 3.4, font: fonts.regular, size: metaSize, color: BLACK });
  page.drawText(':', { x: colonX, y: midY + 3.4, font: fonts.regular, size: metaSize, color: BLACK });
  page.drawText(`${pageNumber} of ${totalPages}`, {
    x: valueX,
    y: midY + 3.4,
    font: fonts.regular,
    size: metaSize,
    color: BLACK,
  });

  // Right bottom rows (Origin Date, Effective Date, Copy No.)
  const bH = midY - bottomY; // 36
  const bStep = bH / 3; // 12
  const bLine1Y = midY - bStep;
  const bLine2Y = midY - bStep * 2;

  page.drawLine({
    start: { x: splitX, y: bLine1Y },
    end: { x: MARGIN_X + CONTENT_WIDTH, y: bLine1Y },
    thickness: 0.7,
    color: BLACK,
  });
  page.drawLine({
    start: { x: splitX, y: bLine2Y },
    end: { x: MARGIN_X + CONTENT_WIDTH, y: bLine2Y },
    thickness: 0.7,
    color: BLACK,
  });

  page.drawText('Origin Date', { x: labelX, y: bLine1Y + 3.2, font: fonts.regular, size: metaSize, color: BLACK });
  page.drawText(':', { x: colonX, y: bLine1Y + 3.2, font: fonts.regular, size: metaSize, color: BLACK });
  page.drawText(safeWinAnsi(session.originDate || STOCK_COUNT_FORM_META.originDate), {
    x: valueX,
    y: bLine1Y + 3.2,
    font: fonts.regular,
    size: metaSize,
    color: BLACK,
  });

  page.drawText('Effective Date', { x: labelX, y: bLine2Y + 3.2, font: fonts.regular, size: metaSize, color: BLACK });
  page.drawText(':', { x: colonX, y: bLine2Y + 3.2, font: fonts.regular, size: metaSize, color: BLACK });
  page.drawText(safeWinAnsi(session.effectiveDate || STOCK_COUNT_FORM_META.effectiveDate), {
    x: valueX,
    y: bLine2Y + 3.2,
    font: fonts.regular,
    size: metaSize,
    color: BLACK,
  });

  page.drawText('Copy No.', { x: labelX, y: bottomY + 3.4, font: fonts.regular, size: metaSize, color: BLACK });
  page.drawText(':', { x: colonX, y: bottomY + 3.4, font: fonts.regular, size: metaSize, color: BLACK });
  if (session.copyNo) {
    page.drawText(safeWinAnsi(session.copyNo), {
      x: valueX,
      y: bottomY + 3.4,
      font: fonts.regular,
      size: metaSize,
      color: BLACK,
    });
  }

  return bottomY;
}

function drawMetadataBox(
  page: PDFPage,
  fonts: { regular: PDFFont; bold: PDFFont },
  session: StockCountSession,
  startY: number
): number {
  const height = 38;
  const bottomY = startY - height;
  const midY = startY - 19;
  const splitX = MARGIN_X + CONTENT_WIDTH * 0.59;

  page.drawRectangle({
    x: MARGIN_X,
    y: bottomY,
    width: CONTENT_WIDTH,
    height,
    borderColor: BLACK,
    borderWidth: 1,
  });
  page.drawLine({
    start: { x: MARGIN_X, y: midY },
    end: { x: MARGIN_X + CONTENT_WIDTH, y: midY },
    thickness: 0.9,
    color: BLACK,
  });
  page.drawLine({
    start: { x: splitX, y: startY },
    end: { x: splitX, y: bottomY },
    thickness: 0.9,
    color: BLACK,
  });

  const size = 9.8;
  page.drawText('Auditor Name', { x: MARGIN_X + 5, y: midY + 5.5, font: fonts.regular, size, color: BLACK });
  page.drawText(':', { x: MARGIN_X + 94, y: midY + 5.5, font: fonts.regular, size, color: BLACK });
  if (session.auditorName) {
    const truncated = wrapText(session.auditorName, fonts.regular, size, splitX - (MARGIN_X + 105))[0] || '';
    page.drawText(truncated, { x: MARGIN_X + 103, y: midY + 5.5, font: fonts.regular, size, color: BLACK });
  }

  page.drawText('Location', { x: MARGIN_X + 5, y: bottomY + 5.5, font: fonts.regular, size, color: BLACK });
  page.drawText(':', { x: MARGIN_X + 94, y: bottomY + 5.5, font: fonts.regular, size, color: BLACK });
  if (session.location) {
    const truncated = wrapText(session.location, fonts.regular, size, splitX - (MARGIN_X + 105))[0] || '';
    page.drawText(truncated, { x: MARGIN_X + 103, y: bottomY + 5.5, font: fonts.regular, size, color: BLACK });
  }

  page.drawText('Audit Date:', { x: splitX + 5, y: midY + 5.5, font: fonts.regular, size, color: BLACK });
  const dateDisplay = formatAuditDateDisplay(session.auditDate);
  if (dateDisplay) {
    page.drawText(safeWinAnsi(dateDisplay), {
      x: splitX + 64,
      y: midY + 5.5,
      font: fonts.bold,
      size,
      color: BLACK,
    });
  }

  return bottomY;
}

function drawTableHeader(
  page: PDFPage,
  fonts: { regular: PDFFont; bold: PDFFont },
  startY: number
): number {
  const headerH = 34;
  const subH = 18;
  const topY = startY;
  const bottomY = topY - headerH;
  const subSplitY = bottomY + subH;

  const x0 = MARGIN_X;
  const x1 = x0 + COL_NO;
  const x2 = x1 + COL_ITEMS;
  const x3 = x2 + COL_SYS;
  const x4 = x3 + COL_MANUAL;
  const x5 = x4 + COL_DAMAGE;
  const x6 = x5 + COL_MISSING;
  const x7 = x0 + CONTENT_WIDTH;

  page.drawRectangle({
    x: x0,
    y: bottomY,
    width: CONTENT_WIDTH,
    height: headerH,
    borderColor: BLACK,
    borderWidth: 1,
  });

  // Full-height column dividers
  for (const x of [x1, x2, x3, x4]) {
    page.drawLine({
      start: { x, y: topY },
      end: { x, y: bottomY },
      thickness: 0.9,
      color: BLACK,
    });
  }

  // Horizontal divider inside Remarks
  page.drawLine({
    start: { x: x4, y: subSplitY },
    end: { x: x7, y: subSplitY },
    thickness: 0.9,
    color: BLACK,
  });

  // Sub-column dividers under Remarks
  for (const x of [x5, x6]) {
    page.drawLine({
      start: { x, y: subSplitY },
      end: { x, y: bottomY },
      thickness: 0.9,
      color: BLACK,
    });
  }

  const size = 9;
  drawCenteredText(page, 'No', x0, COL_NO, bottomY + 13, fonts.regular, size);
  drawCenteredText(page, 'Items', x1, COL_ITEMS, bottomY + 13, fonts.regular, size);

  drawCenteredText(page, 'System', x2, COL_SYS, bottomY + 19, fonts.regular, size);
  drawCenteredText(page, 'Quantity', x2, COL_SYS, bottomY + 8, fonts.regular, size);

  drawCenteredText(page, 'Manual Count', x3, COL_MANUAL, bottomY + 19, fonts.regular, size);
  drawCenteredText(page, 'Quantity', x3, COL_MANUAL, bottomY + 8, fonts.regular, size);

  drawCenteredText(page, 'Remarks', x4, COL_REMARKS, subSplitY + 4.5, fonts.regular, size);
  drawCenteredText(page, 'Damage', x4, COL_DAMAGE, bottomY + 5.5, fonts.regular, 8.6);
  drawCenteredText(page, 'Missing', x5, COL_MISSING, bottomY + 5.5, fonts.regular, 8.6);
  drawCenteredText(page, 'Recounted', x6, COL_RECOUNTED, bottomY + 5.5, fonts.regular, 8.6);

  return bottomY;
}

interface PreparedRow {
  rowNum: number | null; // null = blank trailing row
  labelLines: string[]; // skuName + [sku] inline
  noteLines: string[];
  systemQty: string;
  manualQty: string;
  manualSubLine: string; // e.g. "(119 strips)" when entered in strips mode
  damageLines: string[];
  missingLines: string[];
  recountedLines: string[];
  isMismatch: boolean;
  height: number;
}

function prepareRows(
  items: StockCountItem[],
  fonts: { regular: PDFFont; bold: PDFFont }
): PreparedRow[] {
  return items.map((item, idx) => {
    const isMismatch =
      item.manualQuantity !== null &&
      item.manualQuantity !== undefined &&
      item.manualQuantity !== item.systemQuantity;

    const fullLabel = `${safeWinAnsi(item.skuName)} [${safeWinAnsi(item.sku)}]`;
    const labelLines = wrapText(fullLabel, isMismatch ? fonts.bold : fonts.regular, 8.2, COL_ITEMS - 10);
    const noteLines = item.skuNote
      ? wrapText(item.skuNote, fonts.regular, 7.0, COL_ITEMS - 10)
      : [];

    const hasStripSub =
      item.manualQuantity !== null &&
      item.manualQuantity !== undefined &&
      item.manualInputUnit === 'strips' &&
      item.manualRawCount !== null &&
      item.manualRawCount !== undefined &&
      Boolean(getStripsPerSku(item.sku));
    const manualSubLine = hasStripSub ? `(${formatQty(item.manualRawCount)} strips)` : '';

    const damageLines = wrapText(item.remarkDamage || '', fonts.regular, 7.8, COL_DAMAGE - 6);
    const missingLines = wrapText(item.remarkMissing || '', fonts.regular, 7.8, COL_MISSING - 6);
    const recountedLines = wrapText(item.remarkRecounted || '', fonts.regular, 7.8, COL_RECOUNTED - 6);

    const itemContentH =
      labelLines.length * 9.5 + (noteLines.length > 0 ? noteLines.length * 8.2 + 1 : 0) + 6.5;
    const manualH = manualSubLine ? 22 : 16;
    const remarkLinesMax = Math.max(
      damageLines.length,
      missingLines.length,
      recountedLines.length,
      1
    );
    const remarkH = remarkLinesMax * 9.2 + 6;

    const height = Math.max(18.5, itemContentH, manualH, remarkH);

    return {
      rowNum: idx + 1,
      labelLines,
      noteLines,
      systemQty: formatQty(item.systemQuantity),
      manualQty:
        item.manualQuantity === null || item.manualQuantity === undefined
          ? ''
          : formatQty(item.manualQuantity),
      manualSubLine,
      damageLines,
      missingLines,
      recountedLines,
      isMismatch,
      height,
    };
  });
}

function drawTableRow(
  page: PDFPage,
  fonts: { regular: PDFFont; bold: PDFFont },
  row: PreparedRow,
  topY: number
): number {
  const bottomY = topY - row.height;
  const x0 = MARGIN_X;
  const x1 = x0 + COL_NO;
  const x2 = x1 + COL_ITEMS;
  const x3 = x2 + COL_SYS;
  const x4 = x3 + COL_MANUAL;
  const x5 = x4 + COL_DAMAGE;
  const x6 = x5 + COL_MISSING;
  const x7 = x0 + CONTENT_WIDTH;

  if (row.isMismatch) {
    page.drawRectangle({
      x: x0,
      y: bottomY,
      width: CONTENT_WIDTH,
      height: row.height,
      color: MISMATCH_BG,
    });
  }

  page.drawRectangle({
    x: x0,
    y: bottomY,
    width: CONTENT_WIDTH,
    height: row.height,
    borderColor: BLACK,
    borderWidth: 0.9,
  });

  for (const x of [x1, x2, x3, x4, x5, x6]) {
    page.drawLine({
      start: { x, y: topY },
      end: { x, y: bottomY },
      thickness: 0.85,
      color: BLACK,
    });
  }

  if (row.rowNum === null) {
    void x7;
    return bottomY;
  }

  const centerTextY = bottomY + row.height / 2 - 3;

  // Row number
  drawCenteredText(page, String(row.rowNum), x0, COL_NO, centerTextY, fonts.regular, 8.8);

  // Items cell (inline name + [sku] keeps all 21 SKUs cleanly on 1 A4 page!)
  const totalLinesH =
    row.labelLines.length * 9.5 + (row.noteLines.length > 0 ? row.noteLines.length * 8.2 + 1 : 0);
  let itemY = bottomY + (row.height + totalLinesH) / 2 - 7.3;
  for (const line of row.labelLines) {
    // Draw SKU bracket tag in muted gray when present on the line
    const bracketIdx = line.lastIndexOf(' [');
    if (bracketIdx !== -1 && line.endsWith(']')) {
      const namePart = line.slice(0, bracketIdx);
      const codePart = line.slice(bracketIdx);
      const activeFont = row.isMismatch ? fonts.bold : fonts.regular;
      page.drawText(namePart, {
        x: x1 + 5,
        y: itemY,
        font: activeFont,
        size: 8.2,
        color: BLACK,
      });
      const nw = activeFont.widthOfTextAtSize(namePart, 8.2);
      page.drawText(codePart, {
        x: x1 + 5 + nw,
        y: itemY,
        font: fonts.regular,
        size: 7.0,
        color: MUTED_TEXT,
      });
    } else {
      page.drawText(line, {
        x: x1 + 5,
        y: itemY,
        font: row.isMismatch ? fonts.bold : fonts.regular,
        size: 8.2,
        color: BLACK,
      });
    }
    itemY -= 9.5;
  }
  for (const nLine of row.noteLines) {
    page.drawText(nLine, {
      x: x1 + 5,
      y: itemY + 0.5,
      font: fonts.regular,
      size: 6.9,
      color: MUTED_TEXT,
    });
    itemY -= 8.2;
  }

  // System Quantity
  drawCenteredText(page, row.systemQty, x2, COL_SYS, centerTextY, fonts.regular, 9.2, BLACK);

  // Manual Count Quantity
  if (row.manualQty !== '') {
    if (row.manualSubLine) {
      drawCenteredText(
        page,
        row.manualQty,
        x3,
        COL_MANUAL,
        bottomY + row.height / 2 + 0.5,
        row.isMismatch ? fonts.bold : fonts.regular,
        9.0,
        row.isMismatch ? MISMATCH_TEXT : BLACK
      );
      drawCenteredText(
        page,
        row.manualSubLine,
        x3,
        COL_MANUAL,
        bottomY + row.height / 2 - 7.5,
        fonts.regular,
        6.5,
        MUTED_TEXT
      );
    } else {
      drawCenteredText(
        page,
        row.manualQty,
        x3,
        COL_MANUAL,
        centerTextY,
        row.isMismatch ? fonts.bold : fonts.regular,
        9.2,
        row.isMismatch ? MISMATCH_TEXT : BLACK
      );
    }
  }

  // Remarks sub-columns
  const drawRemarkLines = (lines: string[], colX: number, colW: number) => {
    if (lines.length === 0) return;
    const totalH = lines.length * 9.2;
    let ry = bottomY + (row.height + totalH) / 2 - 7.1;
    for (const line of lines) {
      drawCenteredText(page, line, colX, colW, ry, fonts.regular, 7.8, BLACK);
      ry -= 9.2;
    }
  };

  drawRemarkLines(row.damageLines, x4, COL_DAMAGE);
  drawRemarkLines(row.missingLines, x5, COL_MISSING);
  drawRemarkLines(row.recountedLines, x6, COL_RECOUNTED);

  void x7;
  return bottomY;
}

async function embedSignatureImage(
  pdfDoc: PDFDocument,
  dataUrl: string | null | undefined
): Promise<PDFImage | null> {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
  if (!match) return null;
  try {
    const [, type, b64] = match;
    // Decode base64 safely in both browser and Node.js
    let bytes: Uint8Array;
    if (typeof Buffer !== 'undefined') {
      bytes = Buffer.from(b64, 'base64');
    } else {
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    }
    if (type === 'png') return await pdfDoc.embedPng(bytes);
    return await pdfDoc.embedJpg(bytes);
  } catch (err) {
    console.warn('Could not embed signature image in PDF:', err);
    return null;
  }
}

const SIGNATURE_BOX_HEIGHT = 86;

function drawSignatureBox(
  page: PDFPage,
  fonts: { regular: PDFFont; bold: PDFFont },
  session: StockCountSession,
  checkedImg: PDFImage | null,
  verifiedImg: PDFImage | null,
  topY: number
) {
  const bottomY = topY - SIGNATURE_BOX_HEIGHT;
  const midX = MARGIN_X + CONTENT_WIDTH / 2;
  const halfW = CONTENT_WIDTH / 2;

  const headerLineY = topY - 16;
  const sigBottomY = bottomY + 31;
  const nameBottomY = bottomY + 15.5;

  page.drawRectangle({
    x: MARGIN_X,
    y: bottomY,
    width: CONTENT_WIDTH,
    height: SIGNATURE_BOX_HEIGHT,
    borderColor: BLACK,
    borderWidth: 1,
  });

  // Middle divider
  page.drawLine({
    start: { x: midX, y: topY },
    end: { x: midX, y: bottomY },
    thickness: 1,
    color: BLACK,
  });

  // Horizontal dividers
  for (const hy of [headerLineY, sigBottomY, nameBottomY]) {
    page.drawLine({
      start: { x: MARGIN_X, y: hy },
      end: { x: MARGIN_X + CONTENT_WIDTH, y: hy },
      thickness: 0.85,
      color: BLACK,
    });
  }

  // Labels
  page.drawText('Checked By:', {
    x: MARGIN_X + 6,
    y: headerLineY + 5.5,
    font: fonts.regular,
    size: 10.5,
    color: BLACK,
  });
  page.drawText('Verified & Approved By:', {
    x: midX + 6,
    y: headerLineY + 5.5,
    font: fonts.regular,
    size: 10.5,
    color: BLACK,
  });

  // Draw signature images fitted cleanly
  const drawSigInBox = (img: PDFImage | null, boxX: number) => {
    if (!img) return;
    const maxW = halfW - 18;
    const maxH = headerLineY - sigBottomY - 4; // ~47pt
    const scale = Math.min(maxW / img.width, maxH / img.height, 2.2);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const x = boxX + 9 + (maxW - drawW) / 2;
    const y = sigBottomY + 3 + (maxH - drawH) / 2;
    page.drawImage(img, { x, y, width: drawW, height: drawH });
  };

  drawSigInBox(checkedImg, MARGIN_X);
  drawSigInBox(verifiedImg, midX);

  // Names
  const checkedName = wrapText(session.checkedByName || '', fonts.regular, 9.5, halfW - 48)[0] || '';
  const verifiedName = wrapText(session.verifiedByName || '', fonts.regular, 9.5, halfW - 48)[0] || '';

  page.drawText(`Name: ${checkedName}`, {
    x: MARGIN_X + 6,
    y: nameBottomY + 5,
    font: fonts.regular,
    size: 9.5,
    color: BLACK,
  });
  page.drawText(`Name: ${verifiedName}`, {
    x: midX + 6,
    y: nameBottomY + 5,
    font: fonts.regular,
    size: 9.5,
    color: BLACK,
  });

  // Dates
  const checkedDateStr = formatAuditDateDisplay(session.checkedByDate);
  const verifiedDateStr = formatAuditDateDisplay(session.verifiedByDate);

  page.drawText(`Date: ${safeWinAnsi(checkedDateStr)}`, {
    x: MARGIN_X + 6,
    y: bottomY + 5,
    font: fonts.regular,
    size: 9.5,
    color: BLACK,
  });
  page.drawText(`Date: ${safeWinAnsi(verifiedDateStr)}`, {
    x: midX + 6,
    y: bottomY + 5,
    font: fonts.regular,
    size: 9.5,
    color: BLACK,
  });
}

function drawFooter(
  page: PDFPage,
  fonts: { regular: PDFFont; bold: PDFFont }
) {
  // Small crisp heart vector path matching HIM-FRM-OP-003 footer
  const heartX = MARGIN_X;
  const heartY = 50;
  page.drawSvgPath(
    'M 5 8.5 C 5 8.5 1 5.6 1 3 C 1 1.3 2.3 0.2 3.6 0.2 C 4.3 0.2 4.8 0.6 5 1.1 C 5.2 0.6 5.7 0.2 6.4 0.2 C 7.7 0.2 9 1.3 9 3 C 9 5.6 5 8.5 5 8.5 Z',
    {
      x: heartX,
      y: heartY + 1,
      color: BLACK,
      scale: 0.9,
    }
  );

  page.drawText(STOCK_COUNT_FORM_META.copyright, {
    x: MARGIN_X + 12,
    y: 44,
    font: fonts.bold,
    size: 10,
    color: BLACK,
  });

  const legalLines = wrapText(
    STOCK_COUNT_FORM_META.copyrightBody,
    fonts.regular,
    8.5,
    CONTENT_WIDTH
  );
  let ly = 32;
  for (const line of legalLines) {
    page.drawText(line, {
      x: MARGIN_X,
      y: ly,
      font: fonts.regular,
      size: 8.6,
      color: BLACK,
    });
    ly -= 10.5;
  }
}

/**
 * Generate an exact HIM-FRM-OP-003 PDF (A4 Portrait) from a StockCountSession + items.
 * Handles multi-page overflow cleanly with repeating header & accurate "Page No. : X of Y".
 */
export async function generateStockCountPdf(
  session: StockCountSession,
  items: StockCountItem[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`${STOCK_COUNT_FORM_META.docNo} - ${STOCK_COUNT_FORM_META.title}`);
  pdfDoc.setAuthor(STOCK_COUNT_FORM_META.company);
  pdfDoc.setSubject(`Stock Count Audit ${formatAuditDateDisplay(session.auditDate)}`);

  const regular = await pdfDoc.embedFont(StandardFonts.TimesRoman);
  const bold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const fonts = { regular, bold };

  const checkedImg = await embedSignatureImage(pdfDoc, session.checkedBySignature);
  const verifiedImg = await embedSignatureImage(pdfDoc, session.verifiedBySignature);

  const preparedRows = prepareRows(items, fonts);

  // Paginate rows accurately first so we know exact totalPages ("1 of N")!
  // Page 1 has top margin (34) + Header (80) + gap (12) + Metadata (38) + gap (12) + TableHeader (34)
  // Continuation pages have top margin (34) + Header (80) + gap (12) + TableHeader (34)
  const page1TableTop = PAGE_HEIGHT - 34 - 80 - 12 - 38 - 12 - 34; // ~631.89
  const contTableTop = PAGE_HEIGHT - 34 - 80 - 12 - 34; // ~681.89
  const sigNeeded = 12 + SIGNATURE_BOX_HEIGHT; // 98pt

  const pagesRows: PreparedRow[][] = [];
  let currentChunk: PreparedRow[] = [];
  let availableH = page1TableTop - FOOTER_RESERVE_Y;

  for (const row of preparedRows) {
    if (currentChunk.length > 0 && row.height > availableH) {
      pagesRows.push(currentChunk);
      currentChunk = [];
      availableH = contTableTop - FOOTER_RESERVE_Y;
    }
    currentChunk.push(row);
    availableH -= row.height;
  }
  if (currentChunk.length > 0 || pagesRows.length === 0) {
    pagesRows.push(currentChunk);
  }

  // Decide whether signature box fits on last page or needs one continuation page
  const lastIdx = pagesRows.length - 1;
  const lastPageTop = lastIdx === 0 ? page1TableTop : contTableTop;
  const lastRowsH = pagesRows[lastIdx].reduce((sum, r) => sum + r.height, 0);
  const sigRemainingOnLast = lastPageTop - lastRowsH - FOOTER_RESERVE_Y;

  const sigFitsOnLastPage = sigRemainingOnLast >= sigNeeded;
  const totalPages = sigFitsOnLastPage ? pagesRows.length : pagesRows.length + 1;

  // Optionally append up to 2 blank handwritten rows on last page if plenty of room remains
  if (sigFitsOnLastPage) {
    const spareForBlanks = sigRemainingOnLast - sigNeeded;
    const blankCount = Math.min(2, Math.floor(spareForBlanks / 22));
    for (let i = 0; i < blankCount; i++) {
      pagesRows[lastIdx].push({
        rowNum: null,
        labelLines: [],
        noteLines: [],
        systemQty: '',
        manualQty: '',
        manualSubLine: '',
        damageLines: [],
        missingLines: [],
        recountedLines: [],
        isMismatch: false,
        height: 19.5,
      });
    }
  }

  // Render pages
  for (let p = 0; p < pagesRows.length; p++) {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    const headerBottom = drawHeaderBox(page, fonts, session, p + 1, totalPages);

    let y = headerBottom;
    if (p === 0) {
      y = drawMetadataBox(page, fonts, session, y - 12);
      y -= 12;
    } else {
      y -= 12;
    }

    y = drawTableHeader(page, fonts, y);

    for (const row of pagesRows[p]) {
      y = drawTableRow(page, fonts, row, y);
    }

    if (p === pagesRows.length - 1 && sigFitsOnLastPage) {
      // Anchor signature box neatly above footer with comfortable spacing
      const sigTopY = Math.min(y - 12, FOOTER_RESERVE_Y + SIGNATURE_BOX_HEIGHT + 8);
      drawSignatureBox(page, fonts, session, checkedImg, verifiedImg, sigTopY);
    }

    drawFooter(page, fonts);
  }

  if (!sigFitsOnLastPage) {
    const sigPage = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    const headerBottom = drawHeaderBox(sigPage, fonts, session, totalPages, totalPages);
    drawSignatureBox(sigPage, fonts, session, checkedImg, verifiedImg, headerBottom - 26);
    drawFooter(sigPage, fonts);
  }

  return pdfDoc.save();
}
