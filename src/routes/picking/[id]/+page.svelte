<script lang="ts">
	import { extraIcon, extraKind, extraPrice } from '$lib/orderExtras';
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
			lastMsg = `To je QR pozice ${parseLocation(code)} – pozici produktu změníš přes 📍 u položky`;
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
			if (queue.waiting > 1) lastMsg = `⏳ ukládám další pípnutí (${queue.waiting - 1})…`;
			ok();
			lastCode = code;
			lastMsg = r.message;
			const it = r.productId ? order.items.find((i) => i.productId === r.productId) : null;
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
			lastMsg = `✔ Odškrtnuto vše (${requestedQty} ks) · ${productName}`;
		}
	}

	async function removeLine(itemId: number, productName: string) {
		if (busy || locked) return;
		const r = await post({ removeItemId: itemId });
		if (r?.ok) {
			ok();
			menuItemId = null;
			swapItemId = null;
			lastMsg = `🗑 Vyřazeno z objednávky: ${productName}`;
		}
	}

	async function restoreLine(itemId: number, productName: string) {
		if (busy || locked) return;
		const r = await post({ restoreItemId: itemId });
		if (r?.ok) {
			ok();
			lastMsg = `↶ Vráceno do objednávky: ${productName}`;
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
		onQueued: (n) => (lastMsg = `⏳ ukládám pípnutí… (${n} čeká)`)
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
			else if (k === '0') goto('/picking');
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
			lastMsg = `↺ Vynulováno (0/${it.requestedQty}) · ${it.product.name}`;
		} else if (r) error(r.message);
	}
</script>

