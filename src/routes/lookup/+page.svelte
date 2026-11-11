<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';
	import LearnModal from '$lib/components/LearnModal.svelte';
	import EanCheckMenu from '$lib/components/EanCheckMenu.svelte';
	import ProductCard from '$lib/components/ProductCard.svelte';

	/* eslint-disable @typescript-eslint/no-explicit-any */
	let info = $state<any>(null);
	let priceInfo = $state<any>(null);
	let priceLoading = $state(false);
	let showPurchasePrice = $state(false);
	// Key '2': all price tiers with margin; stays on across scans so pricing can be checked while scanning
	let showTiers = $state(false);
	// Live check of the card in Pohoda after a scan (stock, purchase price, EAN)
	let live = $state<{ state: 'checking' | 'ok' | 'offline' | 'error'; since?: string; eanChanged?: boolean; pohodaEan?: string | null; error?: string } | null>(null);
	let priceBusy = $state(false);
	let priceArmed = $state(false);
	let priceArmTimer: ReturnType<typeof setTimeout>;
	let learning = $state('');
	let manual = $state('');
	let statusNotice = $state('');

	// Live search suggestions when typing product name / SKU
	type SearchProduct = { id: number; code: string; name: string; stockQuantity: number };
	let suggestions = $state<SearchProduct[]>([]);
	let searchTimer: ReturnType<typeof setTimeout>;

	// Selected barcode modal (for deleting or editing a barcode)
	let editingBc = $state<any>(null);
	let editMultiplier = $state(1);
	let editLabel = $state('');
	let bcBusy = $state(false);

	const learnMode = page.url.searchParams.get('mode') === 'learn';

	const fmt = (n: number) =>
		Number(n || 0).toLocaleString('cs-CZ', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

	async function checkLive(code: string) {
		live = { state: 'checking' };
		try {
			const r = await (await fetch(`/api/pohoda/card/${encodeURIComponent(code)}`)).json();
			if (info?.product?.code !== code) return; // another product was scanned meanwhile
			if (r.ok) {
				Object.assign(info.product, r.product);
				live = { state: 'ok', eanChanged: r.eanChanged, pohodaEan: r.pohodaEan };
				// the price comparison uses the Pohoda selling price, refresh it too
				if (priceInfo) {
					const withVat = Math.round(r.product.sellingPrice * (1 + r.product.vatRate / 100) * 100) / 100;
					priceInfo.pohoda_selling_vat = withVat;
					priceInfo.price_diff = priceInfo.retail_source === 'eshop' && Math.abs(withVat - priceInfo.tiers.moc.with_vat) >= 0.5;
				}
			} else if (r.offline) live = { state: 'offline', since: r.since };
			else live = { state: 'error', error: r.error };
		} catch (e) {
			if (info?.product?.code === code) live = { state: 'error', error: (e as Error).message };
		}
	}

	async function overwritePohodaPrice() {
		if (priceBusy || !info?.product) return;
		if (!priceArmed) {
			priceArmed = true;
			clearTimeout(priceArmTimer);
			priceArmTimer = setTimeout(() => (priceArmed = false), 4000);
			return;
		}
		priceArmed = false;
		priceBusy = true;
		try {
			const r = await (
				await fetch('/api/pohoda/selling-price', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ code: info.product.code })
				})
			).json();
			if (r.ok) {
				info.product.sellingPrice = r.sellingPrice;
				if (priceInfo) {
					priceInfo.pohoda_selling_vat = r.withVat;
					priceInfo.price_diff = false;
				}
				statusNotice = `✔ Prodejní cena v Pohodě přepsána na ${fmt(r.withVat)} Kč s DPH`;
				ok();
			} else error(r.error);
		} catch (e) {
			error((e as Error).message);
		} finally {
			priceBusy = false;
		}
	}

	$effect(() => {
		const s = manual.trim();
		clearTimeout(searchTimer);
		if (s.length < 2 || /^\d{8,}$/.test(s)) {
			suggestions = [];
			return;
		}
		searchTimer = setTimeout(async () => {
			try {
				suggestions = await (await fetch(`/api/products/search?q=${encodeURIComponent(s)}`)).json();
			} catch {
				suggestions = [];
			}
		}, 200);
	});

	async function lookup(code: string) {
		code = code.trim();
		if (!code) return;
		suggestions = [];
		priceInfo = null;
		live = null;
		priceArmed = false;
		showPurchasePrice = false;
		statusNotice = '';
		try {
			const r = await (await fetch(`/api/barcodes/${encodeURIComponent(code)}`)).json();
			if (r.found) {
				info = r;
				ok();
				if (r.product?.code) checkLive(r.product.code);
				priceLoading = true;
				fetch(`/api/pos/price?code=${encodeURIComponent(r.product.code || code)}`)
					.then((res) => res.json())
					.then((p) => {
						if (p.ok) priceInfo = p;
					})
					.catch(() => {})
					.finally(() => (priceLoading = false));
			} else {
				info = null;
				buzz();
				learning = code;
			}
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		}
	}

	function openBarcodeModal(b: any) {
		editingBc = b;
		editMultiplier = b.multiplier;
		editLabel = b.label ?? '';
	}

	async function saveBarcodeEdit() {
		if (!editingBc || bcBusy) return;
		bcBusy = true;
		try {
			const res = await fetch(`/api/barcodes/${encodeURIComponent(editingBc.barcode)}`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ multiplier: editMultiplier, label: editLabel })
			});
			const r = await res.json();
			if (r.ok) {
				info.barcodes = r.barcodes;
				if (info.barcode?.barcode === editingBc.barcode) {
					info.barcode.multiplier = editMultiplier;
					info.barcode.label = editLabel;
				}
				editingBc = null;
				ok();
			} else error(r.error);
		} catch (e) {
			error((e as Error).message);
		} finally {
			bcBusy = false;
		}
	}

	async function deleteBarcode() {
		if (!editingBc || bcBusy) return;
		if (!confirm(`Opravdu odstranit EAN ${editingBc.barcode} od produktu ${info.product.name}?`)) return;
		bcBusy = true;
		try {
			const res = await fetch(`/api/barcodes/${encodeURIComponent(editingBc.barcode)}`, {
				method: 'DELETE'
			});
			const r = await res.json();
			if (r.ok) {
				info.barcodes = r.barcodes;
				if (r.eanWarnings) info.eanWarnings = r.eanWarnings;
				if (r.queuedForPohoda) {
					info.queuedForPohoda = true;
					statusNotice = `⏳ EAN ${editingBc.barcode} odstraněn (zápis do Pohody zařazen do fronty)`;
				} else if (r.syncedImmediately) {
					statusNotice = `✔ EAN ${editingBc.barcode} odstraněn ze čtečky i z Pohody`;
				} else {
					statusNotice = `✔ EAN ${editingBc.barcode} odstraněn`;
				}
				editingBc = null;
				ok();
			} else error(r.error);
		} catch (e) {
			error((e as Error).message);
		} finally {
			bcBusy = false;
		}
	}

	useBarcodeScanner({
		onScan: lookup,
		enabled: () => !learning && !editingBc,
		onKey: (k) => {
			if (k === '1' && info) showPurchasePrice = !showPurchasePrice;
			else if (k === '2' && info) showTiers = !showTiers;
			else if (k === '0') history.back();
		}
	});
	onMount(() => {
		const c = page.url.searchParams.get('code');
		if (c) lookup(c);
	});
