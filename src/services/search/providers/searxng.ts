import type {
  PageContent,
  SearchHit,
  SearchOptions,
  SearchProvider,
} from '../types';
import {fetchJson, fetchText} from './http';

export interface SearxngConfig {
  baseUrl: string;
  readerUrl: string;
}

export const EMPTY_SEARXNG_CONFIG: SearxngConfig = {
  baseUrl: '',
  readerUrl: '',
};

/** Only user-entered HTTP(S) endpoints; no implicit public instance. */
export function normalizeSearxngUrl(raw: string): string {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw.trim())) {
    throw new Error('Enter an http:// or https:// server address');
  }
  const url = new URL(raw.trim());
  if (!url.hostname || url.username || url.password || url.search || url.hash) {
    throw new Error(
      'Server address must not contain credentials, query or fragment',
    );
  }
  return url.toString().replace(/\/+$/, '');
}

export function normalizeSearxngConfig(config: SearxngConfig): SearxngConfig {
  return {
    baseUrl: normalizeSearxngUrl(config.baseUrl),
    readerUrl: config.readerUrl.trim()
      ? normalizeSearxngUrl(config.readerUrl)
      : '',
  };
}

/** Bind the Keychain-stored Authorization header to its configured server. */
export function encodeSearxngAuth(baseUrl: string, header: string): string {
  const value = header.trim();
  if (!/^(Basic|Bearer) [^\r\n]+$/i.test(value)) {
    throw new Error(
      'Authorization must be Basic or Bearer followed by credentials',
    );
  }
  return JSON.stringify({baseUrl: normalizeSearxngUrl(baseUrl), header: value});
}

export function searxngAuthFor(baseUrl: string, stored: string): string {
  if (!stored) {
    return '';
  }
  try {
    const data = JSON.parse(stored);
    return data.baseUrl === normalizeSearxngUrl(baseUrl) &&
      typeof data.header === 'string' &&
      /^(Basic|Bearer) [^\r\n]+$/i.test(data.header)
      ? data.header
      : '';
  } catch {
    return '';
  }
}

function isWebUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') {
    return false;
  }
  try {
    const url = new URL(raw);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !!url.hostname &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

/** Lightweight HTML extraction, without executing scripts or loading subresources. */
export function readableText(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<(script|style|noscript|svg|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      ' ',
    )
    .replace(/<[^>]+>/g, ' ')
    .replace(
      /&(amp|lt|gt|quot|apos|nbsp|#39);/g,
      (_, name: string) =>
        (
          ({
            amp: '&',
            lt: '<',
            gt: '>',
            quot: '"',
            apos: "'",
            nbsp: ' ',
            '#39': "'",
          }) as Record<string, string>
        )[name],
    )
    .replace(/\s+/g, ' ')
    .trim();
}

interface SearxngResponse {
  results?: unknown[];
}

export class SearxngProvider implements SearchProvider {
  readonly id = 'searxng' as const;

  constructor(
    private getConfig: () => SearxngConfig,
    private getStoredAuth: () => string = () => '',
  ) {}

  async search(
    query: string,
    opts: SearchOptions,
    signal?: AbortSignal,
  ): Promise<SearchHit[]> {
    const {baseUrl} = normalizeSearxngConfig(this.getConfig());
    const stored = this.getStoredAuth();
    const authorization = searxngAuthFor(baseUrl, stored);
    if (stored && !authorization) {
      throw new Error(
        'SearXNG authentication does not match the configured server; save settings again',
      );
    }
    const headers: Record<string, string> = {Accept: 'application/json'};
    if (authorization) {
      headers.Authorization = authorization;
    }
    // Use a canonical instance root; a reverse-proxy prefix must survive.
    const data = await fetchJson<SearxngResponse | null>(
      baseUrl + '/search?q=' + encodeURIComponent(query) + '&format=json',
      {method: 'GET', headers, signal, redirect: 'error'},
      {retryOn429: true},
    );
    if (!Array.isArray(data?.results)) {
      throw new Error(
        'Invalid SearXNG JSON response; enable json in search.formats',
      );
    }
    const hits: SearchHit[] = [];
    for (const item of data.results) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const r = item as Record<string, unknown>;
      if (!isWebUrl(r.url)) {
        continue;
      }
      hits.push({
        url: r.url,
        title: typeof r.title === 'string' ? readableText(r.title) : '',
        snippet: typeof r.content === 'string' ? readableText(r.content) : '',
        ...(typeof r.publishedDate === 'string'
          ? {publishedAt: r.publishedDate}
          : {}),
      });
    }
    return hits.slice(0, Math.max(0, opts.maxResults));
  }

  /** An empty result array is a valid successful connection. */
  async testConnection(signal?: AbortSignal): Promise<void> {
    await this.search('SearXNG', {maxResults: 1}, signal);
  }

  /** Never delegate to the hosted default reader, even on error. */
  async read(url: string, signal?: AbortSignal): Promise<PageContent> {
    if (!isWebUrl(url)) {
      throw new Error('Only HTTP(S) page URLs without credentials are allowed');
    }
    const {readerUrl} = normalizeSearxngConfig(this.getConfig());
    // Reader contract: GET <endpoint>?url=<encoded URL>, plain text or HTML.
    // Search credentials must never accompany a page or reader request.
    const target = readerUrl
      ? readerUrl + '?url=' + encodeURIComponent(url)
      : url;
    const raw = await fetchText(target, {
      method: 'GET',
      headers: {Accept: 'text/plain, text/html, text/markdown'},
      signal,
      ...(readerUrl ? {redirect: 'error' as const} : {}),
    });
    const text = readableText(raw);
    if (!text) {
      throw new Error('No readable page content');
    }
    return {url, text};
  }
}
