import { renderWidgetFrame } from '@/server/widget-frame';

export const dynamic = 'force-dynamic';

/** The chat window shown inside the frame on a customer's website. See src/server/widget-frame.ts. */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const frame = await renderWidgetFrame(key, new URL(request.url).searchParams.get('c'));
  return new Response(frame.body, { status: frame.status, headers: frame.headers });
}
