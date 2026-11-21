import { pgTable, serial, integer, varchar, text, timestamp, pgEnum, index, uniqueIndex, boolean, real, doublePrecision, jsonb } from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

export const orderStatus = pgEnum('order_status', ['PENDING', 'PICKING', 'PICKED', 'SYNCED_TO_POHODA']);

/** Small key/value settings, e.g. which Pohoda the local data belongs to */
export const appMeta = pgTable('app_meta', {
	key: varchar('key', { length: 64 }).primaryKey(),
	value: text('value').notNull()
});

export const products = pgTable(
	'products',
	{
		id: serial('id').primaryKey(),
		pohodaId: integer('pohoda_id').notNull().unique(),
		code: varchar('code', { length: 64 }).notNull(),
		name: text('name').notNull(),
		pohodaEan: varchar('pohoda_ean', { length: 64 }),
		eanDirty: boolean('ean_dirty').notNull().default(false),
		purchasingPrice: real('purchasing_price').notNull().default(0),
		weightedPurchasePrice: real('weighted_purchase_price').notNull().default(0),
		sellingPrice: real('selling_price').notNull().default(0),
		vatRate: integer('vat_rate').notNull().default(12),
		stockQuantity: integer('stock_quantity').notNull().default(0),
		reservedQuantity: integer('reserved_quantity').notNull().default(0),
		updatedAt: timestamp('updated_at').notNull().defaultNow()
	},
	(t) => [index('products_code_idx').on(t.code)]
);

/** E-shop (Shoptet feed) data per product code: retail price, image, EAN. Refreshed nightly. */
export const shopItems = pgTable('shop_items', {
	code: varchar('code', { length: 64 }).primaryKey(),
	name: text('name').notNull(),
	priceVat: real('price_vat').notNull().default(0),
	actionPriceVat: real('action_price_vat').notNull().default(0),
	vatRate: integer('vat_rate').notNull().default(0),
	ean: varchar('ean', { length: 64 }),
	imageUrl: text('image_url'),
	// file name in IMAGE_DIR, set once the image is downloaded; reset when imageUrl changes
	imageFile: varchar('image_file', { length: 160 }),
	visible: boolean('visible').notNull().default(true),
	/** Shoptet product (SHOPITEM id) this variant belongs to, e.g. "Anabolic Mass - 3000 g" */
	groupId: varchar('group_id', { length: 32 }),
	groupName: text('group_name'),
	/** variant parameters only, e.g. "Čokoláda" (null for products without variants) */
	variantLabel: text('variant_label'),
	updatedAt: timestamp('updated_at').notNull().defaultNow()
});

/** B2B (b2b.fitprosport.cz) tier prices per product code, cached so lookups don't need the internet */
export const b2bPrices = pgTable('b2b_prices', {
	code: varchar('code', { length: 64 }).primaryKey(),
	// whole tiers object as the B2B API returns it: { moc, standard, silver, gold, plat } with with_vat / without_vat / label
	tiersJson: text('tiers_json').notNull(),
	updatedAt: timestamp('updated_at').notNull().defaultNow()
});

export const productBarcodes = pgTable(
	'product_barcodes',
	{
		id: serial('id').primaryKey(),
		barcode: varchar('barcode', { length: 64 }).notNull().unique(),
		productId: integer('product_id')
			.notNull()
			.references(() => products.id, { onDelete: 'cascade' }),
		multiplier: integer('multiplier').notNull().default(1),
		label: varchar('label', { length: 100 }),
		syncedToPohoda: boolean('synced_to_pohoda').notNull().default(false),
		createdAt: timestamp('created_at').notNull().defaultNow()
	},
	(t) => [index('product_barcodes_product_idx').on(t.productId)]
);

