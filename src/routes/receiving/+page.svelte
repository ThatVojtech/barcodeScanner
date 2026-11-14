<script lang="ts">
	/**
	 * Příjemka shared by all scanners. It lives on the server (nothing goes to Pohoda) until "Dokončit":
	 * then it becomes a příjemka in the queue, sent to Pohoda from Synchronizace.
	 * Every scan is sent as a change (+n) with a unique id; unsent changes wait in this scanner's
	 * storage and are re-sent, so nothing is lost when the app is closed or the Wi-Fi drops.
	 */
	import { goto } from '$app/navigation';
	import { onMount, tick as nextRender } from 'svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';
	import { rememberRecent } from '$lib/recent';
	import LearnModal from '$lib/components/LearnModal.svelte';
	import { askIfNoLocation } from '$lib/askLocation.svelte';
	import ProductFinder, { type PickedProduct } from '$lib/components/ProductFinder.svelte';
	import { expiryText, gs1Expiry, parseExpiryText, parseGs1, parseTypedExpiry, showRaw, type Gs1 } from '$lib/gs1';
	import { eanProblem } from '$lib/ean';

	type Line = {
		productId: number;
		code: string;
		name: string;
		qty: number;
		lastMultiplier: number;
		lastBy: string | null;
		/** 'YYYY-MM' / 'YYYY-MM-DD', '-' = product has none, null = not entered */
		expiry?: string | null;
		batch?: string | null;
		pending?: boolean;
	};
	type Draft = { id: number; partnerName: string; note: string | null; status: string; createdBy: string | null };
	type DraftSummary = {
		id: number;
		partnerName: string;
		note: string | null;
		createdBy: string | null;
		updatedAt: string;
		lines: number;
		pcs: number;
	};
	type Op =
		| { opId: string; type: 'add'; productId: number; code: string; name: string; qty: number; multiplier: number }
		| { opId: string; type: 'set'; productId: number; code: string; name: string; qty: number }
		| { opId: string; type: 'meta'; partnerName?: string; note?: string | null }
		| { opId: string; type: 'order'; codes: string[] }
		| { opId: string; type: 'expiry'; productId: number; code: string; expiry: string | null; batch?: string | null };
	type Partner = { id: number; name: string; ico?: string | null; city?: string | null; fromPohoda?: boolean };

	const OLD_DRAFT_KEY = 'wms_receiving_draft_v1'; // single-scanner draft of older versions
	const CURRENT_KEY = 'wms_receiving_current';
	const pendingKey = (id: number) => `wms_receiving_pending_${id}`;

	// ---------- state

	let draftId = $state<number | null>(null);
	let draft = $state<Draft | null>(null);
	let serverLines = $state<Line[]>([]);
	let pending = $state<Op[]>([]);
	let drafts = $state<DraftSummary[]>([]);
	let listLoaded = $state(false);

	let netState = $state<'ok' | 'offline' | 'login'>('ok');
	let selectedCode = $state('');
	let lastMsg = $state('');
	/** TEST: codes that aren't a plain EAN (GS1 DataMatrix / GS1-128 / QR) – what they contain; nothing is stored */
	type CodeTest = { n: number; raw: string; g: Gs1 | null; result: string };
	let codeTests = $state<CodeTest[]>([]);
	let codeTestN = 0;
	const setRes = (n: number, msg: string) => {
		const x = codeTests.find((c) => c.n === n);
		if (x) x.result = msg;
	};
	/** expiry window for one line (typed on the keypad, or a label scanned into the box) */
	let expiryCode = $state('');
	let expiryInput = $state('');
	let batchInput = $state('');
	let expiryErr = $state('');
	/** "Dokončit" with lines that have no expiry */
	let missingOpen = $state(false);

	/** Sets the expiry (and batch) of a line; returns a message for the screen */
	function setExpiry(code: string, expiry: string | null, batch?: string | null): string {
		const l = lines.find((x) => x.code === code);
		if (!l) return 'Řádek nenalezen';
		const before = l.expiry;
		queue({ opId: newOpId(), type: 'expiry', productId: l.productId, code, expiry, batch });
		const what = expiry ? `⏳ ${expiryText(expiry)}${batch ? ` · šarže ${batch}` : ''}` : 'expirace smazána';
		const msg = `${what} → ${l.name}${before && expiry && before !== expiry && before !== '-' ? ` (⚠ přepsáno z ${expiryText(before)})` : ''}`;
		lastMsg = msg;
		return msg;
	}
	function openExpiry(code: string) {
		const l = lines.find((x) => x.code === code);
		if (!l) return;
		selectedCode = code;
		expiryCode = code;
		expiryInput = '';
		batchInput = l.batch ?? '';
		expiryErr = '';
	}
	function saveExpiry(e?: Event) {
		e?.preventDefault();
		const v = expiryInput.trim();
		const typed = parseTypedExpiry(v);
		const label = typed ? null : parseExpiryText(v);
		const exp = typed ?? label?.expiry ?? null;
		if (!exp) {
			expiryErr = v ? `„${v}“ není datum – napiš třeba 0327 (= 03/2027)` : 'Napiš datum, nebo dej „Bez expirace“';
			buzz();
			return;
		}
		const batch = label?.batch ?? (batchInput.trim() || null);
		setExpiry(expiryCode, exp, batch);
		ok();
		expiryCode = '';
	}
	function tryFinish() {
		if (lines.some((l) => !l.expiry)) missingOpen = true;
		else openFinish();
	}
	let doneBanner = $state('');
	let busy = $state(false);
	let confirmAction = $state<'finish' | 'cancel' | null>(null);
	let reordering = $state(false);

	// currency chosen at "Dokončit": Czech supplier, or foreign with a currency and rate
	type CnbRate = { code: string; name: string; amount: number; rate: number };
	const MAIN_CURRENCIES = ['EUR', 'USD', 'GBP', 'PLN', 'CZK'];
	let fx = $state<{ date: string; stale: boolean; rates: CnbRate[] } | null>(null);
	let fxForeign = $state<boolean | null>(null);
	let fxCurrency = $state('EUR');
	let fxRate = $state('');
	let fxNoVat = $state(false);
	const fxCnb = $derived(fx?.rates.find((r) => r.code === fxCurrency) ?? null);
	const fxRateNum = $derived(Number(fxRate.replace(',', '.').replace(/\s/g, '')));
	const fxReady = $derived(fxForeign === false || (fxForeign === true && (fxCurrency === 'CZK' || fxRateNum > 0)));
	const fmtRate = (n: number) => n.toLocaleString('cs-CZ', { maximumFractionDigits: 4 });
	let moveCode = $state(''); // line picked to be moved (reorder mode)

	let showPartnerPicker = $state(false);
	let partnerQuery = $state('');
	let partnerResults = $state<Partner[]>([]);
	let partnerTimer: ReturnType<typeof setTimeout>;

	let prodQuery = $state('');
	let finderOpen = $state(false);

	let qtyModalCode = $state<string | null>(null);
	let qtyDraft = $state<number>(1);
	let learningBarcode = $state('');

	// ---------- view = server state + changes not confirmed yet

	const lines = $derived.by(() => {
		const map = new Map<string, Line>(serverLines.map((l) => [l.code, { ...l }]));
		const order = serverLines.map((l) => l.code);
		for (const o of pending) {
			if (o.type === 'meta') continue;
			if (o.type === 'order') {
				const listed = new Set(o.codes);
				const rest = order.filter((c) => !listed.has(c));
				order.splice(0, order.length, ...o.codes.filter((c) => order.includes(c)), ...rest);
				continue;
			}
			const cur = map.get(o.code);
			if (o.type === 'expiry') {
				if (cur) {
					cur.expiry = o.expiry;
					if (o.batch !== undefined) cur.batch = o.batch;
					cur.pending = true;
				}
				continue;
			}
			if (o.type === 'add') {
				if (cur) {
					cur.qty += o.qty;
					cur.pending = true;
					if (o.qty > 0) cur.lastMultiplier = o.multiplier;
					if (cur.qty <= 0) map.delete(o.code);
				} else if (o.qty > 0) {
					map.set(o.code, { productId: o.productId, code: o.code, name: o.name, qty: o.qty, lastMultiplier: o.multiplier, lastBy: null, pending: true });
					order.push(o.code);
				}
			} else if (o.qty <= 0) {
				map.delete(o.code);
			} else if (cur) {
				cur.qty = o.qty;
				cur.pending = true;
			} else {
				map.set(o.code, { productId: o.productId, code: o.code, name: o.name, qty: o.qty, lastMultiplier: 1, lastBy: null, pending: true });
				order.push(o.code);
			}
		}
		return [...new Set(order)].filter((c) => map.has(c)).map((c) => map.get(c)!);
	});
	const meta = $derived.by(() => {
		let partnerName = draft?.partnerName ?? '';
		let note = draft?.note ?? '';
		for (const o of pending) {
			if (o.type !== 'meta') continue;
			if (o.partnerName !== undefined) partnerName = o.partnerName;
			if (o.note !== undefined) note = o.note ?? '';
		}
		return { partnerName, note };
	});
	const totalPcs = $derived(lines.reduce((s, l) => s + l.qty, 0));

	// ---------- local storage

	function store(key: string, value: unknown) {
		try {
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, JSON.stringify(value));
		} catch {}
	}
	function read<T>(key: string, fallback: T): T {
		try {
			const raw = localStorage.getItem(key);
			return raw ? (JSON.parse(raw) as T) : fallback;
		} catch {
			return fallback;
		}
	}

	let opCounter = 0;
	const newOpId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${++opCounter}`;

	function queue(op: Op) {
		if (draftId === null) return;
		pending = [...pending, op];
		store(pendingKey(draftId), pending);
		flush();
	}

	// ---------- server sync

	let sending = false;
	let epoch = 0; // bumped on every send, so an older refresh can't overwrite newer state

	function applyServer(r: { draft: Draft; items: Line[] }) {
		draft = r.draft;
		serverLines = r.items;
		if (r.draft.status !== 'open') closedByOther(r.draft.status);
	}

	function closedByOther(status: string) {
		const lost = pending.filter((o) => o.type !== 'meta').length;
		const id = draftId;
		leaveDraft();
		if (id !== null) store(pendingKey(id), null);
		const what = status === 'done' ? 'dokončená' : 'zrušená';
		if (lost) error(`Příjemka už je ${what} – ${lost} posledních pípnutí se do ní nepřeneslo!`);
		else doneBanner = `Příjemka #${id} už je ${what}.`;
		loadDrafts();
	}

	async function handleFail(res: Response | null) {
		if (!res) return (netState = 'offline');
		if (res.status === 401) return (netState = 'login');
		const r = await res.json().catch(() => ({}));
		if (res.status === 409) return closedByOther(String(r.error || '').includes('dokon') ? 'done' : 'cancelled');
		if (res.status === 404) {
			const id = draftId;
			leaveDraft();
			if (id !== null) store(pendingKey(id), null);
			error('Příjemka nenalezena');
			loadDrafts();
			return;
		}
		netState = 'offline';
	}

	async function flush() {
		if (sending || draftId === null || !pending.length) return;
		sending = true;
		epoch++;
		const id = draftId;
		const batch = pending.slice(0, 200);
		try {
			const res = await fetch(`/api/receiving/drafts/${id}/ops`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ops: batch })
			}).catch(() => null);
			if (draftId !== id) return;
			if (!res?.ok) return void (await handleFail(res));
			const r = await res.json();
			const sent = new Set(batch.map((o) => o.opId));
			pending = pending.filter((o) => !sent.has(o.opId));
			store(pendingKey(id), pending.length ? pending : null);
			netState = 'ok';
			applyServer(r);
		} finally {
			sending = false;
		}
		if (pending.length && netState === 'ok') flush();
	}

	async function refresh() {
		if (draftId === null || sending) return;
		const id = draftId;
		const myEpoch = epoch;
		const res = await fetch(`/api/receiving/drafts/${id}`).catch(() => null);
		if (draftId !== id || myEpoch !== epoch || sending) return;
		if (!res?.ok) return void (await handleFail(res));
		netState = 'ok';
		applyServer(await res.json());
	}

	async function loadDrafts() {
		try {
			const r = await (await fetch('/api/receiving/drafts')).json();
			drafts = Array.isArray(r) ? r : [];
		} catch {}
		listLoaded = true;
	}

	function tick() {
		if (document.visibilityState === 'hidden') return;
		if (draftId === null) loadDrafts();
		else if (pending.length) flush();
		else refresh();
	}

	// ---------- open / create / leave

	function openDraft(id: number) {
		draftId = id;
		draft = null;
		serverLines = [];
		pending = read<Op[]>(pendingKey(id), []);
		selectedCode = '';
		lastMsg = '';
		doneBanner = '';
		store(CURRENT_KEY, id);
		if (pending.length) flush();
		else refresh();
	}

	function leaveDraft() {
		draftId = null;
		draft = null;
		serverLines = [];
		pending = [];
		finderOpen = false;
		prodQuery = '';
		store(CURRENT_KEY, null);
	}

	async function createDraft(init: { partnerName?: string; note?: string | null } = {}) {
		const res = await fetch('/api/receiving/drafts', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(init)
		}).catch(() => null);
		if (!res?.ok) {
			if (res?.status === 401) error('Nejdřív se přihlas PINem');
			else error('Server nedostupný – příjemku nejde založit');
			return null;
		}
		const r = await res.json();
		return r.draft as Draft;
	}

	async function newDraft() {
		if (busy) return;
		busy = true;
		try {
			const d = await createDraft();
			if (!d) return;
			openDraft(d.id);
			partnerQuery = '';
			showPartnerPicker = true;
		} finally {
			busy = false;
		}
	}

	/** A příjemka started on this scanner by an older app version moves to the server once */
	async function migrateOldDraft() {
		const old = read<{ partnerName?: string; note?: string; items?: { productId: number; code: string; name: string; qty: number }[] } | null>(
			OLD_DRAFT_KEY,
			null
		);
		const items = (old?.items ?? []).filter((i) => i && i.productId > 0 && i.qty > 0);
		if (!items.length) {
			store(OLD_DRAFT_KEY, null);
			return null;
		}
		const d = await createDraft({ partnerName: old?.partnerName ?? '', note: old?.note ?? null });
		if (!d) return null; // try again next time
		const ops: Op[] = items.map((i) => ({ opId: newOpId(), type: 'add', productId: i.productId, code: i.code, name: i.name, qty: i.qty, multiplier: 1 }));
		store(pendingKey(d.id), ops);
		store(OLD_DRAFT_KEY, null);
		return d.id;
	}

	// the layout shows a Pohoda status bar above the page at times; the page takes the rest of the screen
	let pageEl = $state<HTMLDivElement>();
	let pageTop = $state(0);
	onMount(() => {
		const measure = () => {
			if (pageEl) pageTop = Math.max(0, Math.round(pageEl.getBoundingClientRect().top + window.scrollY));
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(document.body);
		window.addEventListener('resize', measure);
		return () => {
			ro.disconnect();
			window.removeEventListener('resize', measure);
		};
	});

	onMount(() => {
		(async () => {
			const migrated = await migrateOldDraft();
			const current = migrated ?? read<number | null>(CURRENT_KEY, null);
			if (current) openDraft(current);
			else loadDrafts();
		})();
		const id = setInterval(tick, 2500);
		const onVis = () => document.visibilityState === 'visible' && tick();
		document.addEventListener('visibilitychange', onVis);
		return () => {
			clearInterval(id);
			document.removeEventListener('visibilitychange', onVis);
		};
	});

	// ---------- partners

	async function loadPartners(q: string) {
		try {
			partnerResults = await (await fetch(`/api/partners?q=${encodeURIComponent(q)}`)).json();
		} catch {
			partnerResults = [];
		}
	}
	$effect(() => {
		if (!showPartnerPicker) return;
		const q = partnerQuery.trim();
		clearTimeout(partnerTimer);
		partnerTimer = setTimeout(() => loadPartners(q), 150);
	});
	function setPartner(name: string) {
		queue({ opId: newOpId(), type: 'meta', partnerName: name.trim() });
		showPartnerPicker = false;
	}

	// ---------- scanning / adding

	function scrollToLine(code: string) {
		nextRender().then(() => document.getElementById('line-' + code)?.scrollIntoView({ block: 'nearest' }));
	}

	function addLine(p: { id: number; code: string; name: string }, qty: number, multiplier = 1) {
		queue({ opId: newOpId(), type: 'add', productId: p.id, code: p.code, name: p.name, qty, multiplier });
		rememberRecent(p.code);
		selectedCode = p.code;
		scrollToLine(p.code);
		lastMsg = `+${qty} ks · ${p.name}`;
		doneBanner = '';
		ok();
	}

	async function scanOrAdd(rawCode: string) {
		const code = rawCode.trim();
		if (!code) return;
		prodQuery = '';
		finderOpen = false;
		if (draftId === null) {
			buzz();
			error('Nejdřív otevři nebo založ příjemku');
			return;
		}
		const g = parseGs1(code);
		if (g || eanProblem(code)) {
			const t: CodeTest = { n: ++codeTestN, raw: showRaw(code), g, result: '' };
			codeTests = [t, ...codeTests].slice(0, 8);
			const ean = g?.ean ?? g?.gtin;
			if (!ean) {
				// a label with only a date (manufacturer's text, or GS1 without a product): goes to the last scanned line
				const txt = g ? null : parseExpiryText(code);
				const exp = g ? gs1Expiry(g) : (txt?.expiry ?? null);
				const batch = g ? g.batch : (txt?.batch ?? null);
				const line = lines.find((l) => l.code === selectedCode);
				if (exp && line) {
					ok();
					setRes(t.n, '✔ ' + setExpiry(line.code, exp, batch));
				} else if (exp) {
					buzz();
					setRes(t.n, `Rozpoznáno ⏳ ${expiryText(exp)}${batch ? ` · šarže ${batch}` : ''} – nejdřív pípni EAN produktu, pak tenhle kód`);
				} else {
					buzz();
					setRes(t.n, g ? 'Kód nemá EAN produktu (01) ani datum – do příjemky nic nepřidáno' : 'Není to EAN, GS1 ani datum – do příjemky nic nepřidáno');
				}
				return;
			}
			try {
				for (const c of [...new Set([g!.ean, g!.gtin].filter(Boolean) as string[])]) {
					const r = await (await fetch(`/api/barcodes/${encodeURIComponent(c)}`)).json();
					if (r.found) {
						const mult = r.barcode?.multiplier ?? 1;
						addLine(r.product, mult, mult);
						const exp = gs1Expiry(g!);
						const line = lines.find((l) => l.productId === r.product.id);
						const expMsg = exp && line && (line.expiry !== exp || (g!.batch && line.batch !== g!.batch)) ? ' · ' + setExpiry(line.code, exp, g!.batch) : '';
						setRes(t.n, `✔ EAN ${c} = ${r.product.name} → +${mult} ks do příjemky${expMsg}`);
						askIfNoLocation(r.product, mult);
						return;
					}
				}
				buzz();
				setRes(t.n, `EAN ${ean} neznám – přiřaď ho k produktu`);
				learningBarcode = ean;
			} catch (e) {
				error('Server nedostupný – pípnutí se neuložilo, zkus znovu');
			}
			return;
		}
		try {
			const r = await (await fetch(`/api/barcodes/${encodeURIComponent(code)}`)).json();
			if (!r.found) {
				buzz();
				learningBarcode = code;
				return;
			}
			const mult = r.barcode?.multiplier ?? 1;
			addLine(r.product, mult, mult);
			askIfNoLocation(r.product, mult);
		} catch (e) {
			error('Server nedostupný – pípnutí se neuložilo, zkus znovu');
		}
	}

	function picked(p: PickedProduct) {
		prodQuery = '';
		finderOpen = false;
		addLine(p, 1);
	}

	function changeQty(l: Line, delta: number) {
		queue({ opId: newOpId(), type: 'add', productId: l.productId, code: l.code, name: l.name, qty: delta, multiplier: l.lastMultiplier });
	}

	function openQtyModal(code: string) {
		const l = lines.find((i) => i.code === code);
		if (!l) return;
		qtyModalCode = code;
		qtyDraft = l.qty;
	}

	function saveQtyModal(e: Event) {
		e.preventDefault();
		const l = lines.find((i) => i.code === qtyModalCode);
		const n = Math.max(0, Math.trunc(Number(qtyDraft) || 0));
		if (l) queue({ opId: newOpId(), type: 'set', productId: l.productId, code: l.code, name: l.name, qty: n });
		qtyModalCode = null;
	}

	// ---------- order of the lines on the příjemka

	function moveTo(code: string, target: number) {
		const codes = lines.map((l) => l.code);
		const from = codes.indexOf(code);
		if (from < 0) return;
		codes.splice(from, 1);
		codes.splice(Math.max(0, Math.min(target, codes.length)), 0, code);
		queue({ opId: newOpId(), type: 'order', codes });
		scrollToLine(code);
	}

	function step(code: string, delta: number) {
		moveTo(code, lines.findIndex((l) => l.code === code) + delta);
	}

	/** first tap picks the line, second tap on another line puts it in that place */
	function tapInReorder(code: string) {
		if (!moveCode || moveCode === code) {
			moveCode = moveCode === code ? '' : code;
			return;
		}
		moveTo(moveCode, lines.findIndex((l) => l.code === code));
		moveCode = '';
	}

	// ---------- finish / cancel

	async function openFinish() {
		confirmAction = 'finish';
		fxForeign = null;
		fxCurrency = 'EUR';
		fxRate = '';
		fxNoVat = false;
		fx = null;
		try {
			const r = await (await fetch(`/api/receiving/currency?partner=${encodeURIComponent(meta.partnerName)}`)).json();
			fx = { date: r.date ?? '', stale: Boolean(r.stale), rates: Array.isArray(r.rates) ? r.rates : [] };
			if (fxForeign === null && typeof r.last?.foreignSupplier === 'boolean') fxForeign = r.last.foreignSupplier;
			if (typeof r.last?.noVat === 'boolean') fxNoVat = r.last.noVat;
			if (r.last?.currency && r.last.currency !== 'CZK') pickCurrency(r.last.currency);
			else if (r.last?.foreignSupplier && r.last?.currency === 'CZK') pickCurrency('CZK');
			else pickCurrency(fxCurrency);
		} catch {
			fx = { date: '', stale: true, rates: [] };
		}
	}

	function pickCurrency(code: string) {
		fxCurrency = code;
		const r = fx?.rates.find((x) => x.code === code);
		fxRate = code === 'CZK' ? '' : r ? String(r.rate).replace('.', ',') : '';
	}

	async function finish() {
		if (busy || draftId === null) return;
		if (!meta.partnerName.trim()) {
			confirmAction = null;
			partnerQuery = '';
			showPartnerPicker = true;
			return;
		}
		if (!fxReady) return;
		busy = true;
		const id = draftId;
		try {
			await flush();
			if (pending.length) {
				error('Nepodařilo se odeslat všechna pípnutí na server – zkontroluj Wi-Fi a zkus znovu');
				return;
			}
			const body =
				fxForeign === false
					? { foreignSupplier: false, noVat: fxNoVat }
					: {
							foreignSupplier: true,
							currency: fxCurrency,
							rate: fxCurrency === 'CZK' ? null : fxRateNum,
							rateAmount: fxCnb?.amount ?? 1,
							noVat: fxNoVat
						};
			const res = await fetch(`/api/receiving/drafts/${id}/finish`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(body)
			}).catch(() => null);
			const r = res ? await res.json().catch(() => ({})) : {};
			if (!res?.ok || !r.ok) {
				if (res?.status === 401) netState = 'login';
				error(r.error || 'Server nedostupný – zkus znovu');
				return;
			}
			leaveDraft();
			store(pendingKey(id), null);
			doneBanner = `✔ Příjemka uložena do fronty (#${r.queueId}) – do Pohody ji pošleš v Synchronizaci`;
			ok();
			loadDrafts();
		} finally {
			busy = false;
			confirmAction = null;
		}
	}

	async function cancel() {
		if (busy || draftId === null) return;
		busy = true;
		const id = draftId;
		try {
			const res = await fetch(`/api/receiving/drafts/${id}`, { method: 'DELETE' }).catch(() => null);
			const r = res ? await res.json().catch(() => ({})) : {};
			if (!res?.ok || !r.ok) {
				error(r.error || 'Server nedostupný – zkus znovu');
				return;
			}
			leaveDraft();
			store(pendingKey(id), null);
			doneBanner = `Příjemka #${id} zrušena`;
			loadDrafts();
		} finally {
			busy = false;
			confirmAction = null;
		}
	}

	useBarcodeScanner({
		onScan: (c) => scanOrAdd(c),
		enabled: () => !showPartnerPicker && !qtyModalCode && !learningBarcode && !confirmAction && !expiryCode && !missingOpen,
		onKey: (k) => {
			if (k === '*' && selectedCode) openQtyModal(selectedCode);
			else if (k === '0') {
				if (draftId !== null) {
					leaveDraft();
					loadDrafts();
				} else goto('/');
			}
		}
	});

	const ago = (iso: string) => {
		const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
		if (min < 1) return 'právě teď';
		if (min < 60) return `před ${min} min`;
		const h = Math.round(min / 60);
		return h < 24 ? `před ${h} h` : `před ${Math.round(h / 24)} dny`;
	};
