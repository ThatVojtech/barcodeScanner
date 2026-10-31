// Wipes all Pohoda-related data before connecting another Pohoda (e.g. test → production).
// Keeps: operators (PINs), devices, admin/operator sessions.
// Deletes: products, EANs, orders, POS sales, příjemky, partners, QR payments, activity log,
//          and the "which Pohoda" lock (the next Pohoda request sets it to the new one).
//
// 1. Stop the WMS server.
// 2. node scripts/wipe-data.mjs --ano
//    (makes a backup into BACKUP_DIR first)
// 3. Change POHODA_* in .env, start the server, then Synchronizace → stáhnout zásoby + objednávky.
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

if (!process.argv.includes('--ano')) {
	console.error('Smaže všechna data z Pohody (produkty, EANy, objednávky, fronty). Spusť s --ano.');
	process.exit(1);
}

// Refuse while the server runs (two processes on one database would corrupt it)
for (const port of [5173, 3000]) {
	try {
		await fetch(`http://localhost:${port}/admin/login`, { signal: AbortSignal.timeout(1500) });
		console.error(`Server běží na portu ${port} – nejdřív ho zastav.`);
		process.exit(1);
	} catch {}
}

const env = Object.fromEntries(
	(fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '')
		.split(/\r?\n/)
		.filter((l) => /^\s*[A-Z_]+\s*=/.test(l))
		.map((l) => {
			const i = l.indexOf('=');
			return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
		})
);
const dataDir = (env.DATABASE_URL || 'pglite://./pgdata').replace(/^pglite:\/\//, '') || './pgdata';
console.log('Otevírám databázi', dataDir);
const db = new PGlite(dataDir);
await db.waitReady;

// Backup first
const backupDir = env.BACKUP_DIR || './backups';
fs.mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const file = path.join(backupDir, `wms-pred-smazanim-${stamp}.tar.gz`);
fs.writeFileSync(file, Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer()));
console.log('Záloha:', file);

const before = (
	await db.query(
		`SELECT (SELECT count(*) FROM products) AS produkty, (SELECT count(*) FROM product_barcodes) AS eany,
		        (SELECT count(*) FROM orders) AS objednavky, (SELECT count(*) FROM pos_queue) AS pokladna,
		        (SELECT count(*) FROM receiving_queue) AS prijemky`
	)
).rows[0];
console.log('Před smazáním:', before);

await db.exec(`
	TRUNCATE order_items, orders, product_barcodes, products, pos_queue, receiving_queue,
	         partners, pos_payments, activity_log, app_meta RESTART IDENTITY CASCADE;
`);

const after = (
	await db.query(
		`SELECT (SELECT count(*) FROM products) AS produkty, (SELECT count(*) FROM orders) AS objednavky,
		        (SELECT count(*) FROM operators) AS operatori, (SELECT count(*) FROM devices) AS zarizeni`
	)
).rows[0];
console.log('Po smazání:', after);
await db.close();
