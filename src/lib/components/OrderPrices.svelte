<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { ok, error, ui } from '$lib/feedback.svelte';

	/** Custom prices of a picked order before its výdejka (per piece, with VAT) */
	let { orderId, onclose }: { orderId: number; onclose: (saved: boolean) => void } = $props();

	type Line = {
		itemId: number;
		code: string;
		name: string;
		qty: number;
		vatRate: number;
		priceVat: number | null;
		purchaseVat: number;
		priceOverride: number | null;
	};
	let loading = $state(true);
	let saving = $state(false);
	let orderNumber = $state('');
	let customer = $state('');
	let lines = $state<Line[]>([]);
	/** typed prices; '' = keep the order price */
	let draft = $state<Record<number, string>>({});
	let markup = $state('1');

	onMount(async () => {
		ui.overlay = true;
		try {
			const r = await (await fetch(`/api/picking/${orderId}/prices`)).json();
			if (!r.ok) throw new Error(r.error);
			orderNumber = r.orderNumber;
			customer = r.customer;
			lines = r.lines;
			markup = String(r.markup ?? 1);
			for (const l of r.lines as Line[]) draft[l.itemId] = l.priceOverride != null ? String(l.priceOverride) : '';
		} catch (e) {
			error((e as Error).message);
			onclose(false);
		} finally {
			loading = false;
		}
	});
	onDestroy(() => (ui.overlay = false));

	const fmt = (n: number) => n.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	const parse = (v: string) => {
		const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.'));
		return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
	};
	const finalPrice = (l: Line) => parse(draft[l.itemId]) ?? l.priceVat;
	const totalOrig = $derived(lines.reduce((s, l) => s + (l.priceVat ?? 0) * l.qty, 0));
	const totalNew = $derived(lines.reduce((s, l) => s + (finalPrice(l) ?? 0) * l.qty, 0));
	const invalid = $derived(lines.filter((l) => draft[l.itemId]?.trim() && parse(draft[l.itemId]) == null));
	const unknown = $derived(lines.filter((l) => l.priceVat == null && parse(draft[l.itemId]) == null));

	function allAtCost() {
		const m = parseFloat(markup.replace(',', '.'));
		if (!Number.isFinite(m)) return error('Zadej přirážku v %');
		let missing = 0;
		for (const l of lines) {
			if (l.purchaseVat > 0) draft[l.itemId] = String(Math.round(l.purchaseVat * (1 + m / 100) * 100) / 100);
			else missing++;
		}
		if (missing) error(`${missing} produktů nemá v Pohodě nákupní cenu – ty zůstaly beze změny`);
		else ok();
	}
	function allPercentOff(pct: number) {
		for (const l of lines) if (l.priceVat != null) draft[l.itemId] = String(Math.round(l.priceVat * (1 - pct / 100) * 100) / 100);
	}
	function resetAll() {
		for (const l of lines) draft[l.itemId] = '';
	}

	async function save() {
		if (invalid.length) return error('Některá cena není číslo');
		saving = true;
		try {
			const prices = lines.map((l) => {
				const p = parse(draft[l.itemId]);
				// same as the order price = no custom price
				return { itemId: l.itemId, price: p != null && l.priceVat != null && Math.abs(p - l.priceVat) < 0.005 ? null : p };
			});
			const r = await (
				await fetch(`/api/picking/${orderId}/prices`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ prices })
				})
			).json();
			if (!r.ok) throw new Error(r.error);
			ok();
			onclose(true);
		} catch (e) {
			error((e as Error).message);
		} finally {
			saving = false;
		}
	}
</script>

