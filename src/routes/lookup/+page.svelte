<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';
	import LearnModal from '$lib/components/LearnModal.svelte';
	import EanCheckMenu from '$lib/components/EanCheckMenu.svelte';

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

	const mocWithVat = $derived.by(() => {
		const medusaMoc = Number(priceInfo?.tiers?.moc?.with_vat || 0);
		if (medusaMoc > 0) return medusaMoc;
		const p = info?.product;
		if (p?.sellingPrice > 0) return p.sellingPrice * (1 + (p.vatRate ?? 12) / 100);
		return 0;
	});

	const mocWithoutVat = $derived.by(() => {
		const medusaMocNoVat = Number(priceInfo?.tiers?.moc?.without_vat || 0);
		if (medusaMocNoVat > 0) return medusaMocNoVat;
		return Number(info?.product?.sellingPrice || 0);
	});

	const retailSource = $derived<string>(
		priceInfo?.retail_source ?? (Number(info?.product?.sellingPrice || 0) > 0 ? 'pohoda' : '')
	);
	const SOURCE_LABEL: Record<string, string> = { eshop: 'e-shop', b2b: 'B2B', pohoda: 'Pohoda' };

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

	// Purchase price used for margins: weighted (real) when Pohoda has it, else the card's purchase price
	const buyPrice = $derived.by(() => {
		const p = info?.product;
		if (!p) return { value: 0, weighted: false };
		if (p.weightedPurchasePrice > 0) return { value: Number(p.weightedPurchasePrice), weighted: true };
		return { value: Number(p.purchasingPrice || 0), weighted: false };
	});

	const tierRows = $derived.by(() => {
		const t = priceInfo?.tiers;
		if (!t) return [];
		const buy = buyPrice.value;
		const moc = Number(t.moc?.without_vat || 0);
		return (['moc', 'standard', 'silver', 'gold', 'plat'] as const)
			// Standard only exists when B2B sends it (no fallback to MoC like the other tiers)
			.filter((k) => k !== 'standard' || Number(t.standard?.without_vat || 0) > 0)
			.map((k) => {
			const noVat = Number(t[k]?.without_vat || 0);
			const withVat = Number(t[k]?.with_vat || 0);
			const margin = buy > 0 && noVat > 0 ? ((noVat - buy) / noVat) * 100 : null;
			return {
				key: k,
				label: k === 'moc' ? 'MoC' : String(t[k]?.label || k),
				noVat,
				withVat,
				margin,
				belowCost: buy > 0 && noVat > 0 && noVat < buy,
				aboveMoc: k !== 'moc' && moc > 0 && noVat > moc
			};
		});
	});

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
		{@const p = info.product}
		{@const vatMult = 1 + (p.vatRate ?? 12) / 100}
		<div class="rounded-xl bg-gray-900 p-2.5">
			{#if info.fromEshopFallback}
				<div class="mb-2 rounded-lg bg-amber-500/20 px-2.5 py-1.5 text-xs font-bold text-amber-300 ring-1 ring-amber-500/40">
					⚡ EAN spárován přes E-shop {info.queuedForPohoda ? '(Pohoda odpojena – zařazeno do fronty)' : '(zapsáno i do Pohody)'}
				</div>
			{:else if info.queuedForPohoda}
				<div class="mb-2 rounded-lg bg-amber-500/20 px-2.5 py-1.5 text-xs font-bold text-amber-300 ring-1 ring-amber-500/40">
					⏳ Změna EANu čeká ve frontě na zápis do Pohody
				</div>
			{/if}

			{#if info.eanWarnings?.length}
				<div class="mb-2 rounded-lg bg-amber-500/20 px-2.5 py-1.5 text-xs text-amber-300 ring-1 ring-amber-500/40">
					<div class="font-black">⚠ Zkontroluj EAN:</div>
					{#each info.eanWarnings as w}
						<div class="leading-snug">• {w}</div>
					{/each}
				</div>
			{/if}

			<div class="flex items-start gap-2.5">
				{#if priceInfo?.thumbnail}
					<img
						src={priceInfo.thumbnail}
						alt=""
						class="h-20 w-20 shrink-0 rounded-lg bg-white object-contain p-1"
						onerror={(e) => ((e.currentTarget as HTMLImageElement).hidden = true)}
					/>
				{:else if priceLoading}
					<div class="h-20 w-20 shrink-0 animate-pulse rounded-lg bg-gray-800"></div>
				{/if}
				<div class="min-w-0 flex-1">
					<div class="text-base font-black leading-snug">{p.name}</div>
					<div class="text-xs text-gray-400">{p.code}</div>
				</div>
			</div>

			<div class="mt-2 grid grid-cols-2 gap-1.5 text-center text-xs">
				<div class="rounded-lg bg-gray-800 p-2">
					Sklad
					{#if live?.state === 'ok'}<span class="text-emerald-400">✓ Pohoda</span>
					{:else if live?.state === 'checking'}<span class="text-gray-500">ověřuji…</span>
					{:else if live?.state === 'offline'}<span class="text-amber-400">(Pohoda nedostupná{live.since ? `, stav z ${new Date(live.since).toLocaleString('cs', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''})</span>
					{:else if live?.state === 'error'}<span class="text-amber-400">(neověřeno)</span>{/if}
					<br /><b class="text-2xl text-white">{p.stockQuantity}</b> ks
				</div>
				<div class="rounded-lg bg-gray-800 p-2">
					Rezervace<br /><b class="text-2xl text-white">{p.reservedQuantity}</b> ks
				</div>
			</div>

			<!-- Retail price (MoC) -->
			<div class="mt-2 flex items-center justify-between rounded-lg bg-gray-800 px-3 py-2">
				<div>
					<div class="text-xs font-bold text-gray-300">
						Maloobchodní cena (MoC)
						{#if retailSource}
							<span class="text-[10px] {retailSource === 'eshop' ? 'text-emerald-400' : 'text-amber-400'}">· {SOURCE_LABEL[retailSource]}</span>
						{/if}
					</div>
					<div class="text-[11px] text-gray-400">{fmt(mocWithoutVat)} Kč bez DPH · 1 nákup · 2 hladiny</div>
					{#if priceInfo?.action_price_vat > 0}
						<div class="text-[11px] font-bold text-pink-300">Akce na e-shopu: {fmt(priceInfo.action_price_vat)} Kč</div>
					{/if}
				</div>
				<div class="text-right">
					{#if priceLoading && mocWithVat === 0}
						<span class="text-xs text-gray-400">Načítám…</span>
					{:else if mocWithVat > 0}
						<div class="text-2xl font-black text-white">{fmt(mocWithVat)} Kč</div>
					{:else}
						<div class="text-sm font-bold text-amber-400">0 Kč</div>
					{/if}
				</div>
			</div>

			<!-- Pohoda selling price differs from the e-shop: offer to overwrite ONLY the price in Pohoda -->
			{#if priceInfo?.price_diff}
				<div class="mt-1.5 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs">
					<div class="font-bold text-amber-300">
						⚠ V Pohodě je jiná cena: {fmt(priceInfo.pohoda_selling_vat)} Kč (e-shop {fmt(mocWithVat)} Kč)
					</div>
					<div class="mt-0.5 text-[11px] text-amber-200/80">Přepíše se jen prodejní cena na kartě, nic jiného. B2B pak převezme správnou MoC.</div>
					<button
						type="button"
						class="btn mt-1.5 w-full py-2 text-xs font-black {priceArmed ? 'bg-red-600' : 'bg-amber-600 text-black'}"
						disabled={priceBusy}
						onclick={overwritePohodaPrice}
					>
						{priceBusy ? 'Zapisuji do Pohody…' : priceArmed ? 'Opravdu? Ťukni znovu' : `Přepsat cenu v Pohodě na ${fmt(mocWithVat)} Kč`}
					</button>
				</div>
			{/if}

			{#if live?.state === 'ok' && live.eanChanged}
				<div class="mt-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-300 ring-1 ring-amber-500/40">
					⚠ EAN na kartě v Pohodě se změnil na {live.pohodaEan || '(žádný)'} – někdo ho upravil mimo čtečku
				</div>
			{/if}

			<!-- Purchase price (toggled by pressing physical key '1') -->
			{#if showPurchasePrice}
				<div class="mt-1.5 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs">
					<div class="flex items-center justify-between">
						<span class="font-bold text-amber-300">Nákupní cena (Pohoda):</span>
						<span class="text-base font-black text-amber-200">
							{fmt(p.purchasingPrice)} Kč <span class="text-[11px] font-normal text-amber-300/80">bez DPH ({fmt(p.purchasingPrice * vatMult)} s DPH)</span>
						</span>
					</div>
					{#if p.weightedPurchasePrice > 0 && Math.abs(p.weightedPurchasePrice - p.purchasingPrice) > 0.05}
						<div class="mt-0.5 flex items-center justify-between text-[11px] text-amber-300/80">
							<span>Vážená nákupní:</span>
							<span class="font-bold">{fmt(p.weightedPurchasePrice)} Kč bez DPH ({fmt(p.weightedPurchasePrice * vatMult)} s DPH)</span>
						</div>
					{/if}
				</div>
			{/if}

			<!-- All price tiers with margin (toggled by physical key '2') -->
			{#if showTiers}
				<div class="mt-1.5 rounded-lg border border-sky-500/40 bg-sky-950/40 px-2.5 py-2 text-xs">
					{#if tierRows.length === 0}
						<div class="text-sky-300">{priceLoading ? 'Načítám ceník…' : 'Ceník B2B není dostupný'}</div>
					{:else}
						<div class="grid grid-cols-[1fr_auto_auto_auto] items-baseline gap-x-3 gap-y-1">
							<div class="text-[10px] font-bold text-sky-300">Hladina</div>
							<div class="text-right text-[10px] font-bold text-sky-300">s DPH</div>
							<div class="text-right text-[10px] font-bold text-sky-300">bez DPH</div>
							<div class="text-right text-[10px] font-bold text-sky-300">marže</div>
							{#each tierRows as r (r.key)}
								<div class="font-bold {r.belowCost ? 'text-red-400' : r.aboveMoc ? 'text-amber-300' : 'text-white'}">
									{r.label}{r.belowCost ? ' ⚠ pod nákup' : r.aboveMoc ? ' ⚠ nad MoC' : ''}
								</div>
								<div class="text-right font-black text-white">{fmt(r.withVat)}</div>
								<div class="text-right text-gray-300">{fmt(r.noVat)}</div>
								<div class="text-right font-bold {r.margin === null ? 'text-gray-500' : r.margin < 0 ? 'text-red-400' : r.margin < 10 ? 'text-amber-300' : 'text-emerald-300'}">
									{r.margin === null ? '—' : `${Math.round(r.margin)} %`}
								</div>
							{/each}
						</div>
						<div class="mt-1.5 text-[10px] text-sky-300/80">
							{#if buyPrice.value > 0}
								Nákup {fmt(buyPrice.value)} Kč bez DPH{buyPrice.weighted ? ' (vážená)' : ''}
							{:else}
								Pohoda nemá nákupní cenu, marže nejde spočítat
							{/if}
							· klávesa 2 skryje
						</div>
					{/if}
				</div>
			{/if}

			{#if info.barcode?.barcode && info.barcode.barcode !== p.code}
				<div class="mt-2 rounded-lg p-1.5 text-center text-sm font-black {info.barcode.multiplier > 1 ? 'bg-amber-500 text-black' : 'bg-blue-700'}">
					Tento EAN = {info.barcode.multiplier} ks {info.barcode.label ? `(${info.barcode.label})` : ''}
				</div>
			{/if}
		</div>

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
