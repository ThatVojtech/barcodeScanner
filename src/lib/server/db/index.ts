import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { drizzle as drizzlePg } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { env } from '$env/dynamic/private';
import * as schema from './schema';

const url = env.DATABASE_URL ?? 'pglite://./pgdata';
const isPgServer = url.startsWith('postgres://') || url.startsWith('postgresql://');

// One PGlite instance per process: the dev server re-imports this module on code changes and a second
// instance on the same pgdata folder could corrupt it, so the instance is kept on globalThis.
const g = globalThis as unknown as { __wmsPglite?: PGlite };
export const pglite = isPgServer ? null : (g.__wmsPglite ??= new PGlite(url.replace(/^pglite:\/\//, '') || './pgdata'));

export const db = isPgServer
	? drizzlePg(postgres(url, { max: 10 }), { schema })
	: (drizzlePglite(pglite!, { schema }) as unknown as ReturnType<typeof drizzlePg<typeof schema>>);

const initPromise = pglite
	? pglite.exec(`
		DO $$ BEGIN
			CREATE TYPE order_status AS ENUM ('PENDING', 'PICKING', 'PICKED', 'SYNCED_TO_POHODA');
		EXCEPTION WHEN duplicate_object THEN NULL; END $$;

		CREATE TABLE IF NOT EXISTS products (
			id serial PRIMARY KEY,
			pohoda_id integer NOT NULL UNIQUE,
			code varchar(64) NOT NULL,
			name text NOT NULL,
			pohoda_ean varchar(64),
			stock_quantity integer NOT NULL DEFAULT 0,
			reserved_quantity integer NOT NULL DEFAULT 0,
			updated_at timestamp NOT NULL DEFAULT now()
		);
		ALTER TABLE products ADD COLUMN IF NOT EXISTS pohoda_ean varchar(64);
		ALTER TABLE products ADD COLUMN IF NOT EXISTS ean_dirty boolean NOT NULL DEFAULT false;
		ALTER TABLE products ADD COLUMN IF NOT EXISTS purchasing_price real NOT NULL DEFAULT 0;
		ALTER TABLE products ADD COLUMN IF NOT EXISTS weighted_purchase_price real NOT NULL DEFAULT 0;
		ALTER TABLE products ADD COLUMN IF NOT EXISTS selling_price real NOT NULL DEFAULT 0;
		ALTER TABLE products ADD COLUMN IF NOT EXISTS vat_rate integer NOT NULL DEFAULT 12;
		CREATE INDEX IF NOT EXISTS products_code_idx ON products (code);

		CREATE TABLE IF NOT EXISTS product_barcodes (
			id serial PRIMARY KEY,
			barcode varchar(64) NOT NULL UNIQUE,
			product_id integer NOT NULL REFERENCES products(id) ON DELETE CASCADE,
			multiplier integer NOT NULL DEFAULT 1,
			label varchar(100),
			synced_to_pohoda boolean NOT NULL DEFAULT false,
			created_at timestamp NOT NULL DEFAULT now()
		);
		ALTER TABLE product_barcodes ADD COLUMN IF NOT EXISTS synced_to_pohoda boolean NOT NULL DEFAULT false;
		CREATE INDEX IF NOT EXISTS product_barcodes_product_idx ON product_barcodes (product_id);

		-- Backfill synced_to_pohoda for initial Pohoda EANs if not yet set
		UPDATE product_barcodes SET synced_to_pohoda = true WHERE label = 'Kus (Pohoda)' AND synced_to_pohoda = false;
		UPDATE products p
		SET pohoda_ean = b.barcode
		FROM product_barcodes b
		WHERE b.product_id = p.id AND b.label = 'Kus (Pohoda)' AND p.pohoda_ean IS NULL;

		CREATE TABLE IF NOT EXISTS orders (
			id serial PRIMARY KEY,
			pohoda_order_id integer NOT NULL UNIQUE,
			order_number varchar(64) NOT NULL,
			customer_name text NOT NULL DEFAULT '',
			customer_ico varchar(32),
			is_b2b boolean NOT NULL DEFAULT false,
			order_date varchar(16),
			int_note text,
			shoptet_status varchar(32),
			is_paid boolean,
			payment_type varchar(32),
			status order_status NOT NULL DEFAULT 'PENDING',
			pohoda_note text,
			created_at timestamp NOT NULL DEFAULT now()
		);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_ico varchar(32);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_b2b boolean NOT NULL DEFAULT false;
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_date varchar(16);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS int_note text;
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS shoptet_status varchar(32);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_paid boolean;
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_type varchar(32);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS extra_lines jsonb;

		CREATE TABLE IF NOT EXISTS card_payments (
			id serial PRIMARY KEY,
			sale_id integer,
			trans_id varchar(64) UNIQUE,
			ref_id varchar(64),
			price integer NOT NULL,
			status varchar(16) NOT NULL DEFAULT 'STARTING',
			reversed boolean NOT NULL DEFAULT false,
			card_number varchar(32),
			error text,
			operator_code varchar(16),
			created_at timestamp NOT NULL DEFAULT now(),
			updated_at timestamp NOT NULL DEFAULT now()
		);
		ALTER TABLE card_payments ADD COLUMN IF NOT EXISTS order_id integer;

		CREATE TABLE IF NOT EXISTS product_locations (
			id serial PRIMARY KEY,
			product_id integer NOT NULL REFERENCES products(id) ON DELETE CASCADE,
			location varchar(16) NOT NULL,
			unit varchar(8) NOT NULL DEFAULT 'kus',
			pack integer NOT NULL DEFAULT 1,
			operator_code varchar(16),
			created_at timestamp NOT NULL DEFAULT now()
		);
		CREATE UNIQUE INDEX IF NOT EXISTS product_locations_uq ON product_locations (product_id, location, unit);
		CREATE INDEX IF NOT EXISTS product_locations_loc_idx ON product_locations (location);
		CREATE TABLE IF NOT EXISTS gym_cards (
			card varchar(16) PRIMARY KEY,
			customer_id integer NOT NULL,
			updated_at timestamp NOT NULL DEFAULT now()
		);
		CREATE TABLE IF NOT EXISTS customer_contacts (
			phone varchar(32) PRIMARY KEY,
			company text,
			name text,
			email text,
			street text,
			city text,
			zip varchar(16),
			ico varchar(32),
			last_order varchar(64),
			last_order_date varchar(16),
			updated_at timestamp NOT NULL DEFAULT now()
		);
		CREATE TABLE IF NOT EXISTS shipments (
			id serial PRIMARY KEY,
			order_id integer NOT NULL,
			carrier varchar(16) NOT NULL,
			parcel_id varchar(32),
			parcel_number varchar(64),
			packages integer NOT NULL DEFAULT 1,
			cod real NOT NULL DEFAULT 0,
			status varchar(12) NOT NULL DEFAULT 'created',
			print_job_id integer,
			operator_code varchar(16),
			created_at timestamp NOT NULL DEFAULT now()
		);
		CREATE TABLE IF NOT EXISTS work_shifts (
			id serial PRIMARY KEY,
			operator_id integer NOT NULL,
			operator_code varchar(16) NOT NULL,
			start_at timestamp NOT NULL,
			end_at timestamp,
			end_kind varchar(8),
			edited boolean NOT NULL DEFAULT false,
			note text,
			created_at timestamp NOT NULL DEFAULT now()
		);
		ALTER TABLE work_shifts ADD COLUMN IF NOT EXISTS login_at timestamp;
		CREATE INDEX IF NOT EXISTS work_shifts_start_idx ON work_shifts (start_at);
		CREATE INDEX IF NOT EXISTS work_shifts_open_idx ON work_shifts (operator_id) WHERE end_at IS NULL;
		CREATE TABLE IF NOT EXISTS parcels (
			id serial PRIMARY KEY,
			carrier varchar(16) NOT NULL,
			number varchar(32) NOT NULL,
			order_number varchar(64),
			name text NOT NULL DEFAULT '',
			city text NOT NULL DEFAULT '',
			cod real NOT NULL DEFAULT 0,
			source varchar(12) NOT NULL,
			stage varchar(12) NOT NULL DEFAULT 'label',
			status_text text,
			status_at timestamp,
			stored_until varchar(16),
			history jsonb,
			error text,
			checked_at timestamp,
			created_at timestamp NOT NULL DEFAULT now()
		);
		CREATE UNIQUE INDEX IF NOT EXISTS parcels_number_idx ON parcels (carrier, number);
		CREATE INDEX IF NOT EXISTS parcels_order_idx ON parcels (order_number);
		CREATE TABLE IF NOT EXISTS labels (
			id serial PRIMARY KEY,
			source text NOT NULL UNIQUE,
			folder text NOT NULL DEFAULT '',
			lang varchar(4) NOT NULL DEFAULT 'cz',
			preferred boolean NOT NULL DEFAULT false,
			dup boolean NOT NULL DEFAULT false,
			hidden boolean NOT NULL DEFAULT false,
			edited boolean NOT NULL DEFAULT false,
			title text NOT NULL,
			paras jsonb NOT NULL,
			updated_at timestamp NOT NULL DEFAULT now()
		);
		CREATE TABLE IF NOT EXISTS label_links (
			product_id integer PRIMARY KEY,
			label_id integer NOT NULL,
			status varchar(12) NOT NULL DEFAULT 'suggested',
			score real NOT NULL DEFAULT 0,
			updated_at timestamp NOT NULL DEFAULT now()
		);
		CREATE INDEX IF NOT EXISTS label_links_label_idx ON label_links (label_id);
		CREATE TABLE IF NOT EXISTS label_links_sk (
			product_id integer PRIMARY KEY,
			label_id integer NOT NULL,
			status varchar(12) NOT NULL DEFAULT 'suggested',
			score real NOT NULL DEFAULT 0,
			updated_at timestamp NOT NULL DEFAULT now()
		);
		CREATE INDEX IF NOT EXISTS label_links_sk_label_idx ON label_links_sk (label_id);
		CREATE TABLE IF NOT EXISTS ui_usage (
			id serial PRIMARY KEY,
			operator_code varchar(16),
			path varchar(80) NOT NULL,
			from_path varchar(80),
			via varchar(8) NOT NULL DEFAULT 'tap',
			created_at timestamp NOT NULL DEFAULT now()
		);
		CREATE INDEX IF NOT EXISTS ui_usage_created_idx ON ui_usage (created_at);
		CREATE TABLE IF NOT EXISTS print_jobs (
			id serial PRIMARY KEY,
			title text NOT NULL,
			kind varchar(8) NOT NULL DEFAULT 'zpl',
			data text NOT NULL,
			status varchar(12) NOT NULL DEFAULT 'queued',
			error text,
			attempts integer NOT NULL DEFAULT 0,
			created_at timestamp NOT NULL DEFAULT now(),
			taken_at timestamp,
			done_at timestamp
		);
		ALTER TABLE print_jobs ADD COLUMN IF NOT EXISTS ref varchar(40);

		CREATE TABLE IF NOT EXISTS order_items (
			id serial PRIMARY KEY,
			order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
			product_id integer NOT NULL REFERENCES products(id),
			original_product_id integer REFERENCES products(id),
			requested_qty integer NOT NULL,
			picked_qty integer NOT NULL DEFAULT 0,
			removed boolean NOT NULL DEFAULT false
		);
		ALTER TABLE order_items ADD COLUMN IF NOT EXISTS original_product_id integer REFERENCES products(id);
		ALTER TABLE order_items ADD COLUMN IF NOT EXISTS removed boolean NOT NULL DEFAULT false;
		CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);

		CREATE TABLE IF NOT EXISTS pos_queue (
			id serial PRIMARY KEY,
			payment_method varchar(16) NOT NULL DEFAULT 'cash',
			tier varchar(16) NOT NULL DEFAULT 'moc',
			total_with_vat real NOT NULL DEFAULT 0,
			items_json text NOT NULL,
			synced_to_pohoda boolean NOT NULL DEFAULT false,
			pohoda_order_number varchar(64),
			created_at timestamp NOT NULL DEFAULT now()
		);

		CREATE TABLE IF NOT EXISTS partners (
			id serial PRIMARY KEY,
			name text NOT NULL UNIQUE,
			ico varchar(32),
			city text
		);

		CREATE TABLE IF NOT EXISTS receiving_queue (
			id serial PRIMARY KEY,
			partner_name text NOT NULL,
			note text,
			total_pcs integer NOT NULL DEFAULT 0,
			items_json text NOT NULL,
			synced_to_pohoda boolean NOT NULL DEFAULT false,
			pohoda_doc_number varchar(64),
			created_at timestamp NOT NULL DEFAULT now()
		);

		ALTER TABLE orders ADD COLUMN IF NOT EXISTS picked_by varchar(16);
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS operator_code varchar(16);
		ALTER TABLE receiving_queue ADD COLUMN IF NOT EXISTS operator_code varchar(16);
		CREATE TABLE IF NOT EXISTS app_meta (key varchar(64) PRIMARY KEY, value text NOT NULL);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS completed_at timestamp;
		ALTER TABLE order_items ADD COLUMN IF NOT EXISTS pohoda_item_id integer;
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS pohoda_order_id integer;
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS vydejka_number varchar(64);
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS variable_symbol varchar(10);
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS customer_name text;
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS last_error text;
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS paid boolean NOT NULL DEFAULT false;
		-- invoices from výdejky (manual button) + custom prices when an order becomes a výdejka
		ALTER TABLE order_items ADD COLUMN IF NOT EXISTS price_vat real;
		ALTER TABLE order_items ADD COLUMN IF NOT EXISTS pay_vat boolean;
		ALTER TABLE order_items ADD COLUMN IF NOT EXISTS price_override real;
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS vydejka_id integer;
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS vydejka_number varchar(64);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_id integer;
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_number varchar(64);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_note text;
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS synced_at timestamp;
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS currency varchar(3);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS country varchar(2);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS vydejka_currency varchar(3);
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS printed_at timestamp;
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS print_count integer NOT NULL DEFAULT 0;
		ALTER TABLE orders ADD COLUMN IF NOT EXISTS print_skip boolean NOT NULL DEFAULT false;
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS vydejka_id integer;
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS invoice_id integer;
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS invoice_number varchar(64);
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS invoice_note text;
		ALTER TABLE pos_queue ADD COLUMN IF NOT EXISTS partner_id integer;
		ALTER TABLE receiving_queue ADD COLUMN IF NOT EXISTS uncertain boolean NOT NULL DEFAULT false;
		ALTER TABLE receiving_queue ADD COLUMN IF NOT EXISTS last_error text;

		CREATE TABLE IF NOT EXISTS operators (
			id serial PRIMARY KEY,
			name text NOT NULL,
			code varchar(16) NOT NULL UNIQUE,
			pin_hash text NOT NULL,
			active boolean NOT NULL DEFAULT true,
			created_at timestamp NOT NULL DEFAULT now()
		);
		ALTER TABLE operators ADD COLUMN IF NOT EXISTS pin varchar(8);
		ALTER TABLE operators ALTER COLUMN pin_hash SET DEFAULT '';
		ALTER TABLE operators ADD COLUMN IF NOT EXISTS can_bank boolean NOT NULL DEFAULT false;
		CREATE TABLE IF NOT EXISTS pos_payments (
			id serial PRIMARY KEY,
			vs varchar(10) NOT NULL UNIQUE,
			amount double precision NOT NULL,
			status varchar(16) NOT NULL DEFAULT 'waiting',
			fio_tx_id varchar(32),
			created_at timestamp NOT NULL DEFAULT now(),
			paid_at timestamp,
			operator_code varchar(16)
		);
		CREATE TABLE IF NOT EXISTS devices (
			id serial PRIMARY KEY,
			name text NOT NULL,
			token varchar(64) UNIQUE,
			enroll_code varchar(8),
			enroll_expires timestamp,
			blocked boolean NOT NULL DEFAULT false,
			created_at timestamp NOT NULL DEFAULT now(),
			last_seen timestamp
		);
		ALTER TABLE devices ADD COLUMN IF NOT EXISTS call_mode varchar(8) NOT NULL DEFAULT 'qr';
		CREATE TABLE IF NOT EXISTS sessions (
			token varchar(64) PRIMARY KEY,
			operator_id integer REFERENCES operators(id) ON DELETE CASCADE,
			is_admin boolean NOT NULL DEFAULT false,
			created_at timestamp NOT NULL DEFAULT now(),
			last_seen timestamp NOT NULL DEFAULT now()
		);
		CREATE TABLE IF NOT EXISTS activity_log (
			id serial PRIMARY KEY,
			operator_id integer REFERENCES operators(id) ON DELETE SET NULL,
			operator_code varchar(16),
			action varchar(40) NOT NULL,
			ref text,
			details text,
			created_at timestamp NOT NULL DEFAULT now()
		);
		CREATE INDEX IF NOT EXISTS activity_log_created_idx ON activity_log (created_at);
		CREATE TABLE IF NOT EXISTS shop_items (
			code varchar(64) PRIMARY KEY,
			name text NOT NULL,
			price_vat real NOT NULL DEFAULT 0,
			action_price_vat real NOT NULL DEFAULT 0,
			vat_rate integer NOT NULL DEFAULT 0,
			ean varchar(64),
			image_url text,
			image_file varchar(160),
			visible boolean NOT NULL DEFAULT true,
			updated_at timestamp NOT NULL DEFAULT now()
		);
		CREATE TABLE IF NOT EXISTS b2b_prices (
			code varchar(64) PRIMARY KEY,
			tiers_json text NOT NULL,
			updated_at timestamp NOT NULL DEFAULT now()
		);

		ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS group_id varchar(32);
		ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS group_name text;
		ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS variant_label text;
		CREATE TABLE IF NOT EXISTS receiving_drafts (
			id serial PRIMARY KEY,
			partner_name text NOT NULL DEFAULT '',
			note text,
			status varchar(16) NOT NULL DEFAULT 'open',
			queue_id integer,
			created_by text,
			finished_by text,
			created_at timestamp NOT NULL DEFAULT now(),
			updated_at timestamp NOT NULL DEFAULT now(),
			finished_at timestamp
		);
		CREATE TABLE IF NOT EXISTS receiving_draft_items (
			id serial PRIMARY KEY,
			draft_id integer NOT NULL,
			product_id integer NOT NULL,
			code varchar(64) NOT NULL,
			name text NOT NULL,
			qty integer NOT NULL DEFAULT 0,
			last_multiplier integer NOT NULL DEFAULT 1,
			purchasing_price real NOT NULL DEFAULT 0,
			vat_rate integer NOT NULL DEFAULT 12,
			last_by text,
			created_at timestamp NOT NULL DEFAULT now(),
			updated_at timestamp NOT NULL DEFAULT now()
		);
		CREATE UNIQUE INDEX IF NOT EXISTS receiving_draft_items_line_idx ON receiving_draft_items (draft_id, code);
		ALTER TABLE receiving_draft_items ADD COLUMN IF NOT EXISTS position integer NOT NULL DEFAULT 0;
		ALTER TABLE receiving_draft_items ADD COLUMN IF NOT EXISTS expiry varchar(10);
		ALTER TABLE receiving_draft_items ADD COLUMN IF NOT EXISTS batch varchar(40);
		ALTER TABLE partners ADD COLUMN IF NOT EXISTS street text;
		ALTER TABLE partners ADD COLUMN IF NOT EXISTS zip varchar(16);
		ALTER TABLE partners ADD COLUMN IF NOT EXISTS dic varchar(32);
		ALTER TABLE partners ADD COLUMN IF NOT EXISTS pohoda_id integer;
		ALTER TABLE partners ADD COLUMN IF NOT EXISTS foreign_supplier boolean;
		ALTER TABLE partners ADD COLUMN IF NOT EXISTS last_currency varchar(3);
		ALTER TABLE receiving_queue ADD COLUMN IF NOT EXISTS foreign_supplier boolean NOT NULL DEFAULT false;
		ALTER TABLE receiving_queue ADD COLUMN IF NOT EXISTS currency varchar(3);
		ALTER TABLE receiving_queue ADD COLUMN IF NOT EXISTS rate double precision;
		ALTER TABLE receiving_queue ADD COLUMN IF NOT EXISTS rate_amount integer;
		ALTER TABLE receiving_queue ADD COLUMN IF NOT EXISTS no_vat boolean NOT NULL DEFAULT false;
		ALTER TABLE partners ADD COLUMN IF NOT EXISTS last_no_vat boolean;
		-- labels left over from a changed piece count ("Krabice 12ks" on 1 piece, "Kus" on a box)
		UPDATE product_barcodes SET label = 'Kus' WHERE multiplier = 1 AND label ~* '^krabice *[0-9]+ *ks$';
		UPDATE product_barcodes SET label = 'Krabice ' || multiplier || 'ks' WHERE multiplier > 1 AND label ~* '^kus';
		CREATE TABLE IF NOT EXISTS receiving_draft_ops (
			op_id varchar(64) PRIMARY KEY,
			draft_id integer NOT NULL,
			created_at timestamp NOT NULL DEFAULT now()
		);

		-- Seed initial partners from existing orders if partners table is empty
		INSERT INTO partners (name)
		SELECT DISTINCT customer_name FROM orders WHERE customer_name <> ''
		ON CONFLICT (name) DO NOTHING;
	`)
	: Promise.resolve();

export async function ensureDb() {
	await initPromise;
}
