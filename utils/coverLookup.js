// Finds a real cover for a book on Open Library (no API key). Used by scripts/resolveCovers.js.
const SEARCH_URL = 'https://openlibrary.org/search.json';
const COVER_BASE = 'https://covers.openlibrary.org/b/id';
const FIELDS = 'title,cover_i,edition_count,language';

/** Lowercase, no accents or punctuation: "Pedro Páramo." -> "pedro paramo". */
function normalizeTitle(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Open Library cover URL for a cover id; size L (about 500 px tall) by default. */
function coverUrlFromId(id, size = 'L') {
  return `${COVER_BASE}/${id}-${size}.jpg`;
}

/**
 * Picks the best cover id from Open Library search docs: the title must start with the
 * book's title, Spanish editions first, then the most edited work. null when none fits.
 */
function pickCoverId(docs, title) {
  const wanted = normalizeTitle(title);
  const candidates = (docs ?? []).filter(
    (doc) => doc.cover_i > 0 && normalizeTitle(doc.title).startsWith(wanted)
  );
  candidates.sort((a, b) => {
    const spanish = (doc) => (doc.language ?? []).includes('spa');
    return spanish(b) - spanish(a) || (b.edition_count ?? 0) - (a.edition_count ?? 0);
  });
  return candidates[0]?.cover_i ?? null;
}

/** Search URL: by ISBN when the book has one, otherwise by title and author. */
function searchUrl(book) {
  const params = new URLSearchParams({ fields: FIELDS, limit: '15' });
  const isbn = String(book.isbn ?? '').replace(/[^0-9Xx]/g, '');
  if (isbn) params.set('isbn', isbn);
  else {
    params.set('title', book.title);
    if (book.author) params.set('author', book.author);
  }
  return `${SEARCH_URL}?${params}`;
}

/** @returns {Promise<string|null>} the cover URL for `book`, or null when none was found. */
async function findCoverUrl(book, fetchImpl = fetch) {
  const response = await fetchImpl(searchUrl(book), {
    headers: { 'User-Agent': 'BOOKIA cover resolver' },
  });
  if (!response.ok) throw new Error(`Open Library answered ${response.status}`);
  const data = await response.json();
  const id = book.isbn
    ? (data.docs ?? []).find((doc) => doc.cover_i > 0)?.cover_i
    : pickCoverId(data.docs, book.title);
  return id ? coverUrlFromId(id) : null;
}

module.exports = { normalizeTitle, coverUrlFromId, pickCoverId, searchUrl, findCoverUrl };
