<script lang="ts">
	import ProductName from '$lib/components/ProductName.svelte';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';
	import { posKeybinds, matchPosAction } from '$lib/keybinds.svelte';
	import LearnModal from '$lib/components/LearnModal.svelte';
	import ProductFinder from '$lib/components/ProductFinder.svelte';
	import ProductCard from '$lib/components/ProductCard.svelte';

	type TierKey = 'moc' | 'silver' | 'gold' | 'plat' | 'nakup';
	type TierPrice = { with_vat: number; without_vat: number; label: string };
	type CartItem = {
		code: string;
		barcode: string;
		full_name: string;
		thumbnail: string | null;
		vat_rate: number;
		package_qty: number;
		stock_qty: number | null;
		qty: number;
		customPriceWithVat: number | null;
		tiers: Record<Exclude<TierKey, 'nakup'>, TierPrice> & { nakup?: TierPrice };
		// e-shop sale price (0 = none); optional because carts saved before this field don't have it
		action_price_vat?: number;
	};

	const TIER_CODE: Record<TierKey, string> = { moc: '', silver: 'S', gold: 'G', plat: 'P', nakup: 'N' };

	// Customer from the Pohoda address book (optional): goes into the order → výdejka → invoice
	type Customer = { id: number; name: string; ico: string | null; city: string | null };
	let customer = $state<Customer | null>(null);
	let showCustomer = $state(false);
	let customerQuery = $state('');
	let customerResults = $state<Customer[]>([]);
	let customerTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		if (!showCustomer) return;
		const q = customerQuery.trim();
		clearTimeout(customerTimer);
		customerTimer = setTimeout(async () => {
			try {
				customerResults = await (await fetch(`/api/partners?book=1&q=${encodeURIComponent(q)}`)).json();
			} catch {
				customerResults = [];
			}
		}, 150);
	});

	/** "Nákupka" level: products in the cart from before it existed get their purchase price now */
	async function ensureNakup() {
		for (const it of cart.filter((i) => !i.tiers.nakup)) {
			try {
				const d = await (await fetch(`/api/pos/price?code=${encodeURIComponent(it.code)}`)).json();
				if (d.ok && d.tiers?.nakup) it.tiers = d.tiers;
			} catch {}
		}
	}
	/** product without a purchase price on its card: at "Nákupka" it stays on MoC – shown on the line */
	const noCost = (i: CartItem) => tier === 'nakup' && i.customPriceWithVat === null && !(i.tiers.nakup && i.tiers.nakup.with_vat > 0);

	let tier = $state<TierKey>('moc');
	let cart = $state<CartItem[]>([]);
	let selectedCode = $state<string>('');
	let loading = $state(false);

	// Search / manual input
	let searchInputEl = $state<HTMLInputElement | null>(null);
	let query = $state('');
	// typed words (not a scanned EAN) open the product list with flavours folded into one row
	const searching = $derived(query.trim().length >= 2 && !/^\d{8,}$/.test(query.trim()));

	// Product window (tap a product in the cart): same card as in Informace, read-only
	/* eslint-disable @typescript-eslint/no-explicit-any */
	let infoCode = $state<string | null>(null);
	let infoData = $state<any>(null);
	let infoPrice = $state<any>(null);
	let infoLoading = $state(false);
	async function openInfo(item: CartItem) {
		infoCode = item.code;
		infoData = null;
		infoPrice = item;
		infoLoading = true;
		try {
			const [b, pr] = await Promise.all([
				fetch(`/api/barcodes/${encodeURIComponent(item.code)}`).then((r) => r.json()),
				fetch(`/api/pos/price?code=${encodeURIComponent(item.code)}`).then((r) => r.json())
			]);
			if (infoCode !== item.code) return;
			infoData = b.found ? b : null;
			if (pr.ok) infoPrice = pr;
		} catch {
			// keep what the cart already knows
		} finally {
			if (infoCode === item.code) infoLoading = false;
		}
	}
	const closeInfo = () => ((infoCode = null), (infoData = null));

	// Modals
	let menuItemCode = $state<string | null>(null);
	let showManualPriceInput = $state(false);
	let manualPriceDraft = $state<string>('');
	let qtyModalCode = $state<string | null>(null);
	let qtyDraft = $state<number>(1);
	let learningBarcode = $state('');
	let payModal = $state<'' | 'confirm' | 'choose' | 'cash' | 'card' | 'qr'>('');
	let cashGiven = $state<number | null>(null);
	let submittingOrder = $state(false);
	let lastOrderInfo = $state('');
	let clearArmed = $state(false);

	// Parked carts + persistence: the cart survives navigation, app restarts and screen-off
	type ParkedCart = { id: number; items: CartItem[]; tier: TierKey; savedAt: number; customer?: Customer | null };
	const STORE_KEY = 'wms_pos_carts_v1';
	let parked = $state<ParkedCart[]>([]);
	let restored = false;

	onMount(() => {
		try {
			const d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
			if (d) {
				cart = Array.isArray(d.cart) ? d.cart : [];
				tier = d.tier ?? 'moc';
				customer = d.customer ?? null;
				parked = Array.isArray(d.parked) ? d.parked : [];
				selectedCode = cart[0]?.code ?? '';
			}
		} catch {}
		restored = true;
	});

	$effect(() => {
		const snap = JSON.stringify({ cart, tier, parked, customer });
		if (!restored) return;
		try {
			localStorage.setItem(STORE_KEY, snap);
		} catch {}
	});

	const cartTotal = (items: CartItem[], t: TierKey) => items.reduce((s, i) => s + unitPrice(i, t) * i.qty, 0);
	const cartPcs = (items: CartItem[]) => items.reduce((s, i) => s + i.qty, 0);

	/** Puts the current cart aside (e.g. a customer walks in while I'm on another one) */
	function parkCart() {
		if (!cart.length) return;
		parked.push({ id: Date.now(), items: $state.snapshot(cart), tier, savedAt: Date.now(), customer: $state.snapshot(customer) });
		cart = [];
		selectedCode = '';
		tier = 'moc';
		customer = null;
		ok();
	}

	/** Opens a parked cart; the current one (if any) gets parked automatically */
	function openParked(id: number) {
		const idx = parked.findIndex((p) => p.id === id);
		if (idx < 0) return;
		const p = parked[idx];
		parked.splice(idx, 1);
		if (cart.length) parked.push({ id: Date.now(), items: $state.snapshot(cart), tier, savedAt: Date.now(), customer: $state.snapshot(customer) });
		cart = p.items;
		tier = p.tier;
		customer = p.customer ?? null;
		selectedCode = cart[0]?.code ?? '';
	}

	const menuItem = $derived(cart.find((i) => i.code === menuItemCode) ?? null);
	const activeItemCode = $derived(selectedCode || cart[0]?.code || '');

	function unitPrice(item: CartItem, t: TierKey = tier): number {
		if (item.customPriceWithVat !== null) return item.customPriceWithVat;
		return item.tiers[t]?.with_vat || item.tiers.moc.with_vat;
	}

	function unitPriceWithoutVat(item: CartItem, t: TierKey = tier): number {
		if (item.customPriceWithVat !== null) {
			return item.customPriceWithVat / (1 + item.vat_rate / 100);
		}
		return item.tiers[t]?.without_vat || item.tiers.moc.without_vat;
	}

	const totalMoc = $derived(cart.reduce((sum, i) => sum + i.tiers.moc.with_vat * i.qty, 0));
	const totalActive = $derived(cart.reduce((sum, i) => sum + unitPrice(i, tier) * i.qty, 0));
	const totalWithoutVat = $derived(cart.reduce((sum, i) => sum + unitPriceWithoutVat(i, tier) * i.qty, 0));
	const totalSaved = $derived(Math.max(0, totalMoc - totalActive));
	const savedPercent = $derived(totalMoc > 0 ? Math.round((totalSaved / totalMoc) * 100) : 0);
	const totalPcs = $derived(cart.reduce((sum, i) => sum + i.qty, 0));

	const fmt = (n: number) =>
		n.toLocaleString('cs-CZ', { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
	const fmtRound = (n: number) => Math.round(n).toLocaleString('cs-CZ');

	async function scanOrAdd(rawCode: string, forceAddQty?: number) {
		const code = rawCode.trim();
		if (!code) return;
		loading = true;
		query = '';
		searchInputEl?.blur();
		try {
			const res = await fetch(`/api/pos/price?code=${encodeURIComponent(code)}`);
			const data = await res.json();
			if (!data.ok) {
				buzz();
				if (data.unknownInMedusa && !data.knownInWms) {
					learningBarcode = code;
				} else {
					error(data.error || `Produkt nenalezen: ${code}`);
				}
				return;
			}

			const addQty = forceAddQty ?? data.scan_multiplier ?? 1;
			const existing = cart.find((i) => i.code === data.code);
			if (existing) {
				existing.qty += addQty;
			} else {
				cart.unshift({
					code: data.code,
					barcode: data.barcode,
					full_name: data.full_name,
					thumbnail: data.thumbnail,
					vat_rate: data.vat_rate,
					package_qty: data.package_qty,
					stock_qty: data.stock_qty,
					qty: addQty,
					customPriceWithVat: null,
					tiers: data.tiers,
					action_price_vat: Number(data.action_price_vat) || 0
				});
			}
			selectedCode = data.code;
			ok();
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		} finally {
			loading = false;
		}
	}

	function changeQty(code: string, delta: number) {
		const idx = cart.findIndex((i) => i.code === code);
		if (idx === -1) return;
		const next = cart[idx].qty + delta;
		if (next <= 0) {
			cart.splice(idx, 1);
			if (selectedCode === code) selectedCode = cart[0]?.code ?? '';
		} else {
			cart[idx].qty = next;
		}
	}

	function removeItem(code: string) {
		cart = cart.filter((i) => i.code !== code);
		if (menuItemCode === code) menuItemCode = null;
		if (selectedCode === code) selectedCode = cart[0]?.code ?? '';
	}

	function openItemMenu(item: CartItem) {
		selectedCode = item.code;
		menuItemCode = item.code;
		showManualPriceInput = item.customPriceWithVat !== null;
		manualPriceDraft = String(item.customPriceWithVat ?? unitPrice(item, tier));
	}

	function applyManualPrice(e: Event) {
		e.preventDefault();
		if (!menuItem) return;
		const val = parseFloat(String(manualPriceDraft).replace(',', '.'));
		if (Number.isFinite(val) && val >= 0) {
			menuItem.customPriceWithVat = Math.round(val * 100) / 100;
			menuItemCode = null;
			ok();
		}
	}

	const onAction = (item: CartItem) => !!item.action_price_vat && item.customPriceWithVat === item.action_price_vat;

	/** Uses the e-shop sale price for this line, or goes back to the normal price */
	function toggleActionPrice(item: CartItem) {
		if (!item.action_price_vat) return;
		item.customPriceWithVat = onAction(item) ? null : item.action_price_vat;
		ok();
	}

	function resetManualPrice() {
		if (!menuItem) return;
		menuItem.customPriceWithVat = null;
		showManualPriceInput = false;
		menuItemCode = null;
	}

	function openQtyModal(code: string) {
		const it = cart.find((i) => i.code === code);
		if (!it) return;
		selectedCode = code;
		qtyModalCode = code;
		qtyDraft = it.qty;
	}

	function saveQtyModal(e: Event) {
		e.preventDefault();
		const it = cart.find((i) => i.code === qtyModalCode);
		const n = Math.trunc(Number(qtyDraft));
		if (it) {
			if (n <= 0) removeItem(it.code);
			else it.qty = n;
		}
		qtyModalCode = null;
	}

	// QR payment (bank transfer matched on the Fio account by VS)
	type QrPay = {
		vs: string;
		amount: number;
		qrSvg: string;
		status: 'waiting' | 'paid' | 'cancelled' | 'manual';
		expired: boolean;
		bankError: string | null;
		checkedAt: string | null;
		/** seconds until Fio allows the next check, as of the last answer */
		nextCheckIn?: number;
	};
	let qrPay = $state<QrPay | null>(null);
	// "Zkontrolovat teď": runs at the first moment Fio allows it (it takes 1 request / 30 s)
	let qrCheckAt = $state<number | null>(null);
	let qrNextAt = $state<number | null>(null);
	let qrCheckTimer: ReturnType<typeof setTimeout> | undefined;
	let qrStarting = $state(false);
	let qrManualArmed = $state(false);
	let qrCheckoutStarted = false;
	let nowTick = $state(Date.now());
	let manualArmTimer: ReturnType<typeof setTimeout>;

	const qrIsPaid = $derived(qrPay?.status === 'paid' || qrPay?.status === 'manual');

	async function startQr(amount: number) {
		if (qrStarting) return;
		qrStarting = true;
		try {
			const r = await (
				await fetch('/api/pos/qr', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ amount, vs: sale?.vs ?? undefined })
				})
			).json();
			if (!r.ok) {
				error('QR platba: ' + (r.error || 'chyba'));
				return;
			}
			qrCheckoutStarted = false;
			qrManualArmed = false;
			qrPay = { vs: r.vs, amount: r.amount, qrSvg: r.qrSvg, status: 'waiting', expired: false, bankError: null, checkedAt: null };
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		} finally {
			qrStarting = false;
		}
	}

	async function pollQr(now = false) {
		const p = qrPay;
		if (!p || p.status !== 'waiting') return;
		try {
			const r = await (await fetch(`/api/pos/qr/${p.vs}${now ? '?now=1' : ''}`)).json();
			if (!r.ok || qrPay?.vs !== p.vs || qrPay.status !== 'waiting') return;
			qrPay.status = r.status;
			qrPay.expired = r.expired;
			qrPay.bankError = r.bankError;
			qrPay.checkedAt = r.checkedAt;
			qrNextAt = Date.now() + (r.nextCheckIn ?? 0) * 1000;
			if (r.status === 'paid') onQrPaid();
		} catch {}
	}

	function checkQrNow() {
		clearTimeout(qrCheckTimer);
		const wait = Math.max(0, (qrNextAt ?? 0) - Date.now());
		qrCheckAt = Date.now() + wait;
		qrCheckTimer = setTimeout(async () => {
			await pollQr(true);
			qrCheckAt = null;
		}, wait + 300);
	}

	function onQrPaid() {
		if (!qrPay || qrCheckoutStarted) return;
		qrCheckoutStarted = true;
		ok();
		paySale('qr');
	}

	async function qrAction(action: 'cancel' | 'manual') {
		const p = qrPay;
		if (!p) return;
		try {
			const r = await (
				await fetch(`/api/pos/qr/${p.vs}`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ action })
				})
			).json();
			if (!r.ok) {
				error(r.error || 'Chyba');
				return;
			}
			if (action === 'cancel' && r.status === 'cancelled') qrPay = null;
			else if (qrPay?.vs === p.vs) {
				qrPay.status = r.status;
				if (qrIsPaid) onQrPaid();
			}
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		}
	}

	function manualConfirmTap() {
		if (!qrManualArmed) {
			qrManualArmed = true;
			clearTimeout(manualArmTimer);
			manualArmTimer = setTimeout(() => (qrManualArmed = false), 4000);
			return;
		}
		qrManualArmed = false;
		qrAction('manual');
	}

	// Poll every 5 s while waiting (the server asks Fio at most every 31 s)
	$effect(() => {
		if (qrPay?.status !== 'waiting') return;
		const poll = setInterval(() => pollQr(), 5000);
		const tick = setInterval(() => (nowTick = Date.now()), 1000);
		return () => {
			clearInterval(poll);
			clearInterval(tick);
			clearTimeout(qrCheckTimer);
			qrCheckAt = null;
		};
	});

	// Sale in progress: the order exists (or is queued), waiting for the payment
	type PayMethod = 'cash' | 'card' | 'qr';
	type PendingSale = { id: number; orderNumber: string | null; vs: string | null; total: number; offline: boolean; method?: PayMethod };
	const PAY_LABEL: Record<PayMethod, string> = { cash: '💵 Hotově', card: '💳 Kartou', qr: '📱 QR platba' };
	let changingMethod = $state(false);
	const SALE_KEY = 'wms_pos_pending_sale_v1';
	let sale = $state<PendingSale | null>(null);
	let cancelArmed = $state(false);
	let cardArmed = $state(false);

	function saveSale() {
		try {
			if (sale) localStorage.setItem(SALE_KEY, JSON.stringify({ sale, cart: $state.snapshot(cart), tier }));
			else localStorage.removeItem(SALE_KEY);
		} catch {}
	}

	// Restore an unfinished payment after a reload / screen off
	$effect(() => {
		try {
			const raw = localStorage.getItem(SALE_KEY);
			if (!raw) return;
			const s = JSON.parse(raw);
			sale = s.sale;
			cart = s.cart;
			tier = s.tier;
			payModal = s.sale?.method ?? 'choose';
		} catch {}
	});

	/** Step 1: payment method chosen → order in Pohoda with that method, its number is the VS */
	async function createSale(method: PayMethod) {
		if (submittingOrder || cart.length === 0) return;
		submittingOrder = true;
		try {
			const r = await (
				await fetch('/api/pos/checkout', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						tier,
						paymentMethod: method,
						partnerId: customer?.id ?? null,
						items: cart.map((i) => ({
							code: i.code,
							name: i.full_name,
							qty: i.qty,
							unitPriceWithVat: unitPrice(i, tier),
							vatRate: i.vat_rate
						}))
					})
				})
			).json();
			if (!r.ok) {
				error('Chyba: ' + r.error);
				return;
			}
			sale = { id: r.saleId, orderNumber: r.orderNumber, vs: r.vs, total: Math.round(totalActive), offline: r.offline, method };
			saveSale();
			if (method === 'qr' && !r.vs) {
				// QR needs the order number; without Pohoda pick another method
				payModal = 'choose';
				error('Pohoda nepřipojena – QR platba teď nejde, vyber jinou platbu');
				return;
			}
			cashGiven = null;
			payModal = method;
			ok();
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		} finally {
			submittingOrder = false;
		}
	}

	/** Other payment method: the order is deleted in Pohoda and created again with the new method */
	async function changeMethod(method: PayMethod) {
		if (!sale || changingMethod || submittingOrder) return;
		if (sale.method === method && (sale.vs || method !== 'qr')) {
			cashGiven = null;
			payModal = method;
			return;
		}
		changingMethod = true;
		try {
			const r = await (
				await fetch(`/api/pos/sale/${sale.id}`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ action: 'method', method })
				})
			).json();
			if (!r.ok) {
				error(r.error || 'Platbu se nepodařilo změnit');
				return;
			}
			qrPay = null;
			sale = { ...sale, method, orderNumber: r.orderNumber, vs: r.vs, offline: r.offline };
			saveSale();
			if (method === 'qr' && !r.vs) {
				error('Pohoda nepřipojena – QR platba teď nejde, vyber jinou platbu');
				return;
			}
			if (r.changed && r.orderNumber) lastOrderInfo = `Platba změněna – nová objednávka ${r.orderNumber}`;
			cashGiven = null;
			payModal = method;
			ok();
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		} finally {
			changingMethod = false;
		}
	}

	// ---------- Card terminal (Comgate): amount + order number go to the terminal automatically
	type CardPay = { id: number; transId: string | null; status: string; reversed: boolean; price: number; error: string | null };
	let cg = $state<{ enabled: boolean; terminal?: string; error?: string } | null>(null);
	let cardPay = $state<CardPay | null>(null);
	let cardBusy = $state(false);
	let cardMsg = $state('');
	let cardPoll: ReturnType<typeof setTimeout> | undefined;
	const fmtKc = (n: number) => n.toLocaleString('cs-CZ', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

	// entering the card screen: is the terminal connected, and is a payment of this sale already running?
	$effect(() => {
		if (payModal !== 'card' || !sale) return;
		const saleId = sale.id;
		cardMsg = '';
		(async () => {
			try {
				const r = await (await fetch(`/api/comgate/status?saleId=${saleId}`)).json();
				if (sale?.id !== saleId) return;
				cg = { enabled: Boolean(r.enabled), terminal: r.terminal, error: r.error };
				if (r.payment) {
					cardPay = r.payment;
					watchCard();
				}
			} catch {
				cg = { enabled: false };
			}
		})();
		return () => clearTimeout(cardPoll);
	});

	async function sendToTerminal() {
		if (!sale || cardBusy) return;
		cardBusy = true;
		cardMsg = '';
		try {
			const r = await (
				await fetch('/api/comgate/payment', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ saleId: sale.id })
				})
			).json();
			if (!r.ok) {
				cardMsg = r.error;
				error(r.error);
				return;
			}
			cardPay = r.payment;
			watchCard();
		} catch (e) {
			cardMsg = 'Chyba spojení: ' + (e as Error).message;
			error(cardMsg);
		} finally {
			cardBusy = false;
		}
	}

	/** Asks for the result every 1.5 s until the customer has paid or the payment failed */
	function watchCard() {
		clearTimeout(cardPoll);
		const p = cardPay;
		if (!p) return;
		if (p.status === 'PAID' && !p.reversed) {
			cardMsg = '✔ Zaplaceno kartou';
			if (!submittingOrder) paySale('card');
			return;
		}
		if (p.status === 'CANCELLED' || p.status === 'FAILED' || p.reversed) {
			cardMsg = `Platba neproběhla${p.error ? ': ' + p.error : ''} – zkus to znovu nebo jinou platbu`;
			buzz();
			cardPay = null;
			return;
		}
		cardPoll = setTimeout(async () => {
			if (payModal !== 'card' || cardPay?.id !== p.id) return;
			try {
				const r = await (await fetch(`/api/comgate/payment/${p.id}`)).json();
				if (r.ok && cardPay?.id === p.id) cardPay = r.payment;
			} catch {
				// network hiccup: just ask again
			}
			if (cardPay?.id === p.id) watchCard();
		}, 1500);
	}

	/** Step 2: payment confirmed → výdejka in Pohoda */
	async function paySale(method: 'cash' | 'card' | 'qr') {
		if (!sale || submittingOrder) return;
		submittingOrder = true;
		try {
			const r = await (
				await fetch(`/api/pos/sale/${sale.id}`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ action: 'pay', method })
				})
			).json();
			if (!r.ok) {
				error('Chyba zápisu: ' + r.error);
				return;
			}
			lastOrderInfo = r.queued
				? `⏳ Zaplaceno – výdejka čeká ve frontě (Pohoda nepřipojena)`
				: `✔ Obj. ${r.orderNumber} · výdejka ${r.vydejkaNumber} zapsána do Pohody`;
			cart = [];
			selectedCode = '';
			tier = 'moc';
			customer = null;
			payModal = '';
			cashGiven = null;
			qrPay = null;
			cardPay = null;
			cardMsg = '';
			sale = null;
			saveSale();
			ok();
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		} finally {
			submittingOrder = false;
		}
	}

	/** Customer changed their mind: delete the unpaid order, back to the cart */
	async function cancelSale() {
		if (!sale || submittingOrder) return;
		if (!cancelArmed) {
			cancelArmed = true;
			setTimeout(() => (cancelArmed = false), 4000);
			return;
		}
		cancelArmed = false;
		submittingOrder = true;
		try {
			if (qrPay) await qrAction('cancel');
			const r = await (
				await fetch(`/api/pos/sale/${sale.id}`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ action: 'cancel' })
				})
			).json();
			if (!r.ok) {
				error(r.error);
				return;
			}
			sale = null;
			saveSale();
			qrPay = null;
			payModal = '';
			lastOrderInfo = 'Prodej zrušen, objednávka smazána';
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		} finally {
			submittingOrder = false;
		}
	}

	function handlePosKey(k: string) {
		if (k === '0' && cart.length === 0) {
			goto('/');
			return;
		}
		const action = matchPosAction(k);
		if (!action) {
			if (k === '0') {
				buzz();
				lastOrderInfo = '0 = zpět jen s prázdným košíkem – nejdřív prodej, odlož (⏸) nebo vyčisti (✕)';
			}
			return;
		}

		switch (action) {
			case 'tier_moc':
				tier = 'moc';
				break;
			case 'tier_silver':
				tier = 'silver';
				break;
			case 'tier_gold':
				tier = 'gold';
				break;
			case 'tier_plat':
				tier = 'plat';
				break;
			case 'tier_nakup':
				tier = 'nakup';
				ensureNakup();
				break;
			case 'qty_edit':
				if (activeItemCode) openQtyModal(activeItemCode);
				break;
			case 'qty_inc':
				if (activeItemCode) changeQty(activeItemCode, 1);
				break;
			case 'qty_dec':
				if (activeItemCode) changeQty(activeItemCode, -1);
				break;
			case 'item_menu': {
				const it = cart.find((i) => i.code === activeItemCode);
				if (it) openItemMenu(it);
				break;
			}
			case 'pay_cash':
			case 'pay_qr':
				if (cart.length > 0) payModal = 'confirm';
				break;
			case 'search_focus':
				searchInputEl?.focus();
				break;
		}
	}

	useBarcodeScanner({
		onScan: (c) => scanOrAdd(c),
		enabled: () => !menuItemCode && !qtyModalCode && !learningBarcode && !payModal && !infoCode,
		onKey: handlePosKey
	});