</script>

<!-- fills the screen below the Pohoda status bar of the layout -->
<div bind:this={pageEl} style="height: calc(100dvh - {pageTop}px)">
{#if draftId === null}
	<!-- ===== List of open příjemky ===== -->
	<div class="flex h-full flex-col overflow-x-hidden bg-black">
		<div class="flex items-center gap-1.5 border-b border-gray-800 bg-gray-950 p-2">
			<a href="/" class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black">←</a>
			<h1 class="flex-1 text-base font-black">Příjemky</h1>
		</div>

		<div class="flex flex-1 flex-col gap-1.5 overflow-auto p-2">
			{#if doneBanner}
				<div class="rounded-lg bg-emerald-950/90 p-3 text-xs font-bold text-emerald-300 ring-1 ring-emerald-500/40">{doneBanner}</div>
			{/if}

			<button type="button" class="btn bg-amber-500 py-3 text-base font-black text-black disabled:opacity-50" disabled={busy} onclick={newDraft}>
				+ Nová příjemka
			</button>

			<div class="mt-2 text-[11px] font-bold tracking-wide text-gray-400 uppercase">Rozpracované – můžete pípat i víc lidí najednou</div>
			{#each drafts as d (d.id)}
				<button type="button" class="flex items-center gap-2 rounded-lg border border-gray-800 bg-gray-900 px-3 py-2.5 text-left active:bg-gray-800" onclick={() => openDraft(d.id)}>
					<div class="min-w-0 flex-1">
						<div class="truncate text-sm font-black text-white">{d.partnerName || 'Bez dodavatele'}</div>
						<div class="text-[10px] text-gray-400">
							#{d.id}{d.note ? ` · ${d.note}` : ''} · {d.createdBy ?? '?'} · {ago(d.updatedAt)}
						</div>
					</div>
					<div class="text-right">
						<div class="text-sm font-black text-amber-300">{d.pcs} ks</div>
						<div class="text-[10px] text-gray-400">{d.lines} pol.</div>
					</div>
				</button>
			{:else}
				<div class="p-4 text-center text-xs text-gray-500">{listLoaded ? 'Žádná rozpracovaná příjemka' : 'Načítám…'}</div>
			{/each}
		</div>
	</div>
{:else}
	<!-- ===== One shared příjemka ===== -->
	<div class="flex h-full flex-col overflow-x-hidden bg-black">
		<div class="flex min-w-0 flex-col gap-1.5 border-b border-gray-800 bg-gray-950 p-2">
			<div class="flex min-w-0 items-center gap-1.5">
				<button
					type="button"
					class="shrink-0 rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black"
					onclick={() => {
						leaveDraft();
						loadDrafts();
					}}>←</button
				>
				<h1 class="min-w-0 flex-1 truncate text-base font-black">Příjemka #{draftId}</h1>
				{#if netState === 'offline'}
					<span class="shrink-0 rounded bg-red-900 px-1.5 py-0.5 text-[10px] font-bold text-red-200">offline · {pending.length} čeká</span>
				{:else if netState === 'login'}
					<span class="shrink-0 rounded bg-red-900 px-1.5 py-0.5 text-[10px] font-bold text-red-200">přihlas se · {pending.length} čeká</span>
				{:else if pending.length}
					<span class="shrink-0 rounded bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-300">ukládám…</span>
				{:else}
					<span class="shrink-0 rounded bg-emerald-950 px-1.5 py-0.5 text-[10px] text-emerald-300">✓ uloženo</span>
				{/if}
				{#if !reordering}
					<button type="button" class="shrink-0 rounded-lg bg-red-950 px-2 py-1 text-xs font-bold text-red-300" onclick={() => (confirmAction = 'cancel')}>✕</button>
				{/if}
			</div>

			{#if reordering}
				<div class="rounded-lg bg-amber-500/15 px-2.5 py-2 text-xs text-amber-200">
					<b>Pořadí na příjemce v Pohodě.</b> Klepni na položku a pak na místo, kam ji dát – nebo ji posuň šipkami ▲▼.
				</div>
			{:else}
				<div class="flex min-w-0 gap-1.5">
					<button
						type="button"
						class="flex min-w-0 flex-1 items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs font-bold {meta.partnerName
							? 'border-amber-500/50 bg-gray-900 text-amber-300'
							: 'border-gray-700 bg-gray-900 text-gray-400'}"
						onclick={() => {
							partnerQuery = '';
							showPartnerPicker = true;
						}}
					>
						<span class="min-w-0 truncate">{meta.partnerName || '🏢 Vybrat dodavatele (firmu)…'}</span>
						<span class="ml-1 shrink-0 text-gray-500">▾</span>
					</button>
					<input
						class="w-28 shrink-0 rounded-lg border border-gray-700 bg-gray-900 px-2 py-1.5 text-xs text-white placeholder-gray-500"
						placeholder="Č. dokladu"
						value={meta.note}
						onchange={(e) => queue({ opId: newOpId(), type: 'meta', note: e.currentTarget.value.trim() || null })}
					/>
				</div>

				<form
					class="relative flex min-w-0 gap-1"
					onsubmit={(e) => {
						e.preventDefault();
						if (prodQuery.trim()) scanOrAdd(prodQuery);
					}}
				>
					<input
						class="w-full min-w-0 rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-1.5 text-sm text-white placeholder-gray-500"
						placeholder="Pípni EAN nebo hledej (např. kevin mass)…"
						bind:value={prodQuery}
						onfocus={() => (finderOpen = true)}
					/>
					{#if finderOpen}
						<button type="button" class="shrink-0 rounded-lg bg-gray-800 px-3 py-1 text-xs font-black" onclick={() => ((finderOpen = false), (prodQuery = ''))}>✕</button>
					{/if}
					{#if prodQuery.trim()}
						<button type="submit" class="shrink-0 rounded-lg bg-amber-500 px-3 py-1 text-xs font-black text-black">OK</button>
					{/if}

					{#if finderOpen}
						<div class="absolute top-full right-0 left-0 z-30 mt-1 max-h-[65dvh] overflow-x-hidden overflow-y-auto rounded-xl border border-gray-700 bg-gray-900 shadow-2xl empty:hidden">
							<ProductFinder query={prodQuery} onpick={picked} />
						</div>
					{/if}
				</form>

				{#if lastMsg}
					<div class="rounded bg-gray-900 px-2 py-1 text-[11px] break-words text-emerald-300">
						{lastMsg} <span class="text-gray-500">· [*] = zadat počet</span>
					</div>
				{/if}
				{#if codeTests.length}
					<div class="max-h-[40dvh] overflow-y-auto rounded-lg border border-fuchsia-600/60 bg-fuchsia-950/40 p-1.5 text-[11px]">
						<div class="mb-1 flex items-center gap-2">
							<span class="flex-1 font-black text-fuchsia-300">🧪 Co obsahuje kód (test)</span>
							<button type="button" class="rounded bg-black/40 px-2 py-0.5 font-black" onclick={() => (codeTests = [])}>✕</button>
						</div>
						{#each codeTests as t (t.n)}
							<div class="mb-1 rounded bg-black/40 p-1.5 last:mb-0">
								<div class="font-mono break-all text-gray-400">{t.raw}</div>
								{#if t.g}
									<div class="mt-0.5 font-bold text-fuchsia-200">
										GS1 {t.g.hadSeparator ? 's oddělovačem' : 'bez oddělovače'}{t.g.guessed ? ' – hranice polí odhadnuta (?)' : ''}
									</div>
									{#each t.g.fields as f, i (i)}
										<div class="flex gap-1.5">
											<span class="w-9 shrink-0 font-mono text-gray-500">({f.ai})</span>
											<span class="text-gray-300">{f.name}:</span>
											<b class="min-w-0 break-all text-white">{f.text}{f.guessed ? ' ?' : ''}</b>
										</div>
									{/each}
									{#if t.g.rest}<div class="text-amber-300">Nerozluštěno: <span class="font-mono break-all">{t.g.rest}</span></div>{/if}
								{:else}
									<div class="mt-0.5 font-bold text-amber-300">Není GS1 – text štítku / QR / odkaz</div>
								{/if}
								{#if t.result}<div class="mt-0.5 font-bold {t.result.startsWith('✔') ? 'text-emerald-300' : 'text-amber-300'}">{t.result}</div>{/if}
							</div>
						{/each}
					</div>
				{/if}
			{/if}
		</div>

		<div class="flex min-w-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto p-1.5">
			{#each lines as it, i (it.code)}
				{#if reordering}
					<div
						id="line-{it.code}"
						class="flex min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 {moveCode === it.code
							? 'border-amber-400 bg-amber-500/20'
							: moveCode
								? 'border-dashed border-gray-600 bg-gray-900/60'
								: 'border-gray-800/80 bg-gray-900/60'}"
					>
						<span class="w-6 shrink-0 text-center text-xs font-black text-gray-400">{i + 1}.</span>
						<button type="button" class="min-w-0 flex-1 text-left" onclick={() => tapInReorder(it.code)}>
							<div class="line-clamp-2 text-xs leading-tight font-bold break-words text-white">{it.name}</div>
							<div class="text-[10px] text-gray-400">
								<span class="font-mono">{it.code}</span> · {it.qty} ks
								{#if moveCode && moveCode !== it.code}<span class="ml-1 text-amber-300">← sem</span>{/if}
							</div>
						</button>
						<div class="flex shrink-0 flex-col gap-0.5">
							<button type="button" class="flex h-6 w-8 items-center justify-center rounded bg-gray-800 text-xs font-black disabled:opacity-30" disabled={i === 0} onclick={() => step(it.code, -1)}>▲</button>
							<button type="button" class="flex h-6 w-8 items-center justify-center rounded bg-gray-800 text-xs font-black disabled:opacity-30" disabled={i === lines.length - 1} onclick={() => step(it.code, 1)}>▼</button>
						</div>
					</div>
				{:else}
					<div
						id="line-{it.code}"
						class="flex min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 {selectedCode === it.code
							? 'border-amber-500/60 bg-gray-900'
							: 'border-gray-800/80 bg-gray-900/60'}"
					>
						<button type="button" class="min-w-0 flex-1 text-left" onclick={() => (selectedCode = it.code)}>
							<div class="line-clamp-2 text-xs leading-tight font-bold break-words text-white">{it.name}</div>
							<div class="truncate text-[10px] text-gray-400">
								<span class="font-mono">{it.code}</span>
								{#if it.lastMultiplier > 1}
									<span class="ml-1 rounded bg-amber-500/20 px-1 text-amber-300">karton {it.lastMultiplier} ks</span>
								{/if}
								{#if it.pending}
									<span class="ml-1 text-gray-500">⏳</span>
								{:else if it.lastBy}
									<span class="ml-1 text-gray-500">· {it.lastBy}</span>
								{/if}
							</div>
						</button>
						<button
							type="button"
							class="shrink-0 rounded px-1.5 py-1 text-[10px] leading-tight font-black {it.expiry === '-'
								? 'bg-gray-800 text-gray-400'
								: it.expiry
									? 'bg-emerald-900 text-emerald-200'
									: 'bg-red-900/70 text-red-200'}"
							onclick={() => openExpiry(it.code)}
						>
							{#if it.expiry === '-'}bez exp.{:else if it.expiry}⏳ {expiryText(it.expiry)}{#if it.batch}<br /><span class="font-mono font-normal">{it.batch.slice(0, 12)}</span>{/if}{:else}⏳ expirace?{/if}
						</button>

						<div class="flex shrink-0 items-center gap-0.5">
							<button type="button" class="flex h-7 w-7 items-center justify-center rounded bg-gray-800 text-sm font-black" onclick={() => changeQty(it, -1)}>−</button>
							<button type="button" class="min-w-9 rounded bg-black/50 px-1.5 py-1 text-center text-xs font-black text-white" onclick={() => openQtyModal(it.code)}>
								{it.qty} ks
							</button>
							<button type="button" class="flex h-7 w-7 items-center justify-center rounded bg-gray-800 text-sm font-black" onclick={() => changeQty(it, 1)}>+</button>
						</div>
					</div>
				{/if}
			{:else}
				<div class="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-gray-500">
					<div class="text-sm font-bold text-gray-400">{draft ? 'Pípej zboží' : 'Načítám…'}</div>
					<div class="text-xs text-gray-600">Ostatní čtečky vidí pípnutí do pár sekund a můžou přidávat taky</div>
				</div>
			{/each}
		</div>

		<div class="border-t border-gray-800 bg-gray-950 p-2 pb-8">
			{#if reordering}
				<button type="button" class="btn w-full bg-amber-500 py-2.5 text-sm font-black text-black" onclick={() => ((reordering = false), (moveCode = ''))}>
					✔ Hotovo – pořadí uloženo
				</button>
			{:else}
				<div class="flex items-center justify-between gap-2">
					<div class="min-w-0 text-xs text-gray-300">
						Položek: <b>{lines.length}</b> · Kusů: <b class="text-base text-white">{totalPcs}</b>
					</div>
					<div class="flex shrink-0 gap-1.5">
						{#if lines.length > 1}
							<button type="button" class="btn bg-gray-800 px-3 py-2.5 text-sm font-black text-white" onclick={() => ((reordering = true), (finderOpen = false), (moveCode = ''))}>
								↕ Pořadí
							</button>
						{/if}
						<button
							type="button"
							class="btn bg-emerald-600 px-4 py-2.5 text-sm font-black text-white disabled:opacity-40"
							disabled={lines.length === 0 || busy}
							onclick={tryFinish}
						>
							✔ Dokončit
						</button>
					</div>
				</div>
			{/if}
		</div>
	</div>
{/if}
</div>

<!-- Finish / cancel confirmation -->
{#if confirmAction}
	<div class="fixed inset-0 z-40 flex flex-col gap-2 overflow-y-auto bg-black/95 p-4">
		{#if confirmAction === 'finish'}
			<div class="mt-auto text-lg font-black">Dokončit příjemku?</div>
			<div class="text-sm text-gray-300">
				{meta.partnerName || 'Bez dodavatele'} · {lines.length} položek · <b class="text-white">{totalPcs} ks</b>
			</div>
			<div class="text-xs text-gray-400">Ujisti se, že už nikdo jiný nepípá. Příjemka půjde do fronty a do Pohody ji pošleš v Synchronizaci.</div>

			<div class="mt-1 text-xs font-bold text-gray-300">Dodavatel je</div>
			<div class="grid grid-cols-2 gap-1.5">
				<button
					type="button"
					class="btn py-3 text-sm font-black {fxForeign === false ? 'bg-amber-500 text-black' : 'bg-gray-800'}"
					onclick={() => (fxForeign = false)}>🇨🇿 Tuzemský</button
				>
				<button
					type="button"
					class="btn py-3 text-sm font-black {fxForeign === true ? 'bg-amber-500 text-black' : 'bg-gray-800'}"
					onclick={() => (fxForeign = true)}>🌍 Zahraniční</button
				>
			</div>

			{#if fxForeign}
				<div class="mt-1 text-xs font-bold text-gray-300">Měna</div>
				<div class="flex flex-wrap gap-1.5">
					{#each MAIN_CURRENCIES as c (c)}
						<button
							type="button"
							class="rounded-lg px-3 py-2 text-sm font-black {fxCurrency === c ? 'bg-amber-500 text-black' : 'bg-gray-800'}"
							onclick={() => pickCurrency(c)}>{c}</button
						>
					{/each}
					{#if fx?.rates.length}
						<select
							class="w-full rounded-lg bg-gray-800 px-2 py-2 text-sm font-bold {MAIN_CURRENCIES.includes(fxCurrency) ? '' : 'text-amber-300'}"
							value={MAIN_CURRENCIES.includes(fxCurrency) ? '' : fxCurrency}
							onchange={(e) => e.currentTarget.value && pickCurrency(e.currentTarget.value)}
						>
							<option value="">Jiná…</option>
							{#each fx.rates.filter((r) => !MAIN_CURRENCIES.includes(r.code)) as r (r.code)}
								<option value={r.code}>{r.code} – {r.name}</option>
							{/each}
						</select>
					{/if}
				</div>

				{#if fxCurrency !== 'CZK'}
					<div class="mt-1 text-xs font-bold text-gray-300">
						Kurz – kolik Kč je {fxCnb?.amount ?? 1} {fxCurrency}
					</div>
					<input class="inp py-2 text-center text-xl font-black" inputmode="decimal" bind:value={fxRate} placeholder="např. 24,35" />
					<div class="text-[11px] text-gray-400">
						{#if fx === null}
							Načítám kurz ČNB…
						{:else if fxCnb}
							Předvyplněno podle ČNB{fx.date ? ` z ${fx.date}` : ''}: {fmtRate(fxCnb.rate)} Kč{fx.stale ? ' (ČNB teď nedostupná, starší kurz)' : ''}. Můžeš přepsat.
						{:else}
							Kurz ČNB není k dispozici – napiš ho ručně.
						{/if}
					</div>
				{:else}
					<div class="text-[11px] text-gray-400">Zahraniční dodavatel, ale fakturuje v korunách – příjemka půjde v Kč.</div>
				{/if}
			{/if}

			{#if fxForeign !== null}
				<button
					type="button"
					class="mt-1 flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-left {fxNoVat ? 'bg-sky-700' : 'bg-gray-800'}"
					onclick={() => (fxNoVat = !fxNoVat)}
				>
					<span class="flex h-6 w-6 shrink-0 items-center justify-center rounded border-2 border-white text-sm font-black">{fxNoVat ? '✓' : ''}</span>
					<span class="min-w-0">
						<span class="block text-sm font-black">Nákup bez DPH</span>
						<span class="block text-[11px] text-gray-300">Všechny položky půjdou do Pohody s DPH 0 %</span>
					</span>
				</button>
			{/if}

			<button type="button" class="btn mt-1 bg-emerald-600 py-3 font-black" disabled={busy || !fxReady} onclick={finish}>
				{busy ? 'Ukládám…' : !fxReady ? (fxForeign === null ? 'Vyber tuzemský / zahraniční' : 'Doplň kurz') : '✔ Ano, dokončit'}
			</button>
		{:else}
			<div class="mt-auto text-lg font-black">Zrušit celou příjemku?</div>
			<div class="text-sm text-gray-300">{lines.length} položek · {totalPcs} ks se zahodí – i ostatním čtečkám.</div>
			<button type="button" class="btn bg-red-700 py-3 font-black" disabled={busy} onclick={cancel}>Ano, zrušit</button>
		{/if}
		<button type="button" class="btn mb-auto bg-gray-800" onclick={() => (confirmAction = null)}>Zpět</button>
	</div>
{/if}

<!-- Partner Picker Modal -->
{#if showPartnerPicker}
	<div class="fixed inset-0 z-40 flex flex-col bg-gray-950 p-2.5">
		<div class="flex items-center justify-between pb-2">
			<div class="text-base font-black">Vyber dodavatele (firmu z adresáře Pohody)</div>
			<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-bold" onclick={() => (showPartnerPicker = false)}>✕</button>
		</div>

		<form
			class="flex gap-1"
			onsubmit={(e) => {
				e.preventDefault();
				if (partnerQuery.trim()) setPartner(partnerQuery);
			}}
		>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="inp py-1.5 text-sm" placeholder="Název firmy, IČO nebo město…" bind:value={partnerQuery} autofocus />
			{#if partnerQuery.trim()}
				<button type="submit" class="rounded-lg bg-amber-500 px-3 text-xs font-black text-black">Použít</button>
			{/if}
		</form>

		<div class="mt-2 flex flex-1 flex-col gap-1 overflow-auto">
			{#each partnerResults as p}
				<button
					type="button"
					class="flex min-w-0 items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-gray-800 {meta.partnerName === p.name
						? 'bg-amber-500/20 ring-1 ring-amber-500/50'
						: 'bg-gray-900'}"
					onclick={() => setPartner(p.name)}
				>
					<span class="min-w-0 font-bold break-words text-white">{p.name}</span>
					{#if p.fromPohoda}
						<span class="shrink-0 text-right text-[10px] text-gray-400">{[p.city, p.ico ? 'IČO ' + p.ico : ''].filter(Boolean).join(' · ')}</span>
					{:else}
						<span class="shrink-0 rounded bg-gray-800 px-1 text-[10px] text-gray-500">značka</span>
					{/if}
				</button>
			{:else}
				<div class="p-3 text-center text-xs text-gray-500">Nic nenalezeno – můžeš název napsat a dát „Použít“</div>
			{/each}
		</div>
	</div>
{/if}

<!-- Quantity Modal -->
{#if qtyModalCode}
	<form class="fixed inset-0 z-40 flex flex-col justify-center gap-2.5 bg-black/95 p-3" onsubmit={saveQtyModal}>
		<div class="text-sm font-bold">Celkový počet kusů u položky:</div>
		<!-- svelte-ignore a11y_autofocus -->
		<input
			class="inp text-center text-3xl font-black"
			type="number"
			min="0"
			inputmode="numeric"
			bind:value={qtyDraft}
			autofocus
			onkeydown={(e) => e.key === 'Escape' && (qtyModalCode = null)}
		/>
		<button type="submit" class="btn bg-green-600">Potvrdit</button>
		<button type="button" class="btn bg-gray-800" onclick={() => (qtyModalCode = null)}>Zrušit</button>
	</form>
{/if}

{#if learningBarcode}
	<LearnModal
		code={learningBarcode}
		oncancel={() => (learningBarcode = '')}
		onsaved={() => {
			const c = learningBarcode;
			learningBarcode = '';
			scanOrAdd(c);
		}}
	/>
{/if}

{#if expiryCode}
	{@const l = lines.find((x) => x.code === expiryCode)}
	<div class="fixed inset-0 z-40 flex flex-col justify-end bg-black/80 p-2">
		<form class="flex flex-col gap-2 rounded-xl border border-emerald-600/60 bg-gray-900 p-3" onsubmit={saveExpiry}>
			<div class="text-base font-black text-emerald-300">⏳ Datum spotřeby</div>
			<div class="text-sm font-bold">{l?.name}</div>
			{#if l?.expiry}<div class="text-xs text-gray-400">Teď: <b class="text-white">{expiryText(l.expiry)}</b>{l.batch ? ` · šarže ${l.batch}` : ''}</div>{/if}
			<!-- svelte-ignore a11y_autofocus -->
			<input
				class="inp text-center font-mono text-2xl font-black"
				inputmode="numeric"
				autocomplete="off"
				placeholder="0327"
				autofocus
				bind:value={expiryInput}
			/>
			<div class="text-[11px] text-gray-400">
				<b>0327</b> = 03/2027 · <b>310327</b> = 31. 3. 2027 · nebo pípni štítek s datem (např. 03.2027/LOT…)
			</div>
			<input class="inp text-sm" autocomplete="off" placeholder="Šarže / LOT (nepovinné)" bind:value={batchInput} />
			{#if expiryErr}<div class="text-sm font-bold text-red-400">{expiryErr}</div>{/if}
			<button type="submit" class="btn bg-emerald-600 py-2.5 text-base font-black text-white">✔ Uložit</button>
			<div class="flex gap-1.5">
				<button
					type="button"
					class="btn flex-1 bg-gray-800 text-sm"
					onclick={() => {
						setExpiry(expiryCode, '-', null);
						expiryCode = '';
						ok();
					}}>Bez expirace</button
				>
				{#if l?.expiry}
					<button
						type="button"
						class="btn flex-1 bg-gray-800 text-sm text-red-300"
						onclick={() => {
							setExpiry(expiryCode, null, null);
							expiryCode = '';
						}}>Smazat</button
					>
				{/if}
				<button type="button" class="btn flex-1 bg-gray-800 text-sm text-gray-400" onclick={() => (expiryCode = '')}>Zrušit</button>
			</div>
		</form>
	</div>
{/if}

{#if missingOpen}
	{@const miss = lines.filter((x) => !x.expiry)}
	<div class="fixed inset-0 z-40 flex flex-col justify-end bg-black/80 p-2">
		<div class="flex max-h-[85dvh] flex-col gap-2 rounded-xl border border-amber-500/60 bg-gray-900 p-3">
			<div class="text-base font-black text-amber-300">⏳ U {miss.length} {miss.length === 1 ? 'položky' : 'položek'} chybí expirace</div>
			<div class="flex min-h-0 flex-col gap-1 overflow-y-auto">
				{#each miss as m (m.code)}
					<button
						type="button"
						class="flex items-center gap-2 rounded-lg bg-black/40 px-2.5 py-2 text-left"
						onclick={() => {
							missingOpen = false;
							openExpiry(m.code);
						}}
					>
						<span class="min-w-0 flex-1 text-xs font-bold">{m.name}</span>
						<span class="shrink-0 text-xs font-black text-emerald-300">zadat →</span>
					</button>
				{/each}
			</div>
			<div class="text-[11px] text-gray-400">Zboží, které expiraci nemá (šejkry, oblečení…), označ „Bez expirace“.</div>
			<button
				type="button"
				class="btn bg-gray-800 py-2 text-sm font-black"
				onclick={() => {
					missingOpen = false;
					openFinish();
				}}>Dokončit i bez nich</button
			>
			<button type="button" class="btn bg-gray-800 py-2 text-sm text-gray-400" onclick={() => (missingOpen = false)}>Zpět</button>
		</div>
	</div>
{/if}
