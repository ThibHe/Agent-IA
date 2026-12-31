// ---------------------------------------------------------------------------
// Lecture de flux RSS / Atom
//
// Le navigateur tente d'abord un accès direct. Beaucoup de sites bloquent cet
// accès (CORS) : dans ce cas, l'utilisateur peut configurer un proxy RSS dans
// Paramètres. Aucun contenu n'est simulé.
// ---------------------------------------------------------------------------

import type { NewsItem, NewsSource } from '../types';

export const DEFAULT_NEWS_SOURCES: NewsSource[] = [
  { id: 'news_lemonde_eco', name: 'Le Monde — Économie', url: 'https://www.lemonde.fr/economie/rss_full.xml', category: 'Économie', enabled: true },
  { id: 'news_lesechos_finance', name: 'Les Echos — Finance', url: 'https://www.lesechos.fr/rss/rss_finance.xml', category: 'Finance', enabled: true },
  { id: 'news_boursorama', name: 'Boursorama — Bourse', url: 'https://www.boursorama.com/rss/news.rss', category: 'Marchés', enabled: true },
  { id: 'news_hn', name: 'Hacker News — Front page', url: 'https://hnrss.org/frontpage', category: 'Technologie', enabled: true },
];

function hashString(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33) ^ value.charCodeAt(index);
  }
  return (hash >>> 0).toString(36);
}

function stripHtml(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(value: string, max = 220): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

function parseDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function buildFeedUrl(feedUrl: string, proxyUrl: string): string {
  const proxy = proxyUrl.trim();
  if (!proxy) return feedUrl;
  if (proxy.includes('{url}')) return proxy.replace('{url}', encodeURIComponent(feedUrl));
  return `${proxy}${proxy.includes('?') ? '&' : '?'}url=${encodeURIComponent(feedUrl)}`;
}

export function parseFeed(xmlText: string, source: NewsSource): NewsItem[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Le flux reçu n’est pas un XML RSS ou Atom valide.');
  }

  const items: NewsItem[] = [];
  const pushItem = (title: string, link: string, published: string | null, summary: string) => {
    const cleanTitle = stripHtml(title);
    if (!cleanTitle || !link) return;
    items.push({
      id: `${source.id}_${hashString(link || cleanTitle)}`,
      title: cleanTitle,
      url: link,
      sourceId: source.id,
      sourceName: source.name,
      category: source.category,
      publishedAt: parseDate(published),
      summary: truncate(stripHtml(summary)),
    });
  };

  const rssItems = Array.from(doc.querySelectorAll('item'));
  for (const item of rssItems) {
    const title = item.querySelector('title')?.textContent ?? '';
    const link = item.querySelector('link')?.textContent?.trim() ?? '';
    const date = item.querySelector('pubDate')?.textContent ?? item.querySelector('dc\\:date')?.textContent ?? '';
    const description = item.querySelector('description')?.textContent ?? item.querySelector('content\\:encoded')?.textContent ?? '';
    pushItem(title, link, date || null, description);
  }

  const atomEntries = Array.from(doc.querySelectorAll('entry'));
  for (const entry of atomEntries) {
    const title = entry.querySelector('title')?.textContent ?? '';
    const linkElement = entry.querySelector('link[rel="alternate"]') ?? entry.querySelector('link[href]');
    const link = linkElement?.getAttribute('href')?.trim() ?? linkElement?.textContent?.trim() ?? '';
    const date = entry.querySelector('published')?.textContent ?? entry.querySelector('updated')?.textContent ?? '';
    const summary = entry.querySelector('summary')?.textContent ?? entry.querySelector('content')?.textContent ?? '';
    pushItem(title, link, date || null, summary);
  }

  // Certains flux renvoient du JSON Feed.
  if (items.length === 0) {
    try {
      const json = JSON.parse(xmlText) as { items?: { title?: string; url?: string; external_url?: string; date_published?: string; content_text?: string; summary?: string }[] };
      if (Array.isArray(json.items)) {
        for (const item of json.items) {
          pushItem(item.title ?? '', item.url ?? item.external_url ?? '', item.date_published ?? null, item.summary ?? item.content_text ?? '');
        }
      }
    } catch {
      // Pas un JSON Feed : on laisse la liste vide.
    }
  }

  return items
    .filter((item) => /^https?:\/\//i.test(item.url))
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
}

export async function fetchFeed(source: NewsSource, proxyUrl: string): Promise<NewsItem[]> {
  const url = buildFeedUrl(source.url, proxyUrl);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, { method: 'GET', headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' }, signal: controller.signal });
    if (!response.ok) throw new Error(`Le flux a répondu ${response.status}.`);
    return parseFeed(await response.text(), source);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Délai dépassé : le flux n’a pas répondu.');
    }
    if (error instanceof TypeError) {
      throw new Error('Accès direct impossible (réseau ou CORS). Configurez un proxy RSS dans Paramètres.');
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

export function isValidFeedUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}
