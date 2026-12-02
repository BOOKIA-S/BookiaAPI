const {
  normalizeTitle,
  coverUrlFromId,
  pickCoverId,
  searchUrl,
  findCoverUrl,
} = require('../../utils/coverLookup');
const { BOOKS } = require('../../scripts/seedData');
const Book = require('../../models/Book');

describe('coverLookup', () => {
  it('normalizes titles', () => {
    expect(normalizeTitle('  Pedro Páramo. ')).toBe('pedro paramo');
  });

  it('builds Open Library cover URLs', () => {
    expect(coverUrlFromId(123)).toBe('https://covers.openlibrary.org/b/id/123-L.jpg');
    expect(coverUrlFromId(123, 'M')).toBe('https://covers.openlibrary.org/b/id/123-M.jpg');
  });

  it('prefers a matching Spanish edition, then the most edited one', () => {
    const docs = [
      { title: 'Hundert Jahre Einsamkeit', cover_i: 1, edition_count: 90, language: ['ger'] },
      { title: 'Cien años de soledad', cover_i: 2, edition_count: 80, language: ['eng'] },
      { title: 'Cien años de soledad', cover_i: 3, edition_count: 10, language: ['spa'] },
      { title: 'Cien años de soledad', cover_i: 4, edition_count: 40, language: ['spa'] },
      { title: 'Cien años de soledad', edition_count: 99, language: ['spa'] },
    ];
    expect(pickCoverId(docs, 'Cien años de soledad')).toBe(4);
    expect(pickCoverId(docs, 'Rayuela')).toBeNull();
    expect(pickCoverId(undefined, 'Aura')).toBeNull();
  });

  it('searches by ISBN when there is one, else by title and author', () => {
    expect(searchUrl({ title: 'Aura', isbn: '978-607-31' })).toContain('isbn=97860731');
    const url = new URL(searchUrl({ title: 'Aura', author: 'Carlos Fuentes', isbn: '' }));
    expect(url.searchParams.get('title')).toBe('Aura');
    expect(url.searchParams.get('author')).toBe('Carlos Fuentes');
  });

  it('returns the cover URL, null when nothing fits, and fails on HTTP errors', async () => {
    const answer = (docs, ok = true) =>
      jest.fn().mockResolvedValue({ ok, status: ok ? 200 : 503, json: async () => ({ docs }) });
    await expect(
      findCoverUrl({ title: 'Aura' }, answer([{ title: 'Aura', cover_i: 7 }]))
    ).resolves.toBe('https://covers.openlibrary.org/b/id/7-L.jpg');
    await expect(findCoverUrl({ title: 'Aura' }, answer([]))).resolves.toBeNull();
    await expect(findCoverUrl({ title: 'Aura' }, answer([], false))).rejects.toThrow('503');
  });
});

describe('Book.cover_url', () => {
  const build = (cover_url) => new Book({ title: 'Aura', author: 'Carlos Fuentes', cover_url });

  it('accepts empty and https URLs', () => {
    expect(build('').validateSync()).toBeUndefined();
    expect(build('https://covers.openlibrary.org/b/id/1-L.jpg').validateSync()).toBeUndefined();
  });

  it.each(['http://x.dev/a.jpg', 'javascript:alert(1)', 'https://x.dev/a b.jpg'])(
    'rejects %s',
    (url) => {
      expect(build(url).validateSync().errors.cover_url).toBeDefined();
    }
  );

  it('gives every seed book a real cover', () => {
    for (const book of BOOKS) {
      expect(book.cover_url).toMatch(/^https:\/\/covers\.openlibrary\.org\/b\/id\/\d+-L\.jpg$/);
    }
  });
});