export const orders = pgTable('orders', {
	id: serial('id').primaryKey(),
	pohodaOrderId: integer('pohoda_order_id').notNull().unique(),
	orderNumber: varchar('order_number', { length: 64 }).notNull(),
	customerName: text('customer_name').notNull().default(''),
	customerIco: varchar('customer_ico', { length: 32 }),
	isB2b: boolean('is_b2b').notNull().default(false),
	orderDate: varchar('order_date', { length: 16 }),
	intNote: text('int_note'),
	shoptetStatus: varchar('shoptet_status', { length: 32 }),
	isPaid: boolean('is_paid'),
	paymentType: varchar('payment_type', { length: 32 }),
	/** order lines without a stock item (Doprava, payment, discount) – go into the výdejka as they are */
	extraLines: jsonb('extra_lines').$type<{ id: number; text: string; qty: number; price: number }[]>(),
	status: orderStatus('status').notNull().default('PENDING'),
	pohodaNote: text('pohoda_note'),
	pickedBy: varchar('picked_by', { length: 16 }),
	/** set when the picker taps "Dokončit" – only then the order enters the Pohoda queue */
	completedAt: timestamp('completed_at'),
	/** výdejka made from the order (needed for the invoice) */
	vydejkaId: integer('vydejka_id'),
	vydejkaNumber: varchar('vydejka_number', { length: 64 }),
	/** currency of the order in Pohoda (EUR for the Slovak e-shop; null = CZK) and the delivery country */
	currency: varchar('currency', { length: 3 }),
	country: varchar('country', { length: 2 }),
	/** currency chosen for the výdejka when finishing (null = the suggestion) */
	vydejkaCurrency: varchar('vydejka_currency', { length: 3 }),
	/** order sheet printed on the office printer (A4): last time, how many times; skip = "netisknout" */
	printedAt: timestamp('printed_at'),
	printCount: integer('print_count').notNull().default(0),
	printSkip: boolean('print_skip').notNull().default(false),
	/** when the výdejka was made (list of výdejky to invoice) */
	syncedAt: timestamp('synced_at'),
	invoiceId: integer('invoice_id'),
	invoiceNumber: varchar('invoice_number', { length: 64 }),
	/** last invoice attempt: error, warning or "uncertain" (no answer) */
	invoiceNote: text('invoice_note'),
	createdAt: timestamp('created_at').notNull().defaultNow()
});

export const orderItems = pgTable(
	'order_items',
	{
		id: serial('id').primaryKey(),
		orderId: integer('order_id')
			.notNull()
			.references(() => orders.id, { onDelete: 'cascade' }),
		productId: integer('product_id')
			.notNull()
			.references(() => products.id),
		originalProductId: integer('original_product_id').references(() => products.id),
		requestedQty: integer('requested_qty').notNull(),
		pickedQty: integer('picked_qty').notNull().default(0),
		removed: boolean('removed').notNull().default(false),
		/** id of the line in the Pohoda order (the výdejka links to it) */
		pohodaItemId: integer('pohoda_item_id'),
		/** price per piece with VAT in the Pohoda order (after the line discount); null = order synced by an older version */
		priceVat: real('price_vat'),
		/** the order line has prices without VAT (Pohoda "payVAT" false) */
		payVat: boolean('pay_vat'),
		/** custom price per piece with VAT for the výdejka (null = keep the order price) */
		priceOverride: real('price_override')
	},
	(t) => [index('order_items_order_idx').on(t.orderId)]
);

export const posQueue = pgTable('pos_queue', {
	id: serial('id').primaryKey(),
	paymentMethod: varchar('payment_method', { length: 16 }).notNull().default('cash'),
	tier: varchar('tier', { length: 16 }).notNull().default('moc'),
	totalWithVat: real('total_with_vat').notNull().default(0),
	itemsJson: text('items_json').notNull(),
	syncedToPohoda: boolean('synced_to_pohoda').notNull().default(false),
	pohodaOrderNumber: varchar('pohoda_order_number', { length: 64 }),
	operatorCode: varchar('operator_code', { length: 16 }),
	/** Pohoda order created for the sale (step 1); its výdejka is step 2 */
	pohodaOrderId: integer('pohoda_order_id'),
	vydejkaNumber: varchar('vydejka_number', { length: 64 }),
	variableSymbol: varchar('variable_symbol', { length: 10 }),
	customerName: text('customer_name'),
	/** set when the cashier confirms the payment (cash / card / QR) */
	paid: boolean('paid').notNull().default(false),
	lastError: text('last_error'),
	vydejkaId: integer('vydejka_id'),
	invoiceId: integer('invoice_id'),
	invoiceNumber: varchar('invoice_number', { length: 64 }),
	invoiceNote: text('invoice_note'),
	/** customer picked from the address book (partners.id); null = Koncový zákazník */
	partnerId: integer('partner_id'),
	createdAt: timestamp('created_at').notNull().defaultNow()
});

