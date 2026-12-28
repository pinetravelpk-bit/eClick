import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { config } from '../config';
import { ApiError, badRequest } from '../errors';

/**
 * Fetches a public web page for knowledge import, without letting the server be used to reach
 * things only it can see (other machines on its network, cloud metadata, itself):
 *  - http and https only, standard ports, no user:password in the address;
 *  - the host name is resolved once, every address it resolves to must be public, and the
 *    connection is then made to exactly that address (so a second DNS answer cannot redirect it);
 *  - redirects are followed by hand, at most three, each checked the same way;
 *  - size, time and content type are limited.
 */
export const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 3;
const USER_AGENT = 'WorkforceAI-KnowledgeImporter/1.0 (imports a page its owner asked for)';

function ipv4ToNumber(address: string) {
  return address.split('.').reduce((total, part) => total * 256 + Number(part), 0);
}

const V4_BLOCKED: Array<[string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

/** True for any address that is not an ordinary public internet address. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const value = ipv4ToNumber(address);
    return V4_BLOCKED.some(([base, bits]) => Math.floor(value / 2 ** (32 - bits)) === Math.floor(ipv4ToNumber(base) / 2 ** (32 - bits)));
  }
  if (family === 6) {
    const lower = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower) ?? /^64:ff9b::(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPrivateAddress(mapped[1]);
    if (lower === '::' || lower === '::1') return true;
    // Anything that is not global unicast (2000::/3) is refused: link-local, unique-local, multicast, mapped forms.
    const first = parseInt(lower.split(':')[0] || '0', 16);
    if ((first & 0xe000) !== 0x2000) return true;
    // 2001:db8::/32 documentation, 2002::/16 6to4 (can wrap a private IPv4 address).
    return lower.startsWith('2001:db8:') || lower.startsWith('2002:');
  }
  return true;
}

export type SafeTarget = { url: URL; address: string; family: 4 | 6 };

export async function resolveSafeTarget(raw: string): Promise<SafeTarget> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest('Enter a full web address, for example https://example.com/about');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw badRequest('Only http:// and https:// addresses can be imported.');
  if (url.username || url.password) throw badRequest('Addresses with a user name or password in them cannot be imported.');
  const allowPrivate = config.allowPrivateFetch;
  if (url.port && !allowPrivate && !((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443'))) {
    throw badRequest('Only the standard web ports can be used.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: Array<{ address: string; family: number }>;
  if (isIP(host)) addresses = [{ address: host, family: isIP(host) }];
  else {
    try {
      addresses = await lookup(host, { all: true, verbatim: true });
    } catch {
      throw badRequest(`The address "${url.hostname}" could not be found. Check the spelling.`);
    }
  }
  if (!addresses.length) throw badRequest(`The address "${url.hostname}" could not be found.`);
  if (!allowPrivate && addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new ApiError(400, 'private_address', 'That address is on a private or local network. Only public websites can be imported.');
  }
  const chosen = addresses.find((entry) => entry.family === 4) ?? addresses[0];
  return { url, address: chosen.address, family: chosen.family as 4 | 6 };
}

type RawResponse = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };

function requestOnce(target: SafeTarget, maxBytes: number): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const client = target.url.protocol === 'https:' ? https : http;
    const request = client.request(
      target.url,
      {
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,text/plain,application/pdf;q=0.8', 'Accept-Encoding': 'identity' },
        // The connection goes to the address that was checked, whatever DNS says a moment later.
        lookup: (_host, _options, callback) => (callback as (error: Error | null, address: string, family: number) => void)(null, target.address, target.family),
        timeout: TIMEOUT_MS,
        agent: false,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            request.destroy();
            reject(badRequest(`That page is larger than ${Math.round(maxBytes / 1024 / 1024)} MB and was not imported.`));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }));
        response.on('error', () => reject(badRequest('The website closed the connection before the page arrived.')));
      },
    );
    const deadline = setTimeout(() => request.destroy(new Error('deadline')), TIMEOUT_MS);
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', (error) => {
      clearTimeout(deadline);
      reject(error instanceof ApiError ? error : badRequest('The website did not answer. Check the address, or try again later.'));
    });
    request.on('close', () => clearTimeout(deadline));
    request.end();
  });
}

export type FetchedPage = { finalUrl: string; contentType: string; body: Buffer };

export async function fetchPublicPage(raw: string, maxBytes = MAX_PAGE_BYTES): Promise<FetchedPage> {
  let next = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const target = await resolveSafeTarget(next);
    const response = await requestOnce(target, maxBytes);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.location;
      if (!location) throw badRequest('The website sent a redirect without an address.');
      next = new URL(location, target.url).toString();
      continue;
    }
    if (response.status === 401 || response.status === 403) throw badRequest('The website refused to show that page (it needs a sign-in or blocks automated visits).');
    if (response.status === 404 || response.status === 410) throw badRequest('That page does not exist on the website (not found).');
    if (response.status < 200 || response.status >= 300) throw badRequest(`The website answered with an error (${response.status}).`);
    const contentType = String(response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!['text/html', 'application/xhtml+xml', 'text/plain', 'application/pdf'].includes(contentType)) {
      throw badRequest(`That address is not a web page, text file or PDF (it is "${contentType || 'unknown'}").`);
    }
    return { finalUrl: target.url.toString(), contentType, body: response.body };
  }
  throw badRequest('The website redirected too many times.');
}

/**
 * Asks robots.txt whether automated visits to this path are welcome (the rules for "*" and for this
 * importer's name). If robots.txt cannot be read, the page is treated as allowed.
 */
export async function allowedByRobots(pageUrl: string): Promise<boolean> {
  const page = new URL(pageUrl);
  let text: string;
  try {
    const robots = await fetchPublicPage(new URL('/robots.txt', page).toString(), 200_000);
    if (robots.contentType !== 'text/plain') return true;
    text = robots.body.toString('utf8');
  } catch {
    return true;
  }
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, '').trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const field = match[1].toLowerCase();
    const value = match[2].trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((field === 'allow' || field === 'disallow') && current) {
      lastWasAgent = false;
      if (value) current.rules.push({ allow: field === 'allow', path: value });
    } else lastWasAgent = false;
  }
  const mine = groups.filter((group) => group.agents.some((agent) => agent !== '*' && 'workforceai-knowledgeimporter'.includes(agent)));
  const applicable = mine.length ? mine : groups.filter((group) => group.agents.includes('*'));
  const path = page.pathname + page.search;
  let best: { allow: boolean; length: number } | null = null;
  for (const rule of applicable.flatMap((group) => group.rules)) {
    const pattern = new RegExp(`^${rule.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')}`);
    if (pattern.test(path) && (!best || rule.path.length > best.length || (rule.path.length === best.length && rule.allow))) best = { allow: rule.allow, length: rule.path.length };
  }
  return best ? best.allow : true;
}

/** Links on a page that stay on the same site, without fragments, files or duplicates. */
export function sameSiteLinks(html: string, base: string, limit: number): string[] {
  const origin = new URL(base);
  const seen = new Set<string>([origin.toString().replace(/#.*$/, '')]);
  const links: string[] = [];
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const href = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!href || /^(#|mailto:|tel:|javascript:|data:)/i.test(href)) continue;
    let url: URL;
    try {
      url = new URL(href, origin);
    } catch {
      continue;
    }
    url.hash = '';
    if (url.host !== origin.host || !/^https?:$/.test(url.protocol)) continue;
    if (/\.(png|jpe?g|gif|webp|svg|ico|css|js|zip|mp4|mp3|docx?|xlsx?|pptx?)$/i.test(url.pathname)) continue;
    if (/\/(login|signin|sign-in|logout|cart|checkout|account|admin|wp-admin)\b/i.test(url.pathname)) continue;
    const key = url.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(key);
    if (links.length >= limit) break;
  }
  return links;
}
