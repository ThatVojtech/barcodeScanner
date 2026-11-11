<script lang="ts">
	/**
	 * Product card (photo, stock, MoC, optional purchase price / price tiers) –
	 * shared by Informace and the pokladna product window.
	 */
	/* eslint-disable @typescript-eslint/no-explicit-any */
	let {
		info,
		priceInfo,
		priceLoading = false,
		live = null,
		showPurchasePrice = false,
		showTiers = false,
		priceBusy = false,
		priceArmed = false,
		onOverwritePrice
	}: {
		info: any;
		priceInfo: any;
		priceLoading?: boolean;
		live?: { state: 'checking' | 'ok' | 'offline' | 'error'; since?: string; eanChanged?: boolean; pohodaEan?: string | null; error?: string } | null;
		showPurchasePrice?: boolean;
		showTiers?: boolean;
		priceBusy?: boolean;
		priceArmed?: boolean;
		/** missing = read-only card (pokladna): no "Přepsat cenu v Pohodě" button */
		onOverwritePrice?: () => void;
	} = $props();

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

</script>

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
					<div class="text-[11px] text-gray-400">{fmt(mocWithoutVat)} Kč bez DPH{onOverwritePrice ? ' · 1 nákup · 2 hladiny' : ''}</div>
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
			{#if priceInfo?.price_diff && onOverwritePrice}
				<div class="mt-1.5 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs">
					<div class="font-bold text-amber-300">
						⚠ V Pohodě je jiná cena: {fmt(priceInfo.pohoda_selling_vat)} Kč (e-shop {fmt(mocWithVat)} Kč)
					</div>
					<div class="mt-0.5 text-[11px] text-amber-200/80">Přepíše se jen prodejní cena na kartě, nic jiného. B2B pak převezme správnou MoC.</div>
					<button
						type="button"
						class="btn mt-1.5 w-full py-2 text-xs font-black {priceArmed ? 'bg-red-600' : 'bg-amber-600 text-black'}"
						disabled={priceBusy}
						onclick={onOverwritePrice}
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

			{#if onOverwritePrice && info.barcode?.barcode && info.barcode.barcode !== p.code}
				<div class="mt-2 rounded-lg p-1.5 text-center text-sm font-black {info.barcode.multiplier > 1 ? 'bg-amber-500 text-black' : 'bg-blue-700'}">
					Tento EAN = {info.barcode.multiplier} ks {info.barcode.label ? `(${info.barcode.label})` : ''}
				</div>
			{/if}
		</div>
{/if}