/** Card payments sent to the Comgate terminal (kept so a payment is never lost, even if the scanner reloads) */
export const cardPayments = pgTable('card_payments', {
	id: serial('id').primaryKey(),
	/** pokladna sale; null = test payment from the admin page */
	saleId: integer('sale_id'),
	/** picking order paid at the counter */
	orderId: integer('order_id'),
	transId: varchar('trans_id', { length: 64 }).unique(),
	refId: varchar('ref_id', { length: 64 }),
	/** amount in haléře */
	price: integer('price').notNull(),
	/** STARTING (before Comgate answered), PENDING, PAID, CANCELLED, AUTHORIZED, FAILED (Comgate refused to start it), UNKNOWN (no answer ever came) */
	status: varchar('status', { length: 16 }).notNull().default('STARTING'),
	reversed: boolean('reversed').notNull().default(false),
	cardNumber: varchar('card_number', { length: 32 }),
	error: text('error'),
	operatorCode: varchar('operator_code', { length: 16 }),
	createdAt: timestamp('created_at').notNull().defaultNow(),
	updatedAt: timestamp('updated_at').notNull().defaultNow()
});

/** Where a product is in the warehouse (position code from $lib/warehouse/layout). unit: kus = single packages, krabice = whole boxes */
export const productLocations = pgTable(
	'product_locations',
	{
		id: serial('id').primaryKey(),
		productId: integer('product_id')
			.notNull()
			.references(() => products.id, { onDelete: 'cascade' }),
		location: varchar('location', { length: 16 }).notNull(),
		unit: varchar('unit', { length: 8 }).notNull().default('kus'),
		/** pieces in the box that was scanned (1 for single packages) */
		pack: integer('pack').notNull().default(1),
		operatorCode: varchar('operator_code', { length: 16 }),
		createdAt: timestamp('created_at').notNull().defaultNow()
	},
	(t) => [uniqueIndex('product_locations_uq').on(t.productId, t.location, t.unit), index('product_locations_loc_idx').on(t.location)]
);

/** Gym card → member (the gym backend can't look up an inactive member by card), rebuilt every 6 h */
export const gymCards = pgTable('gym_cards', {
	card: varchar('card', { length: 16 }).primaryKey(),
	customerId: integer('customer_id').notNull(),
	updatedAt: timestamp('updated_at').notNull().defaultNow()
});

/** Customers' phone numbers from all orders – served to phones as a CardDAV address book */
export const customerContacts = pgTable('customer_contacts', {
	/** phone in +420… form, one contact per number */
	phone: varchar('phone', { length: 32 }).primaryKey(),
	company: text('company'),
	name: text('name'),
	email: text('email'),
	street: text('street'),
	city: text('city'),
	zip: varchar('zip', { length: 16 }),
	ico: varchar('ico', { length: 32 }),
	lastOrder: varchar('last_order', { length: 64 }),
	lastOrderDate: varchar('last_order_date', { length: 16 }),
	updatedAt: timestamp('updated_at').notNull().defaultNow()
});

/** Parcels created at a carrier for a picking order (GLS for now) */
export const shipments = pgTable('shipments', {
	id: serial('id').primaryKey(),
	orderId: integer('order_id').notNull(),
	carrier: varchar('carrier', { length: 16 }).notNull(),
	/** carrier's internal id (GLS ParcelId – needed to cancel) and the tracking number */
	parcelId: varchar('parcel_id', { length: 32 }),
	parcelNumber: varchar('parcel_number', { length: 64 }),
	packages: integer('packages').notNull().default(1),
	/** cash on delivery in Kč, 0 = none */
	cod: real('cod').notNull().default(0),
	/** created / cancelled */
	status: varchar('status', { length: 12 }).notNull().default('created'),
	printJobId: integer('print_job_id'),
	operatorCode: varchar('operator_code', { length: 16 }),
	createdAt: timestamp('created_at').notNull().defaultNow()
});

/** Parcels we follow for "kde je zásilka" – from WMS labels, the MyGLS list or typed in by hand; status cached */
export const parcels = pgTable(
	'parcels',
	{
		id: serial('id').primaryKey(),
		/** GLS / PACKETA */
		carrier: varchar('carrier', { length: 16 }).notNull(),
		/** the number on the label (GLS 5045115063, Zásilkovna Z1234567890) */
		number: varchar('number', { length: 32 }).notNull(),
		orderNumber: varchar('order_number', { length: 64 }),
		name: text('name').notNull().default(''),
		city: text('city').notNull().default(''),
		cod: real('cod').notNull().default(0),
		/** wms / gls-list / manual */
		source: varchar('source', { length: 12 }).notNull(),
		stage: varchar('stage', { length: 12 }).notNull().default('label'),
		statusText: text('status_text'),
		statusAt: timestamp('status_at'),
		storedUntil: varchar('stored_until', { length: 16 }),
		history: jsonb('history').$type<{ at: string; code: string; text: string; place: string }[]>(),
		error: text('error'),
		checkedAt: timestamp('checked_at'),
		createdAt: timestamp('created_at').notNull().defaultNow()
	},
	(t) => [uniqueIndex('parcels_number_idx').on(t.carrier, t.number), index('parcels_order_idx').on(t.orderNumber)]
);

