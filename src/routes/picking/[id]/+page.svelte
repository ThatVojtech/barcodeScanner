<script lang="ts">
	import { extraKind, extraPrice } from '$lib/orderExtras';
	import OrderCardPay from '$lib/components/OrderCardPay.svelte';
	import ProductFinder from '$lib/components/ProductFinder.svelte';
	import CustomerContact from '$lib/components/CustomerContact.svelte';
	import OrderShipping from '$lib/components/OrderShipping.svelte';
	import { carrierOf } from '$lib/carrier';
	import { payState } from '$lib/payState';
	import LabelPrint from '$lib/components/LabelPrint.svelte';
	import DeliveryDetail from '$lib/components/DeliveryDetail.svelte';
	import { goto } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';
	import LearnModal from '$lib/components/LearnModal.svelte';
	import ProductLocations from '$lib/components/ProductLocations.svelte';
	import { parseLocation } from '$lib/warehouse/layout';
	import { askIfNoLocation } from '$lib/askLocation.svelte';
	import { scanQueue } from '$lib/scanQueue';
	import { page } from '$app/state';
	import Icon from '$lib/ui/Icon.svelte';
	import { PAY_UI } from '$lib/ui/pay';

	let { data } = $props();
	// svelte-ignore state_referenced_locally
	let order = $state(data.order);
	// paid by card at the counter (Comgate terminal)
	let cardOpen = $state(false);
	let cardPaid = $state(data.cardPaid);
	let learning = $state('');
	let lastCode = $state('');
	let countPrompt = $state(false);
	let countValue = $state<number | null>(null);
	let busy = $state(false);
	let lastMsg = $state('');
	/** the line that took the last scan / tap – outlined and scrolled into view */
	let lastItemId = $state<number | null>(null);
	$effect(() => {
		if (lastItemId !== null) document.getElementById(`it-${lastItemId}`)?.scrollIntoView({ block: 'nearest' });
	});
	// opened from "Hotové objednávky" → 0 goes back there (only paths of the picking list are accepted)
	const backHref = $derived.by(() => {
		const b = page.url.searchParams.get('back') ?? '';
		return /^\/picking\?[\w=&%.-]*$/.test(b) ? b : '/picking';
	});

	// Context menu (⋯) & swap state per order item
	let menuItemId = $state<number | null>(null);
	let swapItemId = $state<number | null>(null);
	let swapQuery = $state('');

	const activeItems = $derived(order.items.filter((i) => !i.removed));
	const removedItems = $derived(order.items.filter((i) => i.removed));
	const candidates = $derived(activeItems.map((i) => i.product));
	const done = $derived(
		activeItems.length > 0 && activeItems.every((i) => i.pickedQty >= i.requestedQty)
	);
	const locked = $derived(order.status === 'SYNCED_TO_POHODA');
	// lines not picked in full (customer gets fewer pieces)
	const short = $derived(activeItems.filter((i) => i.pickedQty < i.requestedQty));
	const anyPicked = $derived(activeItems.some((i) => i.pickedQty > 0));
	// progress strip
	const reqTotal = $derived(activeItems.reduce((s, i) => s + i.requestedQty, 0));
	const pickedTotal = $derived(activeItems.reduce((s, i) => s + Math.min(i.pickedQty, i.requestedQty), 0));
	const linesDone = $derived(activeItems.filter((i) => i.pickedQty >= i.requestedQty).length);
	const lastItem = $derived(lastItemId === null ? null : (activeItems.find((i) => i.id === lastItemId) ?? null));
	const pu = $derived(PAY_UI[payState(order).kind]);
	let shortConfirm = $state(false);
	let contactOpen = $state(false);
	let shipOpen = $state(false);
	let labelsOpen = $state(false);
	let printOpen = $state(false);
	let trackOpen = $state(false);
	const carrier = $derived(carrierOf((order.extraLines ?? []).map((l) => l.text)));
	const pay = $derived(payState(order));
	let shipCount = $state(data.shipmentCount);

	// Positions: shown on each line; a product without one asks "Kde je zboží?" right after its scan
	// svelte-ignore state_referenced_locally
	let locMap = $state<Record<number, { location: string; unit: 'kus' | 'krabice' }[]>>(data.locations);
	let locOpen = $state<{ product: { id: number; code: string; name: string }; unit: 'kus' | 'krabice' } | null>(null);
	function openLoc(product: { id: number; code: string; name: string }, unit: 'kus' | 'krabice' = 'kus') {
		locOpen = { product, unit };
	}

	async function post(body: object) {
		busy = true;
		try {
			const r = await (
				await fetch(`/api/picking/${order.id}/scan`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(body)
				})
			).json();
			if (r.order) order = r.order;
			return r;
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
			return null;
		} finally {
			busy = false;
		}
	}

	async function scan(code: string, count = 1) {
		if (parseLocation(code)) {
			buzz();
			lastMsg = `To je QR pozice ${parseLocation(code)} – pozici produktu změníš tlačítkem pozice u položky`;
			return;
		}
		// If swap mode is open for an item, scanning a barcode swaps that item automatically!
		if (swapItemId !== null) {
			await swapByBarcode(swapItemId, code);
			return;
		}
		const r = await post({ barcode: code, count });
		if (!r) return;
		if (r.ok) {
			if (queue.waiting > 1) lastMsg = `ukládám další pípnutí (${queue.waiting - 1})…`;
			ok();
			lastCode = code;
			lastMsg = r.message;
			const it = r.productId ? order.items.find((i) => i.productId === r.productId) : null;
			lastItemId = it?.id ?? null;
			if (it)
				askIfNoLocation(it.product, r.multiplier ?? 1, {
					known: locMap[it.productId] ?? [],
					onchange: (p) => (locMap = { ...locMap, [it.productId]: p })
				});
		} else if (r.unknown) {
			buzz();
			learning = code;
		} else error(r.message);
	}

	async function fillWholeLine(itemId: number, productName: string, requestedQty: number) {
		if (busy || locked) return;
		const r = await post({ fillItemId: itemId });
		if (r?.ok) {
			ok();
			menuItemId = null;
			lastMsg = `Odškrtnuto vše (${requestedQty} ks) · ${productName}`;
			lastItemId = itemId;
		}
	}

	async function removeLine(itemId: number, productName: string) {
		if (busy || locked) return;
		const r = await post({ removeItemId: itemId });
		if (r?.ok) {
			ok();
			menuItemId = null;
			swapItemId = null;
			lastMsg = `Vyřazeno z objednávky: ${productName}`;
		}
	}

	async function restoreLine(itemId: number, productName: string) {
		if (busy || locked) return;
		const r = await post({ restoreItemId: itemId });
		if (r?.ok) {
			ok();
			lastMsg = `Vráceno do objednávky: ${productName}`;
			lastItemId = itemId;
		}
	}

	async function revertSwapLine(itemId: number) {
		if (busy || locked) return;
		const r = await post({ revertSwapItemId: itemId });
		if (r?.ok) {
			ok();
			menuItemId = null;
			swapItemId = null;
			lastMsg = r.message || 'Vrácen původní produkt';
		}
	}

	function toggleMenu(itemId: number) {
		if (menuItemId === itemId) {
			menuItemId = null;
			swapItemId = null;
		} else {
			menuItemId = itemId;
			swapItemId = null;
			swapQuery = '';
		}
	}

	// Set the picked count by hand (e.g. only 2 of 3 in stock)
	let qtyItem = $state<{ id: number; name: string; requested: number } | null>(null);
	let qtyValue = $state<number | null>(null);
	function openQty(it: { id: number; pickedQty: number; requestedQty: number; product: { name: string } }) {
		if (locked) return;
		qtyItem = { id: it.id, name: it.product.name, requested: it.requestedQty };
		qtyValue = it.pickedQty;
	}
	async function saveQty(n: number) {
		const item = qtyItem;
		if (!item || busy) return;
		qtyItem = null;
		const r = await post({ qtyItemId: item.id, qty: n });
		if (!r) return;
		if (r.ok) {
			ok();
			lastMsg = `${item.name}: ${r.message}`;
			lastItemId = item.id;
			menuItemId = null;
		} else error(r.message);
	}

	function openSwapMode(itemId: number) {
		swapItemId = swapItemId === itemId ? null : itemId;
		swapQuery = '';
	}

	async function swapByProduct(itemId: number, newProductId: number) {
		if (busy || locked) return;
		const r = await post({ swapItemId: itemId, newProductId });
		if (!r) return;
		if (r.ok) {
			ok();
			lastMsg = r.message;
			swapItemId = null;
			menuItemId = null;
		} else {
			error(r.message);
		}
	}

	async function swapByBarcode(itemId: number, barcode: string) {
		if (busy || locked) return;
		const r = await post({ swapItemId: itemId, barcode });
		if (!r) return;
		if (r.ok) {
			ok();
			lastMsg = r.message;
			swapItemId = null;
			menuItemId = null;
		} else if (r.unknown) {
			error(`Neznámý EAN (${barcode}) – vyhledej produkt podle názvu nebo kódu níže.`);
		} else {
			error(r.message);
		}
	}

	async function submitCount(e: Event) {
		e.preventDefault();
		const n = Math.trunc(Number(countValue));
		countPrompt = false;
		countValue = null;
		if (n > 1 && lastCode) await scan(lastCode, n - 1);
	}

	// "Dokončit": one dialog – missing pieces (if any), the výdejka's currency, then the výdejka is made right away
	let cur = $state<'CZK' | 'EUR'>('CZK');
	let curWhy = $state('');
	let curSuggested = $state<'CZK' | 'EUR'>('CZK');
	let finishResult = $state<{ vydejka?: string; warnings?: string[]; queued?: boolean; error?: string } | null>(null);
	// not paid yet (B2C): Dokončit needs an explicit "yes, I know" – unless it was paid by card here
	let unpaidOk = $state(false);
	const unpaidBlock = $derived(pay.kind === 'unpaid' && !cardPaid);
	async function openFinish() {
		finishResult = null;
		unpaidOk = false;
		shortConfirm = true;
		try {
			const r = await (await fetch(`/api/picking/${order.id}/complete`)).json();
			if (r.ok) {
				curSuggested = r.suggested;
				cur = r.chosen === 'EUR' || r.chosen === 'CZK' ? r.chosen : r.suggested;
				curWhy = r.why;
			}
		} catch {}
	}
	async function complete() {
		busy = true;
		try {
			const r = await (
				await fetch(`/api/picking/${order.id}/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ currency: cur, unpaidOk: unpaidOk || !!cardPaid }) })
			).json();
			if (!r.ok) return error(r.error);
			finishResult = r;
			if (r.vydejka && !r.warnings?.length) {
				ok();
				setTimeout(() => goto('/picking'), 1500);
			} else buzz();
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		} finally {
			busy = false;
		}
	}

	const modalOpen = () => !!learning || countPrompt || cardOpen || !!qtyItem || shortConfirm || contactOpen || shipOpen || !!locOpen || labelsOpen || printOpen || trackOpen;
	// quick scans on slow Wi-Fi wait in line instead of being lost
	const queue = scanQueue((c) => scan(c), {
		wait: () => busy || modalOpen(),
		onQueued: (n) => (lastMsg = `ukládám pípnutí… (${n} čeká)`)
	});
	useBarcodeScanner({
		onScan: (c) => {
			if (locked) return;
			if (!queue.push(c)) error('Moc pípnutí najednou – počkej, až se uloží, a pípni znovu');
		},
		enabled: () => !modalOpen(),
		onKey: (k) => {
			if (swapItemId !== null) return;
			if (k === '*' && lastCode) countPrompt = true;
			else if (k === '0') goto(backHref);
			// the four big buttons under the header
			else if (k === '1') printOpen = true;
			else if (k === '2') trackOpen = true;
			else if (k === '3') contactOpen = true;
			else if (k === '4' && data.cardEnabled) cardOpen = true;
		}
	});
	// print sheet (opened by 1): 0 closes it
	useBarcodeScanner({
		onScan: () => {},
		enabled: () => printOpen && !labelsOpen && !shipOpen,
		onKey: (k) => {
			if (k === '0' || k === 'Escape') printOpen = false;
		}
	});
	// quantity window: the number keys pick the count, 0 = back
	useBarcodeScanner({
		onScan: () => {},
		enabled: () => !!qtyItem,
		onKey: (k) => {
			if (!qtyItem) return;
			if (k === '0' || k === 'Escape') qtyItem = null;
			else if (/^[1-9]$/.test(k) && Number(k) <= qtyItem.requested && qtyItem.requested <= 12) saveQty(Number(k));
		}
	});
	async function resetLine(it: { id: number; requestedQty: number; product: { name: string } }) {
		if (busy || locked) return;
		const r = await post({ resetItemId: it.id });
		if (r?.ok) {
			ok();
			menuItemId = null;
			lastMsg = `Vynulováno (0/${it.requestedQty}) · ${it.product.name}`;
			lastItemId = it.id;
		} else if (r) error(r.message);
	}
</script>

<div class="ui screen">
	<header class="hdr">
		<a href={backHref} class="back" aria-label="Zpět"><Icon name="back" /><span class="kc">0</span></a>
		<div class="tt">
			<h1>{order.orderNumber}</h1>
			<div class="sub"><Icon name="user" /><span>{order.customerName}</span></div>
		</div>
		<span class="chip t-{pu.tone}" class:solid={pu.solid}><Icon name={pu.icon} />{pay.label}</span>
	</header>

	<!-- everything under the header scrolls; the progress strip sticks, the bottom bar stays -->
	<div class="scroll">
		{#if order.customerIco || order.extraLines?.length || pay.kind === 'unpaid' || pay.kind === 'unknown'}
			<div class="facts">
				{#if pay.kind === 'unpaid' || pay.kind === 'unknown'}
					<div class="banner solid {pay.kind === 'unpaid' ? 't-danger' : 't-warn'}">
						<Icon name={pu.icon} />
						<div>
							<b>{pay.kind === 'unpaid' ? 'NEZAPLACENO – zatím nebalit' : 'Platba neověřená'}</b>
							{order.paymentType ?? ''}{pay.kind === 'unpaid' ? ' · až přijde platba, do 5 min se to v seznamu objednávek změní na zelené' : ' · zkontroluj v Shoptetu'}
						</div>
					</div>
				{/if}
				{#if order.customerIco}
					<div class="chips"><span class="chip t-info">IČO {order.customerIco}</span></div>
				{/if}
				{#each order.extraLines ?? [] as l (l.id)}
					{@const kind = extraKind(l)}
					<div class="meta" style:color={kind === 'delivery' ? 'var(--ink2)' : undefined}>
						<Icon name={kind === 'delivery' ? 'truck' : kind === 'payment' ? 'card' : 'tag'} /><span>{l.text}{extraPrice(l)}</span>
					</div>
				{/each}
			</div>
		{/if}

		<!-- big buttons (keys 1–4): each opens its own choices -->
		<div class="acts">
			<button type="button" class="atile t-acc" onclick={() => (printOpen = true)}>
				<span class="kc sm">1</span><Icon name="print" /><b>Tisk</b>
				<span>{shipCount ? 'štítek ✓' : carrier.kind === 'pickup' ? 'popisky' : 'štítek · popisky'}</span>
			</button>
			<button type="button" class="atile {carrier.kind === 'packeta' ? 't-danger' : carrier.kind === 'gls' ? 't-info' : ''}" onclick={() => (trackOpen = true)}>
				<span class="kc sm">2</span><Icon name={carrier.kind === 'packeta' ? 'box' : carrier.kind === 'pickup' ? 'store' : 'truck'} /><b>Zásilka</b>
				<span>{carrier.kind === 'packeta' ? 'Zásilkovna' : carrier.kind === 'gls' ? 'GLS' : carrier.kind === 'pickup' ? 'osobní odběr' : 'kde je?'}</span>
			</button>
			<button type="button" class="atile" onclick={() => (contactOpen = true)}>
				<span class="kc sm">3</span><Icon name="user" /><b>Zákazník</b>
				<span>kontakt</span>
			</button>
			{#if data.cardEnabled}
				<button type="button" class="atile {cardPaid ? 't-ok' : 't-info'}" onclick={() => (cardOpen = true)}>
					<span class="kc sm">4</span><Icon name="card" /><b>Platba</b>
					<span>{cardPaid ? `zaplaceno ${cardPaid.amount} Kč` : 'kartou'}</span>
				</button>
			{/if}
		</div>

		<div class="stick">
			{#if lastMsg}
				<div class="msg"><span>{lastMsg}</span>{#if lastItem}<b>{lastItem.pickedQty}/{lastItem.requestedQty}</b>{/if}</div>
			{/if}
			{#if activeItems.length}
				<div class="pbar"><i style="width: {reqTotal ? Math.round((pickedTotal / reqTotal) * 100) : 0}%"></i></div>
				<div class="pline">
					<span><b>{pickedTotal}/{reqTotal}</b> ks · hotovo {linesDone} z {activeItems.length} pol.</span>
					{#if lastCode && !locked}<span class="keyhint"><span class="kc sm">*</span>zadat počet</span>{/if}
				</div>
			{/if}
		</div>

		<div class="list">
			{#each activeItems as it (it.id)}
				{@const full = it.pickedQty >= it.requestedQty}
				{@const menuOpen = menuItemId === it.id}
				{@const swapOpen = swapItemId === it.id}
				<div id="it-{it.id}" class="irow {full ? 'is-full' : it.pickedQty > 0 ? 'is-part' : ''}" class:is-last={lastItemId === it.id}>
					<!-- the counter is the "change the count" button -->
					<button type="button" class="qty" title="Změnit počet" disabled={locked} onclick={() => openQty(it)}>
						{#if full}<Icon name="check" />{/if}
						<b>{it.pickedQty}/{it.requestedQty}</b>
						<span>ks</span>
					</button>
					<div class="bd">
						<div class="nm">{it.product.name}</div>
						{#if it.originalProduct}
							<div class="swapnote">Záměna za: <s>{it.originalProduct.code} – {it.originalProduct.name}</s></div>
						{/if}
						<div class="ft">
							<span class="code">{it.product.code}</span>
							<button type="button" class="loc" class:none={!locMap[it.productId]?.length} title="Pozice produktu" onclick={() => openLoc(it.product)}>
								<Icon name="pin" />{locMap[it.productId]?.length ? locMap[it.productId].map((l) => l.location).join(' · ') : 'pozice?'}
							</button>
							<span class="sp"></span>
							{#if !locked}
								{#if !full}
									<button type="button" class="btn sm tone t-ok" title="Zakliknout celý počet jako vychystaný" onclick={() => fillWholeLine(it.id, it.product.name, it.requestedQty)}>
										<Icon name="check" />Vše
									</button>
								{/if}
								<button
									type="button"
									class="btn sm icon {menuOpen ? 'tone t-acc' : 'quiet'}"
									title="Možnosti položky (zaměnit / odstranit)"
									aria-label="Možnosti položky (zaměnit / odstranit)"
									onclick={() => toggleMenu(it.id)}
								>
									<Icon name="dots" />
								</button>
							{/if}
						</div>
					</div>

					<!-- options of the line (⋯) -->
					{#if menuOpen && !locked}
						<div class="menu">
							<button type="button" class="btn sm {swapOpen ? 'primary' : 'tone t-acc'}" onclick={() => openSwapMode(it.id)}>
								<Icon name="swap" /><span>Zaměnit produkt</span>
							</button>
							<button type="button" class="btn sm tone t-danger" onclick={() => removeLine(it.id, it.product.name)}>
								<Icon name="trash" /><span>Odstranit</span>
							</button>
							{#if it.originalProduct}
								<button type="button" class="btn sm wide" onclick={() => revertSwapLine(it.id)}>
									<Icon name="undo" /><span>Původní ({it.originalProduct.code})</span>
								</button>
							{/if}
							<button type="button" class="btn sm" class:wide={it.pickedQty <= 0} onclick={() => openQty(it)}>
								<Icon name="edit" /><span>Počet ({it.pickedQty}/{it.requestedQty})</span>
							</button>
							{#if it.pickedQty > 0}
								<button type="button" class="btn sm quiet" onclick={() => resetLine(it)}>
									<Icon name="reset" /><span>Vynulovat (0/{it.requestedQty})</span>
								</button>
							{/if}

							<!-- swap: scan the new product's barcode OR find it by name / code -->
							{#if swapOpen}
								<div class="wide swap">
									<div class="swaphead">
										<Icon name="scan" /><span>Pípni EAN nového produktu NEBO vyhledej:</span>
										<button type="button" class="btn sm icon quiet" aria-label="Zavřít záměnu" onclick={() => (swapItemId = null)}><Icon name="close" /></button>
									</div>
									<label class="field" style="flex: none">
										<Icon name="search" />
										<input placeholder="Název, kód nebo EAN náhrady" aria-label="Hledat název, kód nebo EAN náhradního produktu" bind:value={swapQuery} />
									</label>
									<div class="max-h-72 overflow-auto rounded-lg">
										<ProductFinder query={swapQuery} showRecent={false} barcodes onpick={(p) => swapByProduct(it.id, p.id)} />
									</div>
								</div>
							{/if}
						</div>
					{/if}
				</div>
			{/each}

			<!-- removed lines (deleted from the order in Pohoda) -->
			{#if removedItems.length > 0}
				<div class="cap t-danger">Vyřazeno z objednávky (v Pohodě se smaže):</div>
				{#each removedItems as rm (rm.id)}
					<div class="irow is-removed">
						<div class="bd">
							<div class="nm">{(rm.originalProduct ?? rm.product).name}</div>
							<div class="ft">
								<span class="code">{(rm.originalProduct ?? rm.product).code} · {rm.requestedQty} ks · vyřazeno</span>
								<span class="sp"></span>
								{#if !locked}
									<button type="button" class="btn sm quiet" onclick={() => restoreLine(rm.id, (rm.originalProduct ?? rm.product).name)}>
										<Icon name="undo" />Vrátit
									</button>
								{/if}
							</div>
						</div>
					</div>
				{/each}
			{/if}
		</div>
	</div>

	{#if done && !locked}
		<div class="abar">
			<button type="button" class="btn primary grow" disabled={busy} onclick={openFinish}><Icon name="check" />Dokončit → výdejka</button>
		</div>
	{:else if anyPicked && !locked}
		<div class="abar">
			<button type="button" class="btn tone t-warn grow" disabled={busy} onclick={openFinish}><Icon name="check" />Dokončit s chybějícími kusy ({short.length})</button>
		</div>
	{:else if locked}
		<div class="abar"><div class="note">Odesláno do Pohody · {order.pohodaNote}</div></div>
	{:else if activeItems.length}
		<!-- nothing scanned yet: say what the next step is -->
		<div class="abar">
			<div class="guide"><Icon name="scan" /><span><b>Pípni zboží</b>zbývá {reqTotal - pickedTotal} ks</span></div>
		</div>
	{/if}
</div>

{#if countPrompt}
	<div class="ui">
		<form class="dlg" style="justify-content: center" onsubmit={submitCount}>
			<h2>Kolik balení celkem?</h2>
			<p>kód {lastCode}, 1 už započteno</p>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="numinp" type="number" min="1" inputmode="numeric" bind:value={countValue} autofocus onkeydown={(e) => e.key === 'Escape' && (countPrompt = false)} />
			<button class="btn primary">OK</button>
			<button type="button" class="btn quiet" onclick={() => (countPrompt = false)}>Zrušit</button>
		</form>
	</div>
{/if}

{#if printOpen}
	<div class="ui">
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="scrim" onclick={() => (printOpen = false)}>
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div class="sheet" onclick={(e) => e.stopPropagation()}>
				<h2>Tisk · {order.orderNumber}</h2>
				{#if unpaidBlock}
					<div class="banner solid t-danger"><Icon name="ban" /><div><b>NEZAPLACENO</b>štítek dopravce zatím nedělej, počkej na platbu</div></div>
				{/if}
				{#if carrier.kind === 'pickup'}
					<div class="opt plain"><span class="ico"><Icon name="store" /></span><span class="tx"><b>Osobní odběr</b><span>štítek dopravce se netiskne</span></span></div>
				{:else if data.glsEnabled || data.packetaEnabled}
					<button
						type="button"
						class="opt {shipCount ? 't-ok' : carrier.kind === 'packeta' ? 't-danger' : carrier.kind === 'gls' ? 't-info' : ''}"
						onclick={() => {
							printOpen = false;
							shipOpen = true;
						}}
					>
						<span class="ico"><Icon name={carrier.kind === 'packeta' ? 'box' : 'truck'} /></span>
						<span class="tx">
							<b>{carrier.kind === 'packeta' ? 'Štítek Zásilkovna' : carrier.kind === 'gls' ? 'Štítek GLS' : 'Štítek dopravce'}</b>
							<span>{shipCount ? '✓ hotový – vytisknout znovu / zrušit' : 'vytvořit zásilku a vytisknout'}</span>
						</span>
						<Icon name="chev" />
					</button>
				{/if}
				<button
					type="button"
					class="opt {data.labelCount || data.labelCountSk ? 't-warn' : ''}"
					onclick={() => {
						printOpen = false;
						labelsOpen = true;
					}}
				>
					<span class="ico"><Icon name="tag" /></span>
					<span class="tx">
						<b>Popisky CZ / SK</b>
						<span>{data.labelCount || data.labelCountSk ? `popisek má: CZ ${data.labelCount} · SK ${data.labelCountSk} produktů` : 'vybrat / přiřadit popisek'}</span>
					</span>
					<Icon name="chev" />
				</button>
				<button type="button" class="btn quiet" onclick={() => (printOpen = false)}>Zavřít</button>
			</div>
		</div>
	</div>
{/if}
{#if trackOpen}
	<DeliveryDetail order={order.orderNumber} onclose={() => (trackOpen = false)} />
{/if}
{#if labelsOpen}
	<LabelPrint orderId={order.id} orderNumber={order.orderNumber} onclose={() => (labelsOpen = false)} />
{/if}
{#if shipOpen}
	<OrderShipping orderId={order.id} onclose={() => (shipOpen = false)} onchange={(n) => (shipCount = n)} />
{/if}

{#if contactOpen}
	<CustomerContact orderId={order.id} onclose={() => (contactOpen = false)} />
{/if}

{#if shortConfirm}
	<div class="ui">
		<div class="dlg">
			{#if finishResult}
				{#if finishResult.vydejka}
					<span style="color: var(--ok)"><Icon name="check" size={56} stroke={2.2} /></span>
					<h2>Výdejka {finishResult.vydejka} je v Pohodě</h2>
					<p>{order.orderNumber} · {cur}</p>
					{#each finishResult.warnings ?? [] as w (w)}<div class="banner t-warn"><Icon name="warn" /><div>{w}</div></div>{/each}
				{:else}
					<span style="color: var(--warn)"><Icon name="hourglass" size={56} /></span>
					<h2>Dokončeno, výdejka zatím nevznikla</h2>
					<div class="banner t-warn"><Icon name="warn" /><div>{finishResult.error}</div></div>
					<p>Objednávka čeká ve frontě na Synchronizaci – odtud se výdejka pošle znovu.</p>
				{/if}
				<div class="end"><button type="button" class="btn primary" onclick={() => goto('/picking')}>OK – zpět na objednávky</button></div>
			{:else}
				<h2>{short.length ? 'Dokončit s chybějícími kusy?' : 'Dokončit a vytvořit výdejku?'}</h2>
				{#if short.length}
					<p>Zákazník dostane jen to, co je vychystané. Tyhle položky nebudou kompletní:</p>
					<div class="shortlist">
						{#each short as it (it.id)}
							<div class="banner t-warn">
								<div>
									<b style="color: var(--ink)">{it.product.name}</b>
									{it.pickedQty === 0 ? 'nevydá se vůbec' : `vydá se ${it.pickedQty} z ${it.requestedQty} ks`} · chybí {it.requestedQty - it.pickedQty} ks
								</div>
							</div>
						{/each}
					</div>
					<p>
						Výdejka vydá jen vychystané kusy a tyto řádky se v Pohodě označí jako vyřízené – chybějící kusy se později nedodávají.
						{#if short.some((i) => i.pickedQty === 0)}Řádky s 0 ks zůstanou v Pohodě otevřené; když je zákazník nechce, dej u nich ⋯ → Odstranit.{/if}
					</p>
				{/if}
				<div class="end">
					<div class="cap" style="margin: 0 2px">Měna výdejky</div>
					<div class="seg" role="tablist" aria-label="Měna výdejky">
						{#each ['CZK', 'EUR'] as const as c (c)}
							<button type="button" role="tab" aria-selected={cur === c} onclick={() => (cur = c)}>{c}</button>
						{/each}
					</div>
					<p style:color={cur !== curSuggested ? 'var(--warn)' : undefined} style:font-weight={cur !== curSuggested ? 600 : undefined}>
						{cur !== curSuggested ? `Navrženo ${curSuggested} (${curWhy})` : `Navrženo: ${curWhy}`}{cur === 'EUR' ? ' · ceny v eurech, kurz ČNB dne' : ''}
					</p>
					{#if unpaidBlock}
						<button type="button" class="confirm" aria-pressed={unpaidOk} onclick={() => (unpaidOk = !unpaidOk)}>
							<span class="box"><Icon name="check" /></span>
							<span><b>Objednávka je NEZAPLACENÁ – přesto ji opravdu chci dokončit</b>Zapíše se do historie, kdo to potvrdil.</span>
						</button>
					{/if}
					<button type="button" class="btn {short.length ? 'tone t-warn' : 'primary'}" disabled={busy || (unpaidBlock && !unpaidOk)} onclick={complete}>
						{#if busy}Vytvářím výdejku…{:else}<Icon name="check" />Dokončit a vytvořit výdejku{/if}
					</button>
					<button type="button" class="btn quiet" disabled={busy} onclick={() => (shortConfirm = false)}>Zpět</button>
				</div>
			{/if}
		</div>
	</div>
{/if}

{#if qtyItem}
	{@const item = qtyItem}
	<div class="ui">
		<div class="dlg" style="justify-content: center">
			<p style="font-size: 16px; color: var(--ink2)">{item.name}</p>
			<h2>Kolik kusů je vychystáno? <span style="color: var(--mut)">(objednáno {item.requested})</span></h2>
			{#if item.requested <= 12}
				<div class="keys">
					{#each Array.from({ length: item.requested + 1 }, (_, i) => i) as n (n)}
						<button
							type="button"
							class="btn {n === item.requested ? 'tone t-ok' : n === 0 ? 'quiet' : ''}"
							style:box-shadow={n === qtyValue ? '0 0 0 2px var(--acc)' : undefined}
							onclick={() => saveQty(n)}>{n}</button
						>
					{/each}
				</div>
				<div class="keyhint"><span class="kc sm">1</span>–<span class="kc sm">9</span>počet z klávesnice · <span class="kc sm">0</span>zpět</div>
			{:else}
				<form
					style="display: flex; gap: 8px"
					onsubmit={(e) => {
						e.preventDefault();
						saveQty(Number(qtyValue) || 0);
					}}
				>
					<!-- svelte-ignore a11y_autofocus -->
					<input class="numinp" type="number" min="0" max={item.requested} inputmode="numeric" bind:value={qtyValue} autofocus />
					<button class="btn primary" style="height: 64px; padding: 0 22px">OK</button>
				</form>
			{/if}
			<p>Méně než objednáno = do výdejky půjde jen tolik kusů. Objednávku pak dokončíš tlačítkem „Dokončit s chybějícími kusy“.</p>
			<button type="button" class="btn quiet" onclick={() => (qtyItem = null)}>Zrušit</button>
		</div>
	</div>
{/if}

{#if cardOpen}
	<OrderCardPay
		orderId={order.id}
		onclose={() => (cardOpen = false)}
		onpaid={(p) => (cardPaid = { amount: p.price / 100, transId: p.transId })}
	/>
{/if}

{#if locOpen}
	{#key locOpen.product.id}
		<ProductLocations
			product={locOpen.product}
			unit={locOpen.unit}
			onclose={() => (locOpen = null)}
			onchange={(p) => locOpen && (locMap = { ...locMap, [locOpen.product.id]: p.map((x) => ({ location: x.location, unit: x.unit })) })}
		/>
	{/key}
{/if}

{#if learning}
	<LearnModal
		code={learning}
		{candidates}
		oncancel={() => (learning = '')}
		onsaved={() => {
			const c = learning;
			learning = '';
			scan(c);
		}}
	/>
{/if}
