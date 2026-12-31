import * as zlib from 'zlib';

export interface ExtractedDocument {
  text: string;
  fileType: 'txt' | 'docx' | 'pdf';
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

/**
 * Extracts word/document.xml from a .docx ZIP buffer using Node's built-in zlib.
 */
export function extractDocxText(buffer: Buffer): string {
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw Object.assign(new Error('Invalid DOCX file: not a valid ZIP archive.'), { statusCode: 400 });
  }

  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  let xmlContent: string | null = null;

  while (pos + 46 <= cdEnd && pos + 46 <= buffer.length) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) break;

    const compressionMethod = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const fileNameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);

    const fileName = buffer.toString('utf8', pos + 46, pos + 46 + fileNameLen);

    if (fileName === 'word/document.xml') {
      if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        throw Object.assign(new Error('Corrupted DOCX archive header.'), { statusCode: 400 });
      }
      const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressedData = buffer.subarray(dataStart, dataStart + compressedSize);

      if (compressionMethod === 0) {
        xmlContent = compressedData.toString('utf8');
      } else if (compressionMethod === 8) {
        xmlContent = zlib.inflateRawSync(compressedData).toString('utf8');
      } else {
        throw Object.assign(
          new Error(`Unsupported DOCX compression method (${compressionMethod}).`),
          { statusCode: 422 }
        );
      }
      break;
    }

    pos += 46 + fileNameLen + extraLen + commentLen;
  }

  if (!xmlContent) {
    throw Object.assign(new Error('Invalid DOCX file: missing word/document.xml.'), { statusCode: 400 });
  }

  const text = decodeXmlEntities(
    xmlContent
      .replace(/<w:tab\b[^>]*\/>/g, '\t')
      .replace(/<w:br\b[^>]*\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<\/w:tr>/g, '\n')
      .replace(/<\/w:tc>/g, ' ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (text.length < 10) {
    throw Object.assign(
      new Error('Could not extract sufficient text from this DOCX file. Please verify the file contains readable LC text.'),
      { statusCode: 422 }
    );
  }

  return text;
}

function unescapePdfLiteral(str: string): string {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function extractTextFromPdfContentStream(content: string): string[] {
  const parts: string[] = [];
  // Match BT ... ET text blocks
  const btRegex = /BT\b([\s\S]*?)\bET\b/g;
  let btMatch: RegExpExecArray | null;

  while ((btMatch = btRegex.exec(content)) !== null) {
    const block = btMatch[1];
    const lineTokens: string[] = [];

    // Match (...) Tj or [(...) -10 (...)] TJ
    const tokenRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj|\[([\s\S]*?)\]\s*TJ/g;
    let tok: RegExpExecArray | null;
    while ((tok = tokenRegex.exec(block)) !== null) {
      if (tok[1] !== undefined) {
        lineTokens.push(unescapePdfLiteral(tok[1]));
      } else if (tok[2] !== undefined) {
        const innerRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
        let inner: RegExpExecArray | null;
        let joined = '';
        while ((inner = innerRegex.exec(tok[2])) !== null) {
          joined += unescapePdfLiteral(inner[1]);
        }
        if (joined) lineTokens.push(joined);
      }
    }

    const line = lineTokens.join(' ').replace(/\s+/g, ' ').trim();
    if (line) parts.push(line);
  }

  return parts;
}

/**
 * Extracts readable text from standard (non-scanned, unencrypted) PDF files.
 */
export function extractPdfText(buffer: Buffer): string {
  const header = buffer.subarray(0, 8).toString('latin1');
  if (!header.startsWith('%PDF-')) {
    throw Object.assign(new Error('Invalid PDF file header.'), { statusCode: 400 });
  }

  const raw = buffer.toString('latin1');
  const extractedLines: string[] = [];

  // Iterate over PDF streams and attempt inflate + text extraction
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;

  while ((match = streamRegex.exec(raw)) !== null) {
    const streamStr = match[1];
    const streamBuf = Buffer.from(streamStr, 'latin1');
    let decoded = streamStr;

    try {
      decoded = zlib.inflateSync(streamBuf).toString('latin1');
    } catch {
      try {
        decoded = zlib.inflateRawSync(streamBuf).toString('latin1');
      } catch {
        // Plain uncompressed stream
      }
    }

    const lines = extractTextFromPdfContentStream(decoded);
    if (lines.length > 0) {
      extractedLines.push(...lines);
    }
  }

  const text = extractedLines
    .join('\n')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u024F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (text.length < 10) {
    throw Object.assign(
      new Error(
        'Could not extract readable text from this PDF (it may be scanned or encrypted). Please paste the LC text or upload a text-based PDF, DOCX, or TXT file.'
      ),
      { statusCode: 422 }
    );
  }

  return text;
}

export function extractDocumentText(buffer: Buffer, originalName: string, mimeType?: string): ExtractedDocument {
  const lower = originalName.toLowerCase();

  if (lower.endsWith('.txt') || lower.endsWith('.mt700') || mimeType === 'text/plain') {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '').trim();
    if (text.length < 10) {
      throw Object.assign(new Error('Uploaded text file must contain at least 10 characters.'), { statusCode: 400 });
    }
    return { text, fileType: 'txt' };
  }

  if (
    lower.endsWith('.docx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return { text: extractDocxText(buffer), fileType: 'docx' };
  }

  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
    return { text: extractPdfText(buffer), fileType: 'pdf' };
  }

  throw Object.assign(
    new Error('Unsupported file format. Please upload a .txt, .docx, or .pdf file.'),
    { statusCode: 400 }
  );
}