/** Czech product labels (popisky) imported from the Word files – text only, drawn by the browser */
export const labels = pgTable('labels', {
	id: serial('id').primaryKey(),
	/** path inside LABELS_DIR, e.g. "BARCODE/FITBOOM/FitBoom Arginine - 100 tablet.docx" */
	source: text('source').notNull().unique(),
	folder: text('folder').notNull().default(''),
	/** cz / sk – only cz labels are paired */
	lang: varchar('lang', { length: 4 }).notNull().default('cz'),
	/** from the BARCODE folder (preferred version) */
	preferred: boolean('preferred').notNull().default(false),
	/** the same label exists in a preferred / newer file */
	dup: boolean('dup').notNull().default(false),
	hidden: boolean('hidden').notNull().default(false),
	/** text changed in the admin – a new import does not overwrite it */
	edited: boolean('edited').notNull().default(false),
	title: text('title').notNull(),
	/** paragraphs: [[{ t: 'Složení: ', b: true }, { t: '…', b: false }], …] */
	paras: jsonb('paras').$type<{ t: string; b: boolean }[][]>().notNull(),
	updatedAt: timestamp('updated_at').notNull().defaultNow()
});

/** Which label goes on which product (one per product); suggested by the pairing, confirmed in the admin */
export const labelLinks = pgTable('label_links', {
	productId: integer('product_id').primaryKey(),
	labelId: integer('label_id').notNull(),
	/** suggested / confirmed */
	status: varchar('status', { length: 12 }).notNull().default('suggested'),
	score: real('score').notNull().default(0),
	updatedAt: timestamp('updated_at').notNull().defaultNow()
});
/** The same for the Slovak labels (lang 'sk') – a product can have a Czech and a Slovak label */
export const labelLinksSk = pgTable('label_links_sk', {
	productId: integer('product_id').primaryKey(),
	labelId: integer('label_id').notNull(),
	status: varchar('status', { length: 12 }).notNull().default('suggested'),
	score: real('score').notNull().default(0),
	updatedAt: timestamp('updated_at').notNull().defaultNow()
});

/** Labels waiting for the print agent on the warehouse PC (Zebra GK420d) */
export const printJobs = pgTable('print_jobs', {
	id: serial('id').primaryKey(),
	/** what it is, shown in the admin list ("GLS 261014") */
	title: text('title').notNull(),
	/** 'zpl' = raw ZPL for the Zebra */
	kind: varchar('kind', { length: 8 }).notNull().default('zpl'),
	data: text('data').notNull(),
	/** queued → taken (agent got it) → done / failed */
	status: varchar('status', { length: 12 }).notNull().default('queued'),
	error: text('error'),
	attempts: integer('attempts').notNull().default(0),
	createdAt: timestamp('created_at').notNull().defaultNow(),
	takenAt: timestamp('taken_at'),
	doneAt: timestamp('done_at'),
	/** what the job belongs to, e.g. 'labels:261039' (Czech labels of that order) – guards against printing twice */
	ref: varchar('ref', { length: 40 })
});

export const partners = pgTable('partners', {
	id: serial('id').primaryKey(),
	name: text('name').notNull().unique(),
	ico: varchar('ico', { length: 32 }),
	city: text('city'),
	street: text('street'),
	zip: varchar('zip', { length: 16 }),
	dic: varchar('dic', { length: 32 }),
	/** record id in the Pohoda address book (adresář); null = brand/producer or typed by hand */
	pohodaId: integer('pohoda_id'),
	/** last choice at "Dokončit" příjemku: foreign supplier and its currency (prefilled next time) */
	foreignSupplier: boolean('foreign_supplier'),
	lastCurrency: varchar('last_currency', { length: 3 }),
	lastNoVat: boolean('last_no_vat')
});