<div class="fixed inset-0 z-50 flex flex-col bg-gray-950">
	<div class="flex items-center gap-2 border-b border-gray-800 p-2">
		<div class="min-w-0 flex-1">
			<div class="text-base font-black">💰 Ceny pro výdejku</div>
			<div class="truncate text-xs text-gray-400">{orderNumber} – {customer}</div>
		</div>
		<button class="rounded-lg bg-gray-800 px-3 py-1.5 text-sm font-bold" onclick={() => onclose(false)}>✕</button>
	</div>

	{#if loading}
		<div class="p-6 text-center text-gray-400">Načítám…</div>
	{:else}
		<div class="flex flex-wrap items-center gap-1.5 border-b border-gray-800 p-2 text-xs">
			<span class="font-bold text-gray-400">Všem:</span>
			<span class="flex items-center gap-1 rounded-lg bg-amber-900/60 px-2 py-1">
				Nákupka +
				<input class="w-12 rounded bg-gray-950 px-1 py-0.5 text-right text-white" inputmode="decimal" bind:value={markup} />
				%
				<button class="ml-1 rounded bg-amber-500 px-2 py-0.5 font-black text-black" onclick={allAtCost}>Nastavit</button>
			</span>
			{#each [5, 10, 15] as pct (pct)}
				<button class="rounded-lg bg-gray-800 px-2 py-1 font-bold" onclick={() => allPercentOff(pct)}>−{pct} %</button>
			{/each}
			<button class="rounded-lg bg-gray-800 px-2 py-1 font-bold text-gray-300" onclick={resetAll}>↺ Ceny z objednávky</button>
		</div>

		<div class="flex flex-1 flex-col gap-1 overflow-auto p-2">
			{#each lines as l (l.itemId)}
				{@const fp = finalPrice(l)}
				{@const custom = parse(draft[l.itemId]) != null}
				{@const below = fp != null && l.purchaseVat > 0 && fp < l.purchaseVat - 0.005}
				<div class="rounded-lg border p-2 text-xs {custom ? 'border-amber-500/60 bg-amber-950/30' : 'border-gray-800 bg-gray-900'}">
					<div class="font-bold text-white">{l.qty}× {l.name}</div>
					<div class="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-gray-400">
						<span class="font-mono">{l.code}</span>
						<span>Obj.: <b class="text-gray-200">{l.priceVat != null ? fmt(l.priceVat) + ' Kč' : '?'}</b></span>
						<span>Nákupka: <b class="text-gray-200">{l.purchaseVat > 0 ? fmt(l.purchaseVat) + ' Kč' : '—'}</b></span>
						<span>DPH {l.vatRate} %</span>
					</div>
					<div class="mt-1 flex items-center gap-2">
						<span class="text-gray-400">Cena/ks s DPH:</span>
						<input
							class="w-28 rounded-lg border px-2 py-1 text-right text-sm font-black {custom ? 'border-amber-400 bg-gray-950 text-amber-200' : 'border-gray-700 bg-gray-950 text-white'}"
							inputmode="decimal"
							placeholder={l.priceVat != null ? fmt(l.priceVat) : 'cena'}
							bind:value={draft[l.itemId]}
						/>
						{#if custom}
							<button class="rounded bg-gray-800 px-1.5 py-1 text-gray-300" title="Vrátit cenu z objednávky" onclick={() => (draft[l.itemId] = '')}>↺</button>
						{/if}
						<span class="ml-auto font-black text-white">{fp != null ? fmt(fp * l.qty) + ' Kč' : '?'}</span>
					</div>
					{#if below}<div class="mt-0.5 font-bold text-red-400">⚠ Pod nákupní cenou</div>{/if}
				</div>
			{/each}
		</div>

		<div class="border-t border-gray-800 p-2">
			{#if unknown.length}
				<div class="mb-1 text-xs font-bold text-amber-400">
					⚠ U {unknown.length} položek neznám cenu z objednávky (stažená starší verzí) – ve výdejce zůstane cena z Pohody.
				</div>
			{/if}
			<div class="mb-1.5 flex items-baseline justify-between text-sm">
				<span class="text-gray-400">Zboží s DPH:</span>
				<span>
					{#if Math.abs(totalNew - totalOrig) > 0.005}<span class="mr-2 text-gray-500 line-through">{fmt(totalOrig)}</span>{/if}
					<b class="text-lg text-white">{fmt(totalNew)} Kč</b>
				</span>
			</div>
			<button class="btn w-full bg-emerald-600 py-3 text-base font-black" disabled={saving || invalid.length > 0} onclick={save}>
				{saving ? 'Ukládám…' : 'Uložit ceny'}
			</button>
			<div class="mt-1 text-center text-[11px] text-gray-500">Ceny se použijí ve výdejce. Objednávka v Pohodě zůstane, jak je.</div>
		</div>
	{/if}
</div>
