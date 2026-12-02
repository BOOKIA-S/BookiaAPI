// Fills `cover_url` for books that have none, looking each one up on Open Library.
// Run it from a computer with internet access (the API itself never calls Open Library):
//   npm run covers              -> only books without a cover
//   npm run covers -- --force   -> every book (replaces existing covers)
//   npm run covers -- --dry-run -> show what it would save, change nothing
// Requires MONGODB_URI. With Docker: `docker compose exec api npm run covers`.
const { connectDb, disconnectDb } = require('../config/db');
const { assertRequiredEnv } = require('../config/env');
const Book = require('../models/Book');
const { findCoverUrl } = require('../utils/coverLookup');

const PAUSE_MS = 400; // be gentle with Open Library

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const force = process.argv.includes('--force');
  const dryRun = process.argv.includes('--dry-run');
  assertRequiredEnv(['MONGODB_URI']);
  await connectDb();

  const filter = force ? {} : { $or: [{ cover_url: '' }, { cover_url: { $exists: false } }] };
  const books = await Book.find(filter, 'title author isbn cover_url').lean();
  console.log(`${books.length} books to look up${dryRun ? ' (dry run)' : ''}`);

  let found = 0;
  for (const book of books) {
    try {
      const url = await findCoverUrl(book);
      if (url) {
        found += 1;
        if (!dryRun) await Book.updateOne({ _id: book._id }, { cover_url: url });
      }
      console.log(`${url ? 'OK  ' : '--  '} ${book.title}${url ? ` -> ${url}` : ''}`);
    } catch (error) {
      console.log(`ERR  ${book.title}: ${error.message}`);
    }
    await sleep(PAUSE_MS);
  }
  console.log(`Covers found: ${found} of ${books.length}`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => disconnectDb());