</script>

<div class="flex h-[calc(100dvh-var(--top-bar,0px))] flex-col bg-black">
	<!-- Parked carts -->
	{#if parked.length > 0 || cart.length > 0}
		<div class="flex items-center gap-1 overflow-x-auto border-b border-gray-800 bg-gray-950 px-2 py-1">
			{#if cart.length > 0}
				<button
					type="button"
					class="shrink-0 rounded-lg bg-amber-600 px-3 py-2 text-xs font-black text-black"
					title="Odložit košík a začít nový"
					onclick={parkCart}
				>
					⏸ Odložit
				</button>
			{/if}
			{#each parked as p, i (p.id)}
				<button
					type="button"
					class="shrink-0 rounded-lg bg-gray-800 px-3 py-2 text-xs font-bold text-gray-200"
					title="Otevřít odložený košík"
					onclick={() => openParked(p.id)}
				>
					🛒 {i + 1}: {cartPcs(p.items)} ks · {fmtRound(cartTotal(p.items, p.tier))} Kč
				</button>
			{/each}
		</div>
	{/if}

	<!-- Clean single-row top bar -->
	<div class="relative z-20 flex items-center gap-1.5 border-b border-gray-800 bg-gray-950 px-2 py-1.5">
		<a href="/" class="rounded-lg bg-gray-800 px-3.5 py-2 text-lg font-black">←</a>

		<form
			class="flex flex-1 gap-1"
			onsubmit={(e) => {
				e.preventDefault();
				if (query.trim()) scanOrAdd(query);
			}}
		>
			<input
				bind:this={searchInputEl}
				class="w-full rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-1 text-sm text-white placeholder-gray-500"
				placeholder="Pípni EAN / hledej…"
				bind:value={query}
			/>
			{#if query.trim()}
				<button type="submit" class="rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-bold" disabled={loading}>
					{loading ? '…' : 'OK'}
				</button>
			{/if}
		</form>

		<button
			type="button"
			class="rounded-lg px-2 py-1 text-xs font-bold {customer ? 'bg-sky-600 text-white' : 'bg-gray-800 text-gray-300'}"
			title="Zákazník z adresáře Pohody"
			onclick={() => ((customerQuery = ''), (showCustomer = true))}
		>
			👤
		</button>
		{#if cart.length > 0}
			<button
				type="button"
				class="rounded-lg px-3 py-2 text-sm font-bold {clearArmed ? 'bg-red-600 text-white' : 'bg-red-950 text-red-300'}"
				title="Vyčistit košík"
				onclick={() => {
					// tap twice (like everywhere else on the scanner)
					if (!clearArmed) {
						clearArmed = true;
						setTimeout(() => (clearArmed = false), 3500);
						return;
					}
					clearArmed = false;
					cart = [];
					selectedCode = '';
					tier = 'moc';
					customer = null;
				}}
			>
				{clearArmed ? 'Vyčistit? ✕' : '✕'}
			</button>
		{/if}

		{#if searching}
			<div class="absolute top-full right-2 left-2 z-30 mt-1 max-h-72 overflow-auto rounded-xl border border-gray-700 bg-gray-900 shadow-2xl">
				<ProductFinder query={query} showRecent={false} onpick={(p) => scanOrAdd(p.code)} />
			</div>
		{/if}
	</div>

	{#if customer}
		<div class="flex items-center gap-2 border-b border-gray-800 bg-sky-950/70 px-2 py-1 text-xs">
			<span class="min-w-0 flex-1 truncate font-bold text-sky-200">👤 {customer.name}{customer.ico ? ` · IČO ${customer.ico}` : ''}</span>
			<button type="button" class="rounded bg-gray-800 px-2 py-0.5 font-bold text-gray-300" onclick={() => (customer = null)}>✕</button>
		</div>
	{/if}
	{#if tier === 'nakup' && cart.length}
		<div class="border-b border-gray-800 bg-amber-950/70 px-2 py-1 text-xs font-bold text-amber-200">
			Ceník: {cart.find((i) => i.tiers.nakup)?.tiers.nakup?.label ?? 'Nákupka'} (s DPH)
		</div>
	{/if}

	<!-- Compact Cart List -->
	<div class="flex flex-1 flex-col gap-1 overflow-auto p-1.5">
		{#each cart as item (item.code)}
			{@const uPrice = unitPrice(item, tier)}
			{@const mocPrice = item.tiers.moc.with_vat}
			{@const lineTotal = uPrice * item.qty}
			{@const lineMoc = mocPrice * item.qty}
			{@const lineSaved = Math.max(0, lineMoc - lineTotal)}
			{@const isSelected = activeItemCode === item.code}
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="flex flex-col gap-1 rounded-lg border px-2 py-1.5 {isSelected
					? 'border-blue-500/60 bg-gray-900'
					: 'border-gray-800/80 bg-gray-900/60'}"
				onclick={() => ((selectedCode = item.code), openInfo(item))}
			>
				<!-- picture + whole name + flavour big (the whole width – to check it's the right product) -->
				<div class="flex items-start gap-1">
					<ProductName name={item.full_name} code={item.code} thumb={item.thumbnail} />
					<button
						type="button"
						class="rounded px-1.5 py-1 text-base leading-none text-gray-500 hover:bg-gray-800 hover:text-white"
						onclick={(e) => (e.stopPropagation(), openItemMenu(item))}
					>
						⋯
					</button>
				</div>
				<div class="flex items-center gap-1.5">
					<div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[10px] text-gray-400">
						<span class="font-mono">{item.code}</span>
						<span>· {fmt(uPrice)}/ks</span>
						{#if noCost(item)}
							<span class="rounded bg-red-600 px-1 font-bold text-white">⚠ nemá nákupku – MoC</span>
						{/if}
						{#if item.action_price_vat}
							<button
								type="button"
								class="rounded px-1 text-[10px] font-bold {onAction(item) ? 'bg-pink-600 text-white' : 'bg-pink-600/25 text-pink-300'}"
								onclick={(e) => (e.stopPropagation(), toggleActionPrice(item))}
							>
								{onAction(item) ? '✓ ' : ''}akce {fmt(item.action_price_vat)}
							</button>
						{/if}
						{#if item.package_qty > 1}
							<button
								type="button"
								class="rounded bg-amber-600/30 px-1 text-[10px] font-bold text-amber-300"
								onclick={(e) => (e.stopPropagation(), changeQty(item.code, item.package_qty))}
							>
								+{item.package_qty}
							</button>
						{/if}
					</div>

				<!-- Compact qty controls -->
				<div class="flex items-center gap-0.5">
					<button
						type="button"
						class="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-800 text-base font-black active:bg-gray-700"
						onclick={(e) => (e.stopPropagation(), changeQty(item.code, -1))}
					>
						−
					</button>
					<button
						type="button"
						class="min-w-9 rounded-lg bg-black/50 px-1 py-2 text-center text-sm font-black text-white"
						onclick={(e) => (e.stopPropagation(), openQtyModal(item.code))}
					>
						{item.qty}
					</button>
					<button
						type="button"
						class="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-800 text-base font-black active:bg-gray-700"
						onclick={(e) => (e.stopPropagation(), changeQty(item.code, 1))}
					>
						+
					</button>
				</div>

				<!-- Line total + savings -->
				<div class="min-w-14 text-right">
					<div class="text-sm font-black leading-tight text-white">{fmtRound(lineTotal)} Kč</div>
					{#if lineSaved > 0.5}
						<div class="text-[10px] font-bold leading-none text-emerald-400">−{fmtRound(lineSaved)}</div>
					{/if}
				</div>

				</div>
			</div>
		{:else}
			<div class="flex flex-1 flex-col items-center justify-center gap-2 text-center text-gray-500">
				{#if lastOrderInfo}
					<div class="rounded-lg bg-emerald-950/90 px-3 py-2 text-xs font-bold text-emerald-300 ring-1 ring-emerald-500/40">
						{lastOrderInfo}
					</div>
				{/if}
				<div class="text-sm font-bold text-gray-400">Pípni produkt do pokladny</div>
			</div>
		{/each}
	</div>

	<!-- Ultra-slim Bottom Bar (no visible tier buttons!) -->
	<div class="border-t border-gray-800 bg-gray-950 px-2 py-1.5">
		{#if cart.length > 0 && totalSaved > 0.5}
			<div class="mb-1 flex items-center justify-between rounded bg-emerald-950/90 px-2 py-0.5 text-xs ring-1 ring-emerald-500/40">
				<span class="text-emerald-300">Běžně <span class="line-through">{fmtRound(totalMoc)} Kč</span> · Ušetříte:</span>
				<span class="font-black text-emerald-400">−{fmtRound(totalSaved)} Kč ({savedPercent} %)</span>
			</div>
		{/if}

		<div class="flex items-center gap-1.5">
			<div class="min-w-0 flex-1">
				<div class="text-[10px] leading-none text-gray-400">
					{totalPcs} ks · bez DPH {fmtRound(totalWithoutVat)} Kč{TIER_CODE[tier] ? ` · ${TIER_CODE[tier]}` : ''}
				</div>
				<div class="text-2xl font-black leading-tight text-white">{fmtRound(totalActive)} Kč</div>
			</div>
			<button
				type="button"
				class="rounded-lg bg-emerald-600 px-5 py-2.5 text-base font-black text-white disabled:opacity-40"
				disabled={cart.length === 0}
				onclick={() => (payModal = 'confirm')}
			>
				Zaplatit
			</button>
		</div>
	</div>
</div>

<svelte:window
	onkeydown={(e) => {
		if (infoCode && (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Backspace')) {
			e.preventDefault();
			closeInfo();
		}
	}}
/>

<!-- Product window: tap a product in the cart -->
{#if infoCode}
	<div class="fixed inset-0 z-40 flex flex-col bg-black/90 p-2">
		<div class="flex min-h-0 flex-1 flex-col gap-1.5 overflow-auto">
			{#if infoData}
				<ProductCard info={infoData} priceInfo={infoPrice} priceLoading={infoLoading} />
				{#if infoData.barcodes?.length}
					<div class="text-xs font-bold text-gray-400">EANy produktu:</div>
					{#each infoData.barcodes as b (b.barcode)}
						<div class="flex items-center justify-between rounded-lg bg-gray-900 px-2.5 py-1.5 text-xs">
							<span class="font-mono font-bold text-white">{b.barcode}</span>
							<span class="text-gray-300">{b.multiplier} ks · {b.label ?? ''}</span>
						</div>
					{/each}
				{/if}
			{:else if infoLoading}
				<div class="flex flex-1 items-center justify-center text-sm text-gray-400">Načítám…</div>
			{:else}
				<div class="flex flex-1 items-center justify-center text-sm text-gray-400">Produkt se nepodařilo načíst</div>
			{/if}
		</div>
		<button type="button" class="btn mt-2 w-full bg-gray-700 py-3 text-base font-black" onclick={closeInfo}>
			Zavřít (Enter)
		</button>
	</div>
{/if}

<!-- 3-Dots Item Options Modal (discreet manual price override) -->
{#if menuItem}
	<div class="fixed inset-0 z-40 flex flex-col justify-end bg-black/80 p-2">
		<div class="flex max-h-[92dvh] flex-col gap-2 overflow-auto rounded-xl border border-gray-700 bg-gray-900 p-2.5">
			<div class="flex items-start justify-between gap-2">
				<div class="min-w-0">
					<div class="text-sm font-black break-words text-white">{menuItem.full_name}</div>
					<div class="text-[11px] text-gray-400">
						{menuItem.code} · EAN {menuItem.barcode} · DPH {menuItem.vat_rate} %
						{#if menuItem.stock_qty !== null}· sklad {menuItem.stock_qty} ks{/if}
					</div>
				</div>
				<button class="rounded bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={() => (menuItemCode = null)}>✕</button>
			</div>

			{#if menuItem.action_price_vat}
				<button
					type="button"
					class="rounded-lg py-2 text-xs font-black {onAction(menuItem) ? 'bg-gray-700 text-white' : 'bg-pink-600 text-white'}"
					onclick={() => {
						toggleActionPrice(menuItem);
						menuItemCode = null;
					}}
				>
					{onAction(menuItem)
						? `Vrátit běžnou cenu (${fmt(menuItem.tiers.moc.with_vat)} Kč)`
						: `Použít akční cenu e-shopu: ${fmt(menuItem.action_price_vat)} Kč (běžně ${fmt(menuItem.tiers.moc.with_vat)})`}
				</button>
			{/if}

			{#if !showManualPriceInput}
				<button
					type="button"
					class="rounded-lg border border-gray-700 bg-gray-800/60 py-2 text-xs font-semibold text-gray-300"
					onclick={() => (showManualPriceInput = true)}
				>
					⚙ Systémová výjimka / Individuální cena…
				</button>
			{:else}
				<form class="flex flex-col gap-1.5 rounded-lg border border-amber-500/40 bg-gray-950 p-2" onsubmit={applyManualPrice}>
					<div class="text-[11px] font-bold text-amber-300">
						Individuální cena za 1 ks s DPH (pouze tento doklad)
					</div>
					<div class="flex gap-1.5">
						<!-- svelte-ignore a11y_autofocus -->
						<input
							class="inp py-1.5 text-base"
							type="number"
							step="0.01"
							min="0"
							inputmode="decimal"
							bind:value={manualPriceDraft}
							autofocus
						/>
						<button type="submit" class="rounded-lg bg-amber-500 px-3 text-xs font-black text-black">Uložit</button>
					</div>
					<div class="grid grid-cols-4 gap-1">
						{#each [5, 10, 15, 20] as pct}
							<button
								type="button"
								class="rounded bg-gray-800 py-1 text-[11px] font-bold text-gray-300"
								onclick={() => (manualPriceDraft = String(Math.round(menuItem.tiers.moc.with_vat * (1 - pct / 100))))}
							>
								−{pct} %
							</button>
						{/each}
					</div>
					{#if menuItem.customPriceWithVat !== null}
						<button type="button" class="rounded bg-gray-800 py-1.5 text-xs text-gray-300" onclick={resetManualPrice}>
							Vrátit na výchozí cenu
						</button>
					{/if}
				</form>
			{/if}

			<button
				type="button"
				class="rounded-lg bg-red-800 py-2 text-xs font-bold text-white"
				onclick={() => removeItem(menuItem.code)}
			>
				Odstranit položku z košíku
			</button>
		</div>
	</div>
{/if}

<!-- Quantity Modal -->
{#if qtyModalCode}
	<form class="fixed inset-0 z-40 flex flex-col justify-center gap-2.5 bg-black/95 p-3" onsubmit={saveQtyModal}>
		<div class="text-sm font-bold">Zadej počet kusů:</div>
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

<!-- Step 1: confirm → creates the order in Pohoda -->
{#if showCustomer}
	<div class="fixed inset-0 z-50 flex flex-col gap-2 bg-gray-950 p-2.5">
		<div class="flex items-center justify-between gap-2">
			<h2 class="text-base font-black">👤 Zákazník</h2>
			<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-bold" onclick={() => (showCustomer = false)}>✕</button>
		</div>
		<!-- svelte-ignore a11y_autofocus -->
		<input
			class="w-full rounded-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-white"
			placeholder="Hledej firmu nebo IČO…"
			bind:value={customerQuery}
			autofocus
		/>
		<div class="flex flex-1 flex-col gap-1 overflow-auto">
			<button
				class="rounded-lg bg-gray-800 px-3 py-2 text-left text-sm font-bold text-gray-300"
				onclick={() => ((customer = null), (showCustomer = false))}>Koncový zákazník (bez firmy)</button
			>
			{#each customerResults as c (c.id)}
				<button
					class="rounded-lg px-3 py-2 text-left text-sm {customer?.id === c.id ? 'bg-sky-700 text-white' : 'bg-gray-900 text-gray-200'}"
					onclick={() => ((customer = { id: c.id, name: c.name, ico: c.ico, city: c.city }), (showCustomer = false), ok())}
				>
					<div class="font-bold">{c.name}</div>
					<div class="text-[11px] text-gray-400">{[c.ico ? `IČO ${c.ico}` : '', c.city ?? ''].filter(Boolean).join(' · ')}</div>
				</button>
			{:else}
				<div class="p-3 text-center text-sm text-gray-500">Nic nenalezeno. Adresář se stahuje z Pohody v Synchronizaci.</div>
			{/each}
		</div>
	</div>
{/if}

{#if payModal === 'confirm'}
	<div class="fixed inset-0 z-40 flex flex-col justify-between bg-gray-950 p-2.5">
		<div class="flex items-center justify-between">
			<h2 class="text-base font-black">Jak zákazník platí?</h2>
			<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-bold" onclick={() => (payModal = '')}>✕</button>
		</div>
		<div class="flex flex-col gap-2">
			<div class="rounded-xl bg-gray-900 p-3 text-center">
				<div class="text-xs text-gray-400">K úhradě</div>
				<div class="text-3xl font-black text-white">{fmtRound(Math.round(totalActive))} Kč</div>
				<div class="text-[11px] text-gray-400">{totalPcs} ks · {fmt(totalWithoutVat)} Kč bez DPH</div>
				<div class="mt-1 text-xs font-bold {customer ? 'text-sky-300' : 'text-gray-500'}">👤 {customer ? customer.name : 'Koncový zákazník'}</div>
				{#if cart.some(noCost)}
					<div class="mt-1 text-xs font-bold text-red-400">⚠ Některé produkty nemají nákupku – jsou za MoC</div>
				{/if}
			</div>
			<div class="max-h-60 overflow-auto rounded-xl border border-gray-800 bg-gray-900/60 p-2 text-xs text-gray-300">
				{#each cart as it}
					<div class="flex justify-between py-0.5">
						<span class="pr-2 break-words">{it.qty}× {it.full_name}</span>
						<span class="font-bold whitespace-nowrap">{fmtRound(unitPrice(it, tier) * it.qty)} Kč</span>
					</div>
				{/each}
			</div>
			<div class="text-center text-[11px] text-gray-400">Vyber platbu – v Pohodě se vytvoří objednávka s touto formou úhrady.</div>
		</div>
		<div class="flex flex-col gap-2">
			{#if submittingOrder}
				<div class="py-3 text-center text-base font-black text-amber-300">Vytvářím objednávku…</div>
			{:else}
				<button class="btn bg-emerald-600 py-3.5 text-lg font-black" onclick={() => createSale('cash')}>💵 Hotově</button>
				<button class="btn bg-indigo-600 py-3.5 text-lg font-black" onclick={() => createSale('card')}>💳 Kartou</button>
				<button class="btn bg-blue-600 py-3.5 text-lg font-black" onclick={() => createSale('qr')}>📱 QR platba</button>
			{/if}
			<button class="btn bg-gray-800 py-2.5" disabled={submittingOrder} onclick={() => (payModal = '')}>Zpět</button>
		</div>
	</div>
{/if}

<!-- Step 2: choose the payment method -->
{#if payModal === 'choose' && sale}
	<div class="fixed inset-0 z-40 flex flex-col justify-between bg-gray-950 p-2.5">
		<h2 class="text-base font-black">{sale.method ? 'Změnit způsob platby' : 'Jak zákazník platí?'}</h2>
		<div class="rounded-xl bg-gray-900 p-3 text-center">
			<div class="text-3xl font-black text-white">{fmtRound(sale.total)} Kč</div>
			{#if sale.orderNumber}
				<div class="mt-1 text-sm text-gray-300">Objednávka <b class="font-mono">{sale.orderNumber}</b></div>
				<div class="text-xs text-gray-400">VS <span class="font-mono">{sale.vs}</span></div>
			{:else}
				<div class="mt-1 text-xs font-bold text-amber-400">
					Pohoda nepřipojena – objednávka se vytvoří později. QR platba teď nejde.
				</div>
			{/if}
		</div>
		<div class="flex flex-col gap-2">
			{#if changingMethod}
				<div class="py-4 text-center text-base font-black text-amber-300">Měním platbu – nová objednávka…</div>
			{:else}
				{#each ['cash', 'card', 'qr'] as const as m (m)}
					<button
						class="btn py-4 text-lg font-black {m === 'cash' ? 'bg-emerald-600' : m === 'card' ? 'bg-indigo-600' : 'bg-blue-600'} {sale.method === m ? 'ring-4 ring-white' : ''}"
						onclick={() => changeMethod(m)}
					>
						{PAY_LABEL[m]}{sale.method === m ? ' (teď)' : ''}
					</button>
				{/each}
				{#if sale.method && sale.orderNumber}
					<div class="text-center text-[11px] text-gray-400">
						Jiná platba smaže objednávku {sale.orderNumber} a vytvoří novou (nové číslo = nový VS).
					</div>
				{/if}
			{/if}
		</div>
		<button class="btn py-2.5 text-sm font-bold {cancelArmed ? 'bg-red-600' : 'bg-gray-800 text-red-300'}" disabled={submittingOrder} onclick={cancelSale}>
			{cancelArmed ? 'Opravdu zrušit? Ťukni znovu' : 'Zrušit prodej (smaže objednávku)'}
		</button>
	</div>
{/if}

<!-- Card: the order number goes into the terminal -->
{#if payModal === 'card' && sale}
	{@const live = cardPay && (cardPay.status === 'PENDING' || cardPay.status === 'STARTING' || cardPay.status === 'PAID')}
	<div class="fixed inset-0 z-40 flex flex-col justify-between bg-gray-950 p-2.5">
		<div class="flex items-center justify-between">
			<h2 class="text-base font-black">💳 Platba kartou</h2>
			{#if !live}
				<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={() => (payModal = 'choose')}>← Jiná platba</button>
			{/if}
		</div>
		<div class="flex flex-col gap-3 text-center">
			<div class="rounded-xl bg-gray-900 p-3">
				<div class="text-xs text-gray-400">Částka</div>
				<div class="text-4xl font-black text-white">
					{cg?.enabled ? `${fmtKc(cardPay ? cardPay.price / 100 : sale.total)} Kč` : `${fmtRound(sale.total)} Kč`}
				</div>
				{#if sale.vs}<div class="mt-1 font-mono text-sm text-gray-400">obj. {sale.vs}</div>{/if}
			</div>
			{#if cg?.enabled}
				{#if live}
					<div class="rounded-xl bg-indigo-950 p-4 ring-1 ring-indigo-500/50">
						<div class="text-2xl font-black text-indigo-200">{cardPay?.status === 'PAID' ? '✔ Zaplaceno' : '⏳ Zákazník platí na terminálu…'}</div>
						<div class="mt-1 text-xs text-indigo-300/80">
							{cardPay?.status === 'PAID' ? 'Zapisuji výdejku…' : 'Částka a číslo objednávky jsou v terminálu. Zrušit jde jen na terminálu.'}
						</div>
					</div>
				{:else if cg.terminal && cg.terminal !== 'ONLINE'}
					<div class="rounded-xl bg-amber-950/60 p-2 text-xs font-bold text-amber-300">
						⚠ Terminál hlásí: {cg.terminal === 'BUSY' ? 'zaneprázdněn' : cg.terminal === 'OFFLINE' ? 'nepřipojen' : cg.terminal}{cg.error ? ` – ${cg.error}` : ''}
					</div>
				{/if}
				{#if cardMsg}
					<div class="rounded-xl p-2 text-sm font-bold {cardMsg.startsWith('✔') ? 'bg-emerald-900/60 text-emerald-200' : 'bg-red-900/60 text-red-200'}">{cardMsg}</div>
				{/if}
			{:else if sale.vs}
				<div class="rounded-xl bg-gray-900 p-3">
					<div class="text-xs text-gray-400">Do terminálu zadej číslo</div>
					<div class="font-mono text-4xl font-black tracking-wider text-white">{sale.vs}</div>
				</div>
			{/if}
		</div>
		<div class="flex flex-col gap-1.5">
			{#if cardPay?.status === 'PAID' && !cardPay.reversed && !submittingOrder}
				<!-- paid, but writing the výdejka failed (e.g. Pohoda down): try again, the money is already in -->
				<button class="btn bg-emerald-600 py-4 text-lg font-black" onclick={() => paySale('card')}>Dokončit prodej (zapsat výdejku)</button>
			{/if}
			{#if cg?.enabled && !live}
				<button class="btn bg-indigo-600 py-4 text-lg font-black" disabled={cardBusy || submittingOrder} onclick={sendToTerminal}>
					{cardBusy ? 'Posílám na terminál…' : '💳 Poslat na terminál'}
				</button>
			{/if}
			{#if !live}
				<button
					class="btn {cg?.enabled ? 'bg-gray-800 py-2 text-xs' : 'py-4 text-lg font-black'} {cardArmed ? 'bg-amber-600' : cg?.enabled ? '' : 'bg-indigo-600'}"
					disabled={submittingOrder}
					onclick={() => {
						if (!cardArmed) {
							cardArmed = true;
							setTimeout(() => (cardArmed = false), 4000);
							return;
						}
						cardArmed = false;
						paySale('card');
					}}
				>
					{submittingOrder
						? 'Zapisuji…'
						: cardArmed
							? 'Terminál schválil? Ťukni znovu'
							: cg?.enabled
								? 'Zaplaceno ručně na terminálu (bez propojení)'
								: '✔ Zaplaceno kartou'}
				</button>
			{/if}
		</div>
	</div>
{/if}

<!-- Cash Payment Modal -->
{#if payModal === 'cash'}
	{@const toPay = Math.round(totalActive)}
	{@const change = (cashGiven ?? toPay) - toPay}
	<div class="fixed inset-0 z-40 flex flex-col justify-between bg-gray-950 p-2.5">
		<div class="flex items-center justify-between">
			<h2 class="text-base font-black">💵 Platba hotově</h2>
			<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={() => (payModal = 'choose')}>← Jiná platba</button>
		</div>

		<div class="flex flex-col gap-2">
			<div class="rounded-xl bg-gray-900 p-2.5 text-center">
				<div class="text-xs text-gray-400">K úhradě</div>
				<div class="text-3xl font-black text-white">{fmtRound(toPay)} Kč</div>
				{#if totalSaved > 0.5}
					<div class="text-xs font-bold text-emerald-400">
						Ušetřeno oproti běžné ceně: {fmtRound(totalSaved)} Kč ({savedPercent} %)
					</div>
				{/if}
			</div>

			<div class="grid grid-cols-3 gap-1">
				<button class="rounded-lg bg-gray-800 py-2 text-sm font-bold" onclick={() => (cashGiven = toPay)}>Přesně</button>
				{#each [200, 500, 1000, 2000, 5000] as note}
					<button class="rounded-lg bg-gray-800 py-2 text-sm font-bold" onclick={() => (cashGiven = note)}>{note}</button>
				{/each}
			</div>
			<input
				class="inp py-1.5 text-center text-xl font-black"
				type="number"
				placeholder="Přijato Kč…"
				inputmode="numeric"
				bind:value={cashGiven}
			/>

			<div class="rounded-xl p-2 text-center {change >= 0 ? 'bg-emerald-900/60' : 'bg-red-900/60'}">
				<div class="text-xs text-gray-300">{change >= 0 ? 'Vrátit zákazníkovi:' : 'Chybí:'}</div>
				<div class="text-2xl font-black">{fmtRound(Math.abs(change))} Kč</div>
			</div>
		</div>

		<button class="btn bg-emerald-600 py-3 text-base font-black" disabled={submittingOrder} onclick={() => paySale('cash')}>
			{submittingOrder ? 'Zapisuji do Pohody…' : '✔ Přijato hotově'}
		</button>
	</div>
{/if}

<!-- QR / Card Payment Modal -->
{#if payModal === 'qr'}
	{@const toPay = Math.round(totalActive)}
	<div class="fixed inset-0 z-40 flex flex-col justify-between bg-gray-950 p-2.5">
		<div class="flex items-center justify-between">
			<h2 class="text-base font-black">📱 QR platba{sale?.orderNumber ? ` · obj. ${sale.orderNumber}` : ''}</h2>
			<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={() => (payModal = 'choose')}>← Jiná platba</button>
		</div>

		<div class="flex flex-col gap-2 text-center">
			<div class="rounded-xl bg-gray-900 p-3">
				<div class="text-xs text-gray-400">K úhradě</div>
				<div class="text-3xl font-black text-white">{fmtRound(toPay)} Kč</div>
				<div class="text-[11px] text-gray-400">{fmt(totalWithoutVat)} Kč bez DPH</div>
				{#if totalSaved > 0.5}
					<div class="mt-2 rounded bg-emerald-950 p-1.5 text-xs font-black text-emerald-400">
						Ušetřeno oproti běžné ceně: {fmtRound(totalSaved)} Kč (−{savedPercent} %)
					</div>
				{/if}
			</div>

			<div class="max-h-48 overflow-auto rounded-xl border border-gray-800 bg-gray-900/60 p-2 text-left text-xs text-gray-300">
				{#each cart as it}
					<div class="flex justify-between py-0.5">
						<span class="pr-2 break-words">{it.qty}× {it.full_name}</span>
						<span class="font-bold whitespace-nowrap">{fmtRound(unitPrice(it, tier) * it.qty)} Kč</span>
					</div>
				{/each}
			</div>
		</div>

		<button class="btn bg-blue-600 py-3 text-base font-black" disabled={qrStarting} onclick={() => startQr(toPay)}>
			{qrStarting ? 'Připravuji QR…' : 'Zobrazit QR k platbě'}
		</button>
	</div>
{/if}

<!-- QR code overlay: waits for the bank transfer -->
{#if qrPay}
	{@const ago = qrPay.checkedAt ? Math.max(0, Math.round((nowTick - new Date(qrPay.checkedAt).getTime()) / 1000)) : null}
	<div class="fixed inset-0 z-50 flex flex-col gap-2 overflow-auto bg-white p-2.5 text-black">
		{#if qrIsPaid}
			<div class="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl bg-emerald-600 p-4 text-center text-white">
				<div class="text-6xl">✔</div>
				<div class="text-3xl font-black">Zaplaceno</div>
				<div class="text-lg font-bold">{fmt(qrPay.amount)} Kč · VS {qrPay.vs}</div>
				{#if qrPay.status === 'manual'}<div class="text-xs">potvrzeno ručně</div>{/if}
				{#if submittingOrder}
					<div class="text-sm font-bold">Zapisuji do Pohody…</div>
				{:else}
					<button class="btn w-full bg-white text-emerald-700" onclick={() => paySale('qr')}>Zapsat prodej znovu</button>
				{/if}
			</div>
		{:else}
			<div class="qr mx-auto aspect-square w-full max-w-[min(100%,60dvh)]">{@html qrPay.qrSvg}</div>
			<div class="text-center">
				<div class="text-4xl font-black tabular-nums">{fmt(qrPay.amount)} Kč</div>
				<div class="font-mono text-lg font-bold">VS {qrPay.vs}</div>
			</div>
			{#if qrPay.expired}
				<div class="rounded-lg bg-amber-100 p-2 text-center text-sm font-bold text-amber-900">
					Kontrola banky ukončena (20 min). Potvrď platbu ručně, nebo zruš.
				</div>
			{:else}
				<div class="flex items-center justify-center gap-2 text-lg font-black">
					<span class="spinner"></span> Čekám na platbu…
				</div>
				<div class="text-center text-[11px] text-gray-600">
					Potvrzení z banky může trvat až ~1 min.
					{#if ago !== null}Banka zkontrolována před {ago} s.{/if}
					{#if qrPay.bankError}<span class="text-red-700">{qrPay.bankError}</span>{/if}
				</div>
			{/if}
			<div class="mt-auto flex flex-col gap-1.5">
				{#if !qrPay.expired}
					{@const waitS = qrCheckAt !== null ? Math.max(0, Math.ceil((qrCheckAt - nowTick) / 1000)) : null}
					{@const nextS = qrNextAt !== null ? Math.max(0, Math.ceil((qrNextAt - nowTick) / 1000)) : null}
					<button class="btn bg-blue-600 py-3 text-base font-black text-white" disabled={qrCheckAt !== null} onclick={checkQrNow}>
						{#if waitS !== null}
							{waitS > 0 ? `Zkontroluji za ${waitS} s (limit banky)…` : 'Kontroluji banku…'}
						{:else}
							🔄 Zkontrolovat platbu teď{nextS ? ` · banka dovolí za ${nextS} s` : ''}
						{/if}
					</button>
				{/if}
				<button
					class="btn py-3 text-base font-black text-white {qrManualArmed ? 'bg-amber-600' : 'bg-gray-700'}"
					onclick={manualConfirmTap}
				>
					{qrManualArmed ? 'Opravdu zaplaceno? Klepni znovu' : 'Zaplaceno – potvrdit ručně'}
				</button>
				<button class="btn bg-red-700 py-2.5 text-white" onclick={() => qrAction('cancel')}>Zrušit</button>
			</div>
		{/if}
	</div>
{/if}

<style>
	.qr :global(svg) {
		width: 100%;
		height: 100%;
	}
	.spinner {
		width: 1.1rem;
		height: 1.1rem;
		border: 3px solid #d1d5db;
		border-top-color: #111;
		border-radius: 9999px;
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>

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
