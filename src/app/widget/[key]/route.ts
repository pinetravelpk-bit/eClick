import { renderWidgetFrame, widgetLocale } from '@/server/widget-frame';

export const dynamic = 'force-dynamic';

/** The chat window shown inside the frame on a customer's website. See src/server/widget-frame.ts. */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const query = new URL(request.url).searchParams;
  // ?l=ur or ?l=en comes from the embed snippet (data-lang); without it the visitor's browser language decides.
  const frame = await renderWidgetFrame(key, query.get('c'), widgetLocale(query.get('l'), request.headers.get('accept-language')));
  return new Response(frame.body, { status: frame.status, headers: frame.headers });
}