<div class="flex flex-1 flex-col gap-1.5 p-2">
	<div class="flex items-center gap-2 border-b border-gray-800 pb-1.5">
		<a href="/picking" class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black">←</a>
		<div class="min-w-0 flex-1">
			<div class="flex items-center gap-1.5">
				<span class="text-base font-black">{order.orderNumber}</span>
				{#if order.customerIco}
					<span class="rounded bg-blue-950 px-1.5 py-0.5 font-mono text-[10px] font-bold text-blue-300">
						IČO {order.customerIco}
					</span>
				{/if}
				<span class="rounded px-1.5 py-0.5 text-[10px] font-black {pay.tone}">{pay.icon} {pay.label}</span>
			</div>
			<div class="truncate text-xs text-gray-300">👤 {order.customerName}</div>
			{#if order.extraLines?.length}
				<div class="mt-0.5 flex flex-wrap gap-1">
					{#each order.extraLines as l (l.id)}
						<span
							class="rounded px-1.5 py-0.5 text-[11px] font-bold {extraKind(l) === 'delivery'
								? 'bg-sky-900/70 text-sky-200'
								: 'bg-gray-800 text-gray-300'}">{extraIcon(l)} {l.text}{extraPrice(l)}</span
						>
					{/each}
				</div>
			{/if}
		</div>
	</div>

	{#if pay.kind === 'unpaid' || pay.kind === 'unknown'}
		<div class="rounded-xl px-3 py-2.5 text-center {pay.kind === 'unpaid' ? 'bg-red-600 text-white' : 'bg-amber-600 text-black'}">
			<div class="text-lg font-black">{pay.icon} {pay.kind === 'unpaid' ? 'NEZAPLACENO – zatím nebalit' : 'Platba neověřená'}</div>
			<div class="text-xs font-bold opacity-90">{order.paymentType ?? ''}{pay.kind === 'unpaid' ? ' · až přijde platba, do 5 min se to v seznamu objednávek změní na zelené' : ' · zkontroluj v Shoptetu'}</div>
		</div>
	{/if}
	<!-- big buttons: each opens its own choices -->
	<div class="grid gap-1.5 {data.cardEnabled ? 'grid-cols-4' : 'grid-cols-3'}">
		<button class="flex flex-col items-center justify-center rounded-xl bg-violet-700 px-1 py-2 active:scale-95" onclick={() => (printOpen = true)}>
			<span class="text-2xl leading-none">🖨</span>
			<span class="text-sm font-black">Tisk</span>
			<span class="text-[10px] leading-tight text-violet-200">{shipCount ? 'štítek ✔' : carrier.kind === 'pickup' ? 'popisky' : 'štítek · popisky'}</span>
		</button>
		<button
			class="flex flex-col items-center justify-center rounded-xl px-1 py-2 active:scale-95 {carrier.kind === 'packeta' ? 'bg-red-700' : carrier.kind === 'gls' ? 'bg-sky-700' : 'bg-gray-700'}"
			onclick={() => (trackOpen = true)}
		>
			<span class="text-2xl leading-none">{carrier.kind === 'packeta' ? '📦' : carrier.kind === 'pickup' ? '🏪' : '🚚'}</span>
			<span class="text-sm font-black">Zásilka</span>
			<span class="max-w-full truncate text-[10px] leading-tight text-white/80"
				>{carrier.kind === 'packeta' ? 'Zásilkovna' : carrier.kind === 'gls' ? 'GLS' : carrier.kind === 'pickup' ? 'osobní odběr' : 'kde je?'}</span
			>
		</button>
		<button class="flex flex-col items-center justify-center rounded-xl bg-gray-700 px-1 py-2 active:scale-95" onclick={() => (contactOpen = true)}>
			<span class="text-2xl leading-none">👤</span>
			<span class="text-sm font-black">Zákazník</span>
			<span class="text-[10px] leading-tight text-gray-300">kontakt</span>
		</button>
		{#if data.cardEnabled}
			<button class="flex flex-col items-center justify-center rounded-xl px-1 py-2 active:scale-95 {cardPaid ? 'bg-emerald-800' : 'bg-indigo-700'}" onclick={() => (cardOpen = true)}>
				<span class="text-2xl leading-none">💳</span>
				<span class="text-sm font-black">Platba</span>
				<span class="text-[10px] leading-tight text-white/80">{cardPaid ? `zaplaceno ${cardPaid.amount} Kč` : 'kartou'}</span>
			</button>
		{/if}
	</div>

	{#if lastMsg}
		<div class="rounded bg-gray-900 px-2 py-1 text-xs text-emerald-300">
			{lastMsg} <span class="text-gray-500">· [*] = zadat počet</span>
		</div>
	{/if}

	<div class="flex flex-1 flex-col gap-1.5 overflow-auto">
		{#each activeItems as it (it.id)}
			{@const full = it.pickedQty >= it.requestedQty}
			{@const menuOpen = menuItemId === it.id}
			{@const swapOpen = swapItemId === it.id}
			<div
				class="flex flex-col rounded-xl {full
					? 'bg-emerald-900/80 ring-1 ring-emerald-500/50'
					: it.pickedQty > 0
						? 'bg-amber-900/70'
						: 'bg-gray-900'}"
			>
				<!-- Main item row -->
				<div class="flex items-center gap-1.5 p-2">
					<div class="min-w-0 flex-1">
						<div class="text-xs font-bold leading-snug text-white">{it.product.name}</div>
						<div class="flex flex-wrap items-center gap-1.5 text-[10px] text-gray-300">
							<span class="font-mono font-semibold">{it.product.code}</span>
							<button
								type="button"
								class="rounded px-1.5 py-0.5 font-mono font-black {locMap[it.productId]?.length ? 'bg-teal-800 text-teal-100' : 'bg-gray-800 text-gray-400'}"
								onclick={() => openLoc(it.product)}
								>📍 {locMap[it.productId]?.length ? locMap[it.productId].map((l) => l.location).join(' · ') : '?'}</button
							>
							{#if it.originalProduct}
								<span class="rounded bg-amber-500/20 px-1.5 py-0.5 font-semibold text-amber-300">
									🔄 Záměna za: <span class="line-through">{it.originalProduct.code} – {it.originalProduct.name}</span>
								</span>
							{/if}
						</div>
					</div>

					<button
						type="button"
						class="rounded-lg px-2 py-2 text-lg font-black whitespace-nowrap {locked ? '' : 'bg-black/30 active:bg-black/60'}"
						title="Změnit počet"
						disabled={locked}
						onclick={() => openQty(it)}
					>
						{it.pickedQty}/{it.requestedQty}
					</button>

					{#if !locked}
						{#if !full}
							<button
								type="button"
								class="rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-black text-white active:scale-95"
								title="Zakliknout celý počet jako vychystaný"
								onclick={() => fillWholeLine(it.id, it.product.name, it.requestedQty)}
							>
								✔ Vše
							</button>
						{/if}
						<button
							type="button"
							class="rounded-lg px-3.5 py-2 text-xl leading-none font-black transition {menuOpen
								? 'bg-amber-500 text-black'
								: 'bg-black/40 text-gray-300'}"
							title="Možnosti položky (zaměnit / odstranit)"
							onclick={() => toggleMenu(it.id)}
						>
							⋯
						</button>
					{/if}
				</div>

				<!-- Expandable context menu under the item (3 dots) -->
				{#if menuOpen && !locked}
					<div class="flex flex-col gap-1.5 border-t border-white/10 bg-black/50 p-2 rounded-b-xl">
						<div class="flex flex-wrap gap-1.5">
							<button
								type="button"
								class="flex flex-1 items-center justify-center gap-1 rounded-lg px-3 py-3 text-sm font-bold transition {swapOpen
									? 'bg-amber-500 text-black'
									: 'bg-blue-700 text-white'}"
								onclick={() => openSwapMode(it.id)}
							>
								🔄 Zaměnit produkt
							</button>

							<button
								type="button"
								class="flex items-center justify-center gap-1 rounded-lg bg-rose-700 px-3 py-3 text-sm font-bold text-white"
								onclick={() => removeLine(it.id, it.product.name)}
							>
								🗑 Odstranit
							</button>

							{#if it.originalProduct}
								<button
									type="button"
									class="rounded-lg bg-gray-700 px-3 py-3 text-sm font-bold text-gray-200"
									onclick={() => revertSwapLine(it.id)}
								>
									↶ Původní ({it.originalProduct.code})
								</button>
							{/if}

							<button
								type="button"
								class="rounded-lg bg-gray-700 px-3 py-3 text-sm font-bold text-white"
								onclick={() => openQty(it)}
							>
								✎ Počet ({it.pickedQty}/{it.requestedQty})
							</button>

							{#if it.pickedQty > 0}
								<button
									type="button"
									class="rounded-lg bg-gray-800 px-3 py-3 text-sm font-bold text-gray-300"
									onclick={() => resetLine(it)}
								>
									↺ Vynulovat (0/{it.requestedQty})
								</button>
							{/if}
						</div>

						<!-- Swap panel: scan barcode OR search by name/code -->
						{#if swapOpen}
							<div class="mt-0.5 flex flex-col gap-1.5 rounded-lg border border-amber-500/40 bg-gray-950 p-2">
								<div class="flex items-center justify-between text-[11px] font-bold text-amber-300">
									<span>📷 Pípni EAN nového produktu NEBO vyhledej:</span>
									<button
										type="button"
										class="text-xs text-gray-400 px-1"
										onclick={() => (swapItemId = null)}
									>
										✕
									</button>
								</div>
								<input
									class="w-full rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-1.5 text-xs text-white placeholder-gray-500"
									placeholder="Hledat název, kód nebo EAN náhradního produktu…"
									bind:value={swapQuery}
								/>
								<div class="max-h-72 overflow-auto rounded-lg">
									<ProductFinder query={swapQuery} showRecent={false} barcodes onpick={(p) => swapByProduct(it.id, p.id)} />
								</div>
							</div>
						{/if}
					</div>
				{/if}
			</div>
		{/each}

		<!-- Removed items (vyřazené z objednávky -> smažou se v Pohodě) -->
		{#if removedItems.length > 0}
			<div class="mt-1 text-[10px] font-bold uppercase tracking-wider text-rose-400">
				Vyřazeno z objednávky (v Pohodě se smaže):
			</div>
			{#each removedItems as rm (rm.id)}
				<div class="flex items-center gap-2 rounded-xl border border-rose-900/50 bg-rose-950/20 p-2 opacity-75">
					<div class="min-w-0 flex-1">
						<div class="text-xs font-bold line-through text-gray-400">
							{(rm.originalProduct ?? rm.product).name}
						</div>
						<div class="text-[10px] text-rose-300">
							<span class="font-mono">{(rm.originalProduct ?? rm.product).code}</span> · {rm.requestedQty} ks · 🗑 Vyřazeno
						</div>
					</div>
					{#if !locked}
						<button
							type="button"
							class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold text-gray-200"
							onclick={() => restoreLine(rm.id, (rm.originalProduct ?? rm.product).name)}
						>
							↶ Vrátit
						</button>
					{/if}
				</div>
			{/each}
		{/if}
	</div>

	{#if done && !locked}
		<button class="btn mt-auto bg-emerald-600 py-3.5 text-lg font-black" disabled={busy} onclick={openFinish}>
			✔ Dokončit → výdejka
		</button>
	{:else if anyPicked && !locked}
		<button class="btn mt-auto bg-amber-600 py-3 text-base font-black text-black" disabled={busy} onclick={openFinish}>
			✔ Dokončit s chybějícími kusy ({short.length})
		</button>
	{:else if locked}
		<div class="mt-auto rounded bg-gray-800 p-2.5 text-center text-xs">
			Odesláno do Pohody · {order.pohodaNote}
		</div>
	{/if}
</div>

{#if countPrompt}
	<form class="fixed inset-0 z-30 flex flex-col justify-center gap-3 bg-gray-950 p-4" onsubmit={submitCount}>
		<div class="text-base font-bold">Kolik balení celkem? (kód {lastCode}, 1 už započteno)</div>
		<!-- svelte-ignore a11y_autofocus -->
		<input
			class="inp text-center text-3xl font-black"
			type="number"
			min="1"
			inputmode="numeric"
			bind:value={countValue}
			autofocus
			onkeydown={(e) => e.key === 'Escape' && (countPrompt = false)}
		/>
		<button class="btn bg-green-600">OK</button>
		<button type="button" class="btn bg-gray-700" onclick={() => (countPrompt = false)}>Zrušit</button>
	</form>
{/if}

{#if printOpen}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="fixed inset-0 z-30 flex flex-col justify-end bg-black/70" onclick={() => (printOpen = false)}>
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="flex flex-col gap-2 rounded-t-2xl bg-gray-900 p-3 pb-4" onclick={(e) => e.stopPropagation()}>
			<div class="text-lg font-black">🖨 Tisk · {order.orderNumber}</div>
			{#if unpaidBlock}
				<div class="rounded-xl bg-red-600 px-3 py-2 text-sm font-black text-white">⛔ NEZAPLACENO – štítek dopravce zatím nedělej, počkej na platbu</div>
			{/if}
			{#if carrier.kind === 'pickup'}
				<div class="rounded-xl bg-gray-800 px-4 py-4 text-base font-black text-gray-300">🏪 Osobní odběr – štítek dopravce se netiskne</div>
			{:else if data.glsEnabled || data.packetaEnabled}
				<button
					class="flex items-center gap-3 rounded-xl px-4 py-4 text-left text-base font-black active:scale-[0.98] {shipCount
						? 'bg-emerald-800'
						: carrier.kind === 'packeta'
							? 'bg-red-700'
							: carrier.kind === 'gls'
								? 'bg-sky-700'
								: 'bg-gray-700'}"
					onclick={() => {
						printOpen = false;
						shipOpen = true;
					}}
				>
					<span class="text-3xl">{carrier.kind === 'packeta' ? '📦' : '🚚'}</span>
					<span class="flex-1"
						>{carrier.kind === 'packeta' ? 'Štítek Zásilkovna' : carrier.kind === 'gls' ? 'Štítek GLS' : 'Štítek dopravce'}
						<span class="block text-xs font-bold opacity-80">{shipCount ? '✔ hotový – vytisknout znovu / zrušit' : 'vytvořit zásilku a vytisknout'}</span></span
					>
				</button>
			{/if}
			<button
				class="flex items-center gap-3 rounded-xl px-4 py-4 text-left text-base font-black active:scale-[0.98] {data.labelCount || data.labelCountSk ? 'bg-amber-500 text-black' : 'bg-gray-700'}"
				onclick={() => {
					printOpen = false;
					labelsOpen = true;
				}}
			>
				<span class="text-3xl">🏷</span>
				<span class="flex-1"
					>Popisky 🇨🇿 CZ / 🇸🇰 SK
					<span class="block text-xs font-bold opacity-80"
						>{data.labelCount || data.labelCountSk ? `popisek má: CZ ${data.labelCount} · SK ${data.labelCountSk} produktů` : 'vybrat / přiřadit popisek'}</span
					></span
				>
			</button>
			<button class="rounded-xl bg-gray-800 py-3.5 text-base font-black" onclick={() => (printOpen = false)}>Zavřít</button>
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
	<div class="fixed inset-0 z-30 flex flex-col gap-3 bg-gray-950 p-4">
		{#if finishResult}
			{#if finishResult.vydejka}
				<div class="text-6xl">✅</div>
				<div class="text-xl font-black">Výdejka {finishResult.vydejka} je v Pohodě</div>
				<div class="text-sm text-gray-300">{order.orderNumber} · {cur}</div>
				{#each finishResult.warnings ?? [] as w (w)}<div class="rounded-lg bg-amber-900/70 px-3 py-2 text-sm font-bold text-amber-100">⚠ {w}</div>{/each}
			{:else}
				<div class="text-6xl">⏳</div>
				<div class="text-xl font-black">Dokončeno, výdejka zatím nevznikla</div>
				<div class="rounded-lg bg-amber-900/70 px-3 py-2 text-sm text-amber-100">{finishResult.error}</div>
				<div class="text-sm text-gray-300">Objednávka čeká ve frontě na Synchronizaci – odtud se výdejka pošle znovu.</div>
			{/if}
			<button class="btn mt-auto bg-emerald-700 py-4 text-lg font-black" onclick={() => goto('/picking')}>OK – zpět na objednávky</button>
		{:else}
			<div class="text-lg font-black">{short.length ? 'Dokončit s chybějícími kusy?' : 'Dokončit a vytvořit výdejku?'}</div>
			{#if short.length}
				<div class="text-xs text-gray-300">Zákazník dostane jen to, co je vychystané. Tyhle položky nebudou kompletní:</div>
				<div class="flex max-h-[40vh] flex-col gap-1 overflow-auto">
					{#each short as it (it.id)}
						<div class="rounded-lg bg-amber-950/60 px-2.5 py-1.5 text-xs">
							<div class="font-bold text-white">{it.product.name}</div>
							<div class="text-amber-300">
								{it.pickedQty === 0 ? 'nevydá se vůbec' : `vydá se ${it.pickedQty} z ${it.requestedQty} ks`} · chybí {it.requestedQty - it.pickedQty} ks
							</div>
						</div>
					{/each}
				</div>
				<div class="text-[11px] text-gray-400">
					Výdejka vydá jen vychystané kusy a tyto řádky se v Pohodě označí jako vyřízené – chybějící kusy se později nedodávají.
					{#if short.some((i) => i.pickedQty === 0)}Řádky s 0 ks zůstanou v Pohodě otevřené; když je zákazník nechce, dej u nich ⋯ → Odstranit.{/if}
				</div>
			{/if}
			<div class="mt-auto flex flex-col gap-1.5">
				<div class="text-sm font-bold">Měna výdejky</div>
				<div class="grid grid-cols-2 gap-2">
					{#each ['CZK', 'EUR'] as const as c (c)}
						<button
							class="rounded-xl py-3.5 text-xl font-black {cur === c ? 'bg-sky-600 text-white ring-2 ring-white' : 'bg-gray-800 text-gray-400'}"
							onclick={() => (cur = c)}>{c === 'CZK' ? '🇨🇿 CZK' : '🇸🇰 EUR'}</button
						>
					{/each}
				</div>
				<div class="text-xs {cur !== curSuggested ? 'font-bold text-amber-300' : 'text-gray-400'}">
					{cur !== curSuggested ? `⚠ Navrženo ${curSuggested} (${curWhy})` : `Navrženo: ${curWhy}`}{cur === 'EUR' ? ' · ceny v eurech, kurz ČNB dne' : ''}
				</div>
			</div>
			{#if unpaidBlock}
				<button
					class="rounded-xl border-2 px-3 py-3 text-left text-sm font-black {unpaidOk ? 'border-red-400 bg-red-700 text-white' : 'border-red-600 bg-red-950 text-red-200'}"
					onclick={() => (unpaidOk = !unpaidOk)}
				>
					<span class="mr-1 text-lg">{unpaidOk ? '☑' : '☐'}</span> ⛔ Objednávka je NEZAPLACENÁ – přesto ji opravdu chci dokončit
					<span class="block text-[11px] font-bold opacity-80">Zapíše se do historie, kdo to potvrdil.</span>
				</button>
			{/if}
			<button
				class="btn py-4 text-lg font-black {short.length ? 'bg-amber-600 text-black' : 'bg-emerald-600'}"
				disabled={busy || (unpaidBlock && !unpaidOk)}
				onclick={complete}
			>
				{busy ? '⏳ Vytvářím výdejku…' : '✔ Dokončit a vytvořit výdejku'}
			</button>
			<button class="btn bg-gray-700" disabled={busy} onclick={() => (shortConfirm = false)}>Zpět</button>
		{/if}
	</div>
{/if}

{#if qtyItem}
	{@const item = qtyItem}
	<div class="fixed inset-0 z-30 flex flex-col justify-center gap-3 bg-gray-950 p-4">
		<div class="text-sm font-bold leading-snug">{item.name}</div>
		<div class="text-base font-black">Kolik kusů je vychystáno? <span class="text-gray-400">(objednáno {item.requested})</span></div>
		{#if item.requested <= 12}
			<div class="grid grid-cols-4 gap-1.5">
				{#each Array.from({ length: item.requested + 1 }, (_, i) => i) as n (n)}
					<button
						type="button"
						class="btn py-3 text-xl font-black {n === item.requested ? 'bg-emerald-700' : n === 0 ? 'bg-gray-800' : 'bg-gray-700'} {n === qtyValue ? 'ring-2 ring-amber-400' : ''}"
						onclick={() => saveQty(n)}>{n}</button
					>
				{/each}
			</div>
		{:else}
			<form
				class="flex gap-2"
				onsubmit={(e) => {
					e.preventDefault();
					saveQty(Number(qtyValue) || 0);
				}}
			>
				<!-- svelte-ignore a11y_autofocus -->
				<input class="inp text-center text-3xl font-black" type="number" min="0" max={item.requested} inputmode="numeric" bind:value={qtyValue} autofocus />
				<button class="btn bg-green-600 px-5">OK</button>
			</form>
		{/if}
		{#if item.requested <= 12}<div class="text-[11px] font-bold text-sky-300">Můžeš zmáčknout číslo na klávesnici · 0 = zpět</div>{/if}
		<div class="text-[11px] text-gray-400">Méně než objednáno = do výdejky půjde jen tolik kusů. Objednávku pak dokončíš tlačítkem „Dokončit s chybějícími kusy“.</div>
		<button type="button" class="btn bg-gray-700" onclick={() => (qtyItem = null)}>Zrušit</button>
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