export const receivingQueue = pgTable('receiving_queue', {
	id: serial('id').primaryKey(),
	partnerName: text('partner_name').notNull(),
	note: text('note'),
	totalPcs: integer('total_pcs').notNull().default(0),
	itemsJson: text('items_json').notNull(),
	syncedToPohoda: boolean('synced_to_pohoda').notNull().default(false),
	pohodaDocNumber: varchar('pohoda_doc_number', { length: 64 }),
	operatorCode: varchar('operator_code', { length: 16 }),
	/** the last send got no answer – check Pohoda before sending again */
	uncertain: boolean('uncertain').notNull().default(false),
	lastError: text('last_error'),
	/** foreign supplier (zahraničí) */
	foreignSupplier: boolean('foreign_supplier').notNull().default(false),
	/** null or CZK = Czech crowns; otherwise the příjemka goes to Pohoda in this foreign currency */
	currency: varchar('currency', { length: 3 }),
	/** CZK for `rateAmount` units of the currency (ČNB style: 24.345 CZK per 1 EUR) */
	rate: doublePrecision('rate'),
	rateAmount: integer('rate_amount'),
	/** purchase without VAT: every line goes to Pohoda with 0 % */
	noVat: boolean('no_vat').notNull().default(false),
	createdAt: timestamp('created_at').notNull().defaultNow()
});

/** Příjemka being scanned on the server, shared by all scanners until it is finished */
export const receivingDrafts = pgTable('receiving_drafts', {
	id: serial('id').primaryKey(),
	partnerName: text('partner_name').notNull().default(''),
	note: text('note'),
	/** open | done | cancelled */
	status: varchar('status', { length: 16 }).notNull().default('open'),
	/** receiving_queue row created when finished */
	queueId: integer('queue_id'),
	createdBy: text('created_by'),
	finishedBy: text('finished_by'),
	createdAt: timestamp('created_at').notNull().defaultNow(),
	updatedAt: timestamp('updated_at').notNull().defaultNow(),
	finishedAt: timestamp('finished_at')
});

export const receivingDraftItems = pgTable(
	'receiving_draft_items',
	{
		id: serial('id').primaryKey(),
		draftId: integer('draft_id').notNull(),
		productId: integer('product_id').notNull(),
		code: varchar('code', { length: 64 }).notNull(),
		name: text('name').notNull(),
		qty: integer('qty').notNull().default(0),
		/** order of the lines on the příjemka in Pohoda (scan order, can be rearranged) */
		position: integer('position').notNull().default(0),
		lastMultiplier: integer('last_multiplier').notNull().default(1),
		purchasingPrice: real('purchasing_price').notNull().default(0),
		vatRate: integer('vat_rate').notNull().default(12),
		/** name of the operator who changed the line last */
		lastBy: text('last_by'),
		/** expiry of this delivery: 'YYYY-MM' or 'YYYY-MM-DD'; '-' = the product has none. Only in the WMS, not sent to Pohoda */
		expiry: varchar('expiry', { length: 10 }),
		/** batch / LOT from the label */
		batch: varchar('batch', { length: 40 }),
		createdAt: timestamp('created_at').notNull().defaultNow(),
		updatedAt: timestamp('updated_at').notNull().defaultNow()
	},
	(t) => [uniqueIndex('receiving_draft_items_line_idx').on(t.draftId, t.code)]
);

/** Ids of changes already applied, so a change re-sent after a network drop is not counted twice */
export const receivingDraftOps = pgTable('receiving_draft_ops', {
	opId: varchar('op_id', { length: 64 }).primaryKey(),
	draftId: integer('draft_id').notNull(),
	createdAt: timestamp('created_at').notNull().defaultNow()
});

/** Warehouse workers; the PIN alone identifies them (unique among active operators) */
export const operators = pgTable('operators', {
	id: serial('id').primaryKey(),
	name: text('name').notNull(),
	code: varchar('code', { length: 16 }).notNull().unique(),
	/** legacy hashed PIN (only for operators created before plain PINs) */
	pinHash: text('pin_hash').notNull().default(''),
	/** PIN in plain text: identification only (3–8 digits, prefix-free so the PDA can auto-login) */
	pin: varchar('pin', { length: 8 }),
	active: boolean('active').notNull().default(true),
	/** may see the bank account movements (/bank) */
	canBank: boolean('can_bank').notNull().default(false),
	createdAt: timestamp('created_at').notNull().defaultNow()
});

