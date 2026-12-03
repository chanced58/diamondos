/**
 * CSV + XML parsing for historical imports.
 *
 * Pure and dependency-light enough to run in the browser, in a Deno edge
 * function (import the same npm modules via esm.sh), and in Node tests. Keep
 * this free of Node-only APIs (Buffer, fs) so the Deno path stays valid.
 */
import Papa from 'papaparse';
import { XMLParser } from 'fast-xml-parser';

function toText(input: string | Uint8Array): string {
  if (typeof input === 'string') return input;
  return new TextDecoder('utf-8').decode(input);
}

/** Parse CSV bytes/string into objects keyed by header. Empty lines skipped. */
export function parseCSV(input: string | Uint8Array): Record<string, string>[] {
  const text = toText(input);
  const result = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
    transform: (v) => v.trim(),
  });
  return result.data.filter((row) => Object.keys(row).length > 0);
}

/**
 * Parse CSV into rows keyed by header, each with the spreadsheet line it
 * started on (the header is line 1), so a warning names the row the user sees
 * even when blank lines were skipped or a quoted value spans lines.
 */
export function parseCSVWithLines(
  input: string | Uint8Array,
): { rows: Record<string, string>[]; lines: number[] } {
  const text = toText(input);
  const rows: Record<string, string>[] = [];
  const lines: number[] = [];
  let rowStart = 0;
  let lineAtRowStart = 1;
  let isHeader = true;
  let headers: string[] = [];

  // Count the line breaks in [rowStart, offset): \n, \r\n (once) and a lone \r.
  const advanceTo = (offset: number) => {
    for (let i = rowStart; i < offset && i < text.length; i += 1) {
      if (text[i] === '\n' || (text[i] === '\r' && text[i + 1] !== '\n')) lineAtRowStart += 1;
    }
    rowStart = offset;
  };

  Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: false,
    step: (result) => {
      const cells = result.data;
      // Papa's cursor sits just past the record's own line break, and it
      // reports every blank line as a record of its own, so the line a record
      // starts on is the number of breaks before the previous cursor, plus one.
      const line = lineAtRowStart;
      advanceTo(result.meta.cursor);
      if (isHeader) {
        isHeader = false;
        headers = cells.map((h) => h.trim());
        return;
      }
      if (cells.every((cell) => cell.trim() === '')) return;
      const row: Record<string, string> = {};
      headers.forEach((header, index) => {
        if (header) row[header] = (cells[index] ?? '').trim();
      });
      rows.push(row);
      lines.push(line);
    },
  });
  return { rows, lines };
}

/** Header columns of a CSV, in order, without parsing every row. */
export function csvHeaders(input: string | Uint8Array): string[] {
  const text = toText(input);
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const parsed = Papa.parse<string[]>(firstLine, { header: false });
  return (parsed.data[0] ?? []).map((h) => h.trim());
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
});

/** Parse XML bytes/string into a plain object tree. */
export function parseXML(input: string | Uint8Array): unknown {
  return xmlParser.parse(toText(input));
}

/** Detect the file kind from its name (extension) with an XML content fallback. */
export function detectFileKind(name: string, input: string | Uint8Array): 'csv' | 'xml' {
  const lower = name.toLowerCase();
  if (lower.endsWith('.xml')) return 'xml';
  if (lower.endsWith('.csv')) return 'csv';
  return toText(input).trimStart().startsWith('<') ? 'xml' : 'csv';
}
