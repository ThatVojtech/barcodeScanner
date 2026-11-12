<script lang="ts">
	/**
	 * Warehouse map. Scan a position QR (or tap the map) -> it lights up, its products are listed,
	 * then every scanned product is put there (a box EAN puts a box, a single EAN single packages).
	 * Scanning a product with no position chosen shows where it is.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import WarehouseMap from '$lib/components/WarehouseMap.svelte';
	import ProductLocations from '$lib/components/ProductLocations.svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';
	import { getLocation, parseLocation } from '$lib/warehouse/layout';
	import type { BrandColor } from '$lib/warehouse/brands';

	/* eslint-disable @typescript-eslint/no-explicit-any */
	let items = $state<any[]>([]);
	let brands = $state<Record<string, BrandColor>>({});
	let active = $state<string | null>(null);
	let here = $state<any[]>([]);
	let notice = $state('');
	let busy = $state(false);
	let legend = $state(false);
	let armed = $state<number | null>(null);
	let detail = $state<{ product: { id: number; code: string; name: string }; unit: 'kus' | 'krabice' } | null>(null);

	const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
	const usedBrands = $derived([...new Set(items.map((i) => i.brand))].map((k) => brands[k]).filter(Boolean));

	async function loadMap() {
		const r = await (await fetch('/api/locations')).json();
		items = r.items;
		brands = r.brands;
	}
	async function select(code: string) {
		active = code;
		notice = '';
		const r = await (await fetch(`/api/locations/${encodeURIComponent(code)}`)).json();
		if (r.ok && active === code) here = r.items;
	}

	async function place(barcode: string) {
		if (!active || busy) return;
		busy = true;
		try {
			const r = await (
				await fetch(`/api/locations/${encodeURIComponent(active)}`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ barcode })
				})
			).json();
			if (r.ok) {
				ok();
				notice = r.message;
				here = r.items;
				loadMap();
			} else if (r.unknown) {
				buzz();
				notice = `Neznámý EAN ${barcode} – nejdřív ho nauč v Info & EANy`;
			} else error(r.message);
		} finally {
			busy = false;
		}
	}

	async function showProduct(barcode: string) {
		const r = await (await fetch(`/api/barcodes/${encodeURIComponent(barcode)}`)).json();
		if (!r.found) {
			buzz();
			notice = `Neznámý EAN ${barcode}`;
			return;
		}
		ok();
		detail = { product: r.product, unit: (r.barcode?.multiplier ?? 1) > 1 ? 'krabice' : 'kus' };
	}

	async function remove(it: any) {
		if (armed !== it.id) {
			armed = it.id;
			setTimeout(() => armed === it.id && (armed = null), 3500);
			return;
		}
		armed = null;
		const r = await (await fetch(`/api/locations/item/${it.id}`, { method: 'DELETE' })).json();
		if (!r.ok) return error(r.message);
		here = r.items;
		notice = `✕ ${it.name} odebrán z ${it.location}`;
		ok();
		loadMap();
	}

	useBarcodeScanner({
		enabled: () => !detail,
		onScan: (raw) => {
			const code = parseLocation(raw);
			if (code) {
				ok();
				select(code);
			} else if (active) place(raw);
			else showProduct(raw);
		},
		onKey: (k) => {
			if (k === '0') {
				if (active) {
					active = null;
					here = [];
				} else goto('/');
			}
		}
	});

	onMount(() => {
		loadMap().catch((e) => error((e as Error).message));
		const c = parseLocation(page.url.searchParams.get('loc') ?? '');
		if (c) select(c);
	});
</script>

<div class="flex h-[calc(100dvh-var(--top-bar,0px))] flex-col gap-1.5 p-2">
	<div class="flex items-center gap-2">
		<a href="/" class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black">←</a>
		<div class="min-w-0 flex-1 text-base font-black">📍 Mapa skladu</div>
		<button type="button" class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-black" onclick={() => (legend = !legend)}>🎨 Značky</button>
	</div>

	{#if legend}
		<div class="flex flex-wrap gap-1 rounded-xl bg-gray-900 p-1.5">
			{#each usedBrands as b (b.key)}
				<span class="flex items-center gap-1 rounded bg-black/30 px-1.5 py-0.5 text-[11px] font-bold">
					<span class="inline-block h-3 w-3 rounded-sm" style="background:{hex(b.body)};border-top:4px solid {hex(b.top)}"></span>{b.name}
				</span>
			{:else}
				<span class="text-xs text-gray-500">Zatím nikde nic neleží.</span>
			{/each}
		</div>
	{/if}

	<WarehouseMap class="min-h-0 flex-1" {items} {brands} highlight={active ? [active] : []} onpick={(c) => select(c)} />

	<div class="flex max-h-[42%] flex-col gap-1.5 overflow-auto">
		{#if notice}
			<div class="rounded bg-gray-900 px-2 py-1 text-xs text-emerald-300">{notice}</div>
		{/if}
		{#if active}
			<div class="rounded-xl bg-emerald-950 p-2 ring-1 ring-emerald-600">
				<div class="flex items-baseline gap-2">
					<span class="font-mono text-xl font-black text-emerald-300">{active}</span>
					<span class="min-w-0 flex-1 truncate text-xs text-gray-300">{getLocation(active)?.label}</span>
					<button type="button" class="rounded bg-black/40 px-2 py-0.5 text-xs font-black" onclick={() => ((active = null), (here = []))}>✕</button>
				</div>
				<div class="mt-0.5 text-xs font-bold text-emerald-200">Pípni produkt → uloží se sem (EAN krabice = krabice)</div>
			</div>
			{#each here as it (it.id)}
				<div class="flex items-center gap-1.5 rounded-xl bg-gray-900 p-1.5">
					<span class="inline-block h-6 w-3 shrink-0 rounded-sm" style="background:{hex(brands[it.brand]?.body ?? 0xb08a5a)};border-top:6px solid {hex(brands[it.brand]?.top ?? 0xb08a5a)}"></span>
					<button
						type="button"
						class="min-w-0 flex-1 text-left"
						onclick={() => (detail = { product: { id: it.productId, code: it.code, name: it.name }, unit: it.unit })}
					>
						<div class="truncate text-xs font-bold">{it.name}</div>
						<div class="text-[10px] text-gray-400">
							<span class="font-mono">{it.code}</span> · {it.unit === 'krabice' ? `📦 krabice${it.pack > 1 ? ` po ${it.pack} ks` : ''}` : '🧴 kusy'}
						</div>
					</button>
					<button
						type="button"
						class="rounded-lg px-2.5 py-1.5 text-xs font-black {armed === it.id ? 'bg-red-600 text-white' : 'bg-gray-800 text-gray-300'}"
						onclick={() => remove(it)}>{armed === it.id ? 'Opravdu?' : '✕'}</button
					>
				</div>
			{:else}
				<div class="text-center text-xs text-gray-500">Tady zatím nic není.</div>
			{/each}
		{:else}
			<div class="rounded-xl bg-gray-900 p-2 text-center text-xs text-gray-400">
				Naskenuj QR pozice nebo klepni na regál.<br />Pípnutím produktu uvidíš, kde leží.
			</div>
		{/if}
	</div>
</div>

{#if detail}
	{#key detail.product.id}
		<ProductLocations
			product={detail.product}
			unit={detail.unit}
			onclose={() => {
				detail = null;
				loadMap();
				if (active) select(active);
			}}
		/>
	{/key}
{/if}
