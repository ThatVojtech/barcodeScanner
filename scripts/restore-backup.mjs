// Restores a WMS backup into a NEW data folder (never overwrites the current one).
//
// 1. Stop the WMS server.
// 2. node scripts/restore-backup.mjs "C:\Users\admin\OneDrive\WMS-zalohy\wms-2026-10-30-18-00-00.tar.gz"
//    -> creates ./pgdata-restored
// 3. Rename ./pgdata to ./pgdata-old and ./pgdata-restored to ./pgdata, then start the server.
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const src = process.argv[2];
const target = process.argv[3] || './pgdata-restored';
if (!src || !fs.existsSync(src)) {
	console.error('Usage: node scripts/restore-backup.mjs <backup.tar.gz> [target-folder]');
	process.exit(1);
}
if (fs.existsSync(target)) {
	console.error(`Target ${target} already exists – pick another name or delete it first.`);
	process.exit(1);
}
const blob = new Blob([fs.readFileSync(src)]);
const db = new PGlite(target, { loadDataDir: blob });
const { rows } = await db.query('SELECT (SELECT count(*) FROM products) AS products, (SELECT count(*) FROM product_barcodes) AS barcodes');
console.log(`Restored into ${target}:`, rows[0]);
await db.close();
