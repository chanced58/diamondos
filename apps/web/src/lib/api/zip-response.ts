import { NextResponse } from 'next/server';

/** A built export as a ZIP download. */
export function zipResponse(file: { filename: string; content: ArrayBuffer }): NextResponse {
  return new NextResponse(file.content, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${file.filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