/** POS QR payments waiting for / matched to a Fio bank transfer */
export const posPayments = pgTable('pos_payments', {
	id: serial('id').primaryKey(),
	vs: varchar('vs', { length: 10 }).notNull().unique(),
	amount: doublePrecision('amount').notNull(),
	/** waiting | paid | cancelled | manual */
	status: varchar('status', { length: 16 }).notNull().default('waiting'),
	fioTxId: varchar('fio_tx_id', { length: 32 }),
	createdAt: timestamp('created_at').notNull().defaultNow(),
	paidAt: timestamp('paid_at'),
	operatorCode: varchar('operator_code', { length: 16 })
});

/** Allowed devices (PDAs). Enrolled once with a one-time code, then identified by a long-lived cookie token */
export const devices = pgTable('devices', {
	id: serial('id').primaryKey(),
	name: text('name').notNull(),
	token: varchar('token', { length: 64 }).unique(),
	enrollCode: varchar('enroll_code', { length: 8 }),
	enrollExpires: timestamp('enroll_expires'),
	blocked: boolean('blocked').notNull().default(false),
	/** 📞 on this device: 'qr' = show a QR code to dial from a phone, 'call' = dial right here (device has a SIM) */
	callMode: varchar('call_mode', { length: 8 }).notNull().default('qr'),
	createdAt: timestamp('created_at').notNull().defaultNow(),
	lastSeen: timestamp('last_seen')
});

/** Login sessions: operator sessions (PDA) and admin sessions (PC) */
export const sessions = pgTable('sessions', {
	token: varchar('token', { length: 64 }).primaryKey(),
	operatorId: integer('operator_id').references(() => operators.id, { onDelete: 'cascade' }),
	isAdmin: boolean('is_admin').notNull().default(false),
	createdAt: timestamp('created_at').notNull().defaultNow(),
	lastSeen: timestamp('last_seen').notNull().defaultNow()
});

/** Working time: a shift starts with the first PIN login, ends with "Končím – jdu domů" on the scanner */
export const workShifts = pgTable(
	'work_shifts',
	{
		id: serial('id').primaryKey(),
		operatorId: integer('operator_id').notNull(),
		operatorCode: varchar('operator_code', { length: 16 }).notNull(),
		/** counted start (= login, or the usual start when early arrivals count from it) */
		startAt: timestamp('start_at').notNull(),
		/** the actual first login */
		loginAt: timestamp('login_at'),
		endAt: timestamp('end_at'),
		/** null = running / manual = Končím / asked = told the next day / unknown / pending = waiting for the answer / admin */
		endKind: varchar('end_kind', { length: 8 }),
		/** times changed in the admin */
		edited: boolean('edited').notNull().default(false),
		note: text('note'),
		createdAt: timestamp('created_at').notNull().defaultNow()
	},
	(t) => [index('work_shifts_start_idx').on(t.startAt)]
);

export const activityLog = pgTable(
	'activity_log',
	{
		id: serial('id').primaryKey(),
		operatorId: integer('operator_id').references(() => operators.id, { onDelete: 'set null' }),
		operatorCode: varchar('operator_code', { length: 16 }),
		action: varchar('action', { length: 40 }).notNull(),
		ref: text('ref'),
		details: text('details'),
		createdAt: timestamp('created_at').notNull().defaultNow()
	},
	(t) => [index('activity_log_created_idx').on(t.createdAt)]
);

/** Scanner usage: which screen was opened, from where and how (number key / tap / scan) – to tune the menu */
export const uiUsage = pgTable(
	'ui_usage',
	{
		id: serial('id').primaryKey(),
		operatorCode: varchar('operator_code', { length: 16 }),
		path: varchar('path', { length: 80 }).notNull(),
		fromPath: varchar('from_path', { length: 80 }),
		via: varchar('via', { length: 8 }).notNull().default('tap'),
		createdAt: timestamp('created_at').notNull().defaultNow()
	},
	(t) => [index('ui_usage_created_idx').on(t.createdAt)]
);

export const productsRel = relations(products, ({ many }) => ({ barcodes: many(productBarcodes) }));
export const barcodesRel = relations(productBarcodes, ({ one }) => ({
	product: one(products, { fields: [productBarcodes.productId], references: [products.id] })
}));
export const ordersRel = relations(orders, ({ many }) => ({ items: many(orderItems) }));
export const orderItemsRel = relations(orderItems, ({ one }) => ({
	order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
	product: one(products, {
		fields: [orderItems.productId],
		references: [products.id],
		relationName: 'activeProduct'
	}),
	originalProduct: one(products, {
		fields: [orderItems.originalProductId],
		references: [products.id],
		relationName: 'originalProduct'
	})
}));