</script>

<div class="flex flex-1 flex-col gap-2 p-2">
	<div class="flex items-center gap-2">
		<a href="/" class="btn bg-gray-800 px-3 py-1.5">←</a>
		<h1 class="flex-1 text-lg font-black">{learnMode ? 'Příjem / Naučit EAN' : 'Info o produktu'}</h1>
		<EanCheckMenu />
	</div>

	<form
		class="relative flex gap-1"
		onsubmit={(e) => {
			e.preventDefault();
			lookup(manual);
			manual = '';
		}}
	>
		<input class="inp" placeholder="Pípni EAN nebo hledej název / kód…" bind:value={manual} />
		<button class="btn bg-gray-700">OK</button>

		{#if suggestions.length > 0}
			<div class="absolute top-full right-0 left-0 z-30 mt-1 max-h-60 overflow-auto rounded-xl border border-gray-700 bg-gray-900 shadow-2xl">
				{#each suggestions as s}
					<button
						type="button"
						class="flex w-full items-center justify-between border-b border-gray-800 px-3 py-2 text-left hover:bg-gray-800"
						onclick={() => {
							manual = '';
							lookup(s.code);
						}}
					>
						<div class="min-w-0 flex-1 pr-2">
							<div class="truncate text-xs font-bold text-white">{s.name}</div>
							<div class="text-[10px] text-gray-400">{s.code}</div>
						</div>
						<span class="rounded bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-300">{s.stockQuantity} ks</span>
					</button>
				{/each}
			</div>
		{/if}
	</form>

	{#if statusNotice}
		<div class="rounded-lg bg-emerald-950/90 px-2.5 py-1.5 text-xs font-bold text-emerald-300 ring-1 ring-emerald-500/40">
			{statusNotice}
		</div>
	{/if}

	{#if info}
		<ProductCard
			{info}
			{priceInfo}
			{priceLoading}
			{live}
			{showPurchasePrice}
			{showTiers}
			{priceBusy}
			{priceArmed}
			onOverwritePrice={overwritePohodaPrice}
		/>

		<div class="flex items-center justify-between text-xs font-bold text-gray-400">
			<span>Všechny EANy produktu (klikni pro úpravu/smazání):</span>
		</div>
		{#each info.barcodes as b}
			<button
				type="button"
				class="flex w-full items-center justify-between rounded-lg bg-gray-900 px-2.5 py-2 text-left text-xs hover:bg-gray-800 {b.barcode === info.barcode?.barcode ? 'ring-1 ring-amber-400' : ''}"
				onclick={() => openBarcodeModal(b)}
			>
				<span class="font-mono font-bold text-white">{b.barcode}</span>
				<span class="flex items-center gap-1.5 text-gray-300">
					<span>{b.multiplier} ks · {b.label ?? ''}</span>
					{#if !b.syncedToPohoda && b.multiplier === 1}
						<span class="rounded bg-amber-500/30 px-1 text-[10px] font-bold text-amber-300">ve frontě</span>
					{/if}
					<span class="text-gray-500">✎</span>
				</span>
			</button>
		{:else}
			<div class="rounded-lg bg-gray-900 p-2 text-center text-xs text-gray-500">Produkt nemá přiřazený žádný EAN.</div>
		{/each}
	{:else}
		<div class="flex flex-1 items-center justify-center text-center text-lg text-gray-500">Pípni čárový kód</div>
	{/if}
</div>

<!-- Edit / Delete Barcode Modal -->
{#if editingBc}
	<div class="fixed inset-0 z-40 flex flex-col justify-end bg-black/85 p-2">
		<div class="flex flex-col gap-2.5 rounded-xl border border-gray-700 bg-gray-900 p-3">
			<div class="flex items-start justify-between">
				<div>
					<div class="text-xs text-gray-400">Správa čárového kódu</div>
					<div class="font-mono text-lg font-black text-white">{editingBc.barcode}</div>
					<div class="text-xs text-gray-400">{info?.product?.name}</div>
				</div>
				<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-bold" onclick={() => (editingBc = null)}>✕</button>
			</div>

			<div class="text-xs font-bold text-gray-300">Počet kusů v balení:</div>
			<div class="grid grid-cols-5 gap-1">
				{#each [1, 2, 4, 6, 12] as m}
					<button
						type="button"
						class="rounded-lg py-2 text-sm font-black {editMultiplier === m ? 'bg-amber-500 text-black' : 'bg-gray-800 text-gray-300'}"
						onclick={() => (editMultiplier = m)}
					>
						{m}
					</button>
				{/each}
			</div>
			<input class="inp py-1.5 text-base" type="number" min="1" inputmode="numeric" bind:value={editMultiplier} />
			<input class="inp py-1.5 text-sm" placeholder="Poznámka (např. Karton 4ks)" bind:value={editLabel} />

			<div class="mt-1 flex gap-2">
				<button
					type="button"
					class="btn flex-1 bg-red-700 py-2.5 text-xs font-black text-white"
					disabled={bcBusy}
					onclick={deleteBarcode}
				>
					🗑 Odstranit EAN
				</button>
				<button
					type="button"
					class="btn flex-1 bg-emerald-600 py-2.5 text-xs font-black text-white"
					disabled={bcBusy}
					onclick={saveBarcodeEdit}
				>
					✔ Uložit změny
				</button>
			</div>
		</div>
	</div>
{/if}

{#if learning}
	<LearnModal
		code={learning}
		oncancel={() => (learning = '')}
		onsaved={() => {
			const c = learning;
			learning = '';
			lookup(c);
		}}
	/>
{/if}
