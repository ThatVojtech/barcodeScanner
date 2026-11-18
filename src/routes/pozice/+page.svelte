<script lang="ts">
	import ProductName from '$lib/components/ProductName.svelte';
	/**
	 * Warehouse map. Scan a position QR (or tap the map) -> it lights up and its products are listed.
	 * "Nahrávat produkty sem" = loading mode: every scanned product is put on that position
	 * (box EAN = box, single EAN = single packages); already there -> green notice; somewhere else ->
	 * asks whether to move it; an unknown EAN asks right here which product it is (search by product →
	 * flavour) and then puts it here. "Nahráno teď" lists what was loaded in this round.
	 * Outside loading mode a scanned product shows where it is; a scanned position lists what's there.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import WarehouseMap from '$lib/components/WarehouseMap.svelte';
	import ProductLocations from '$lib/components/ProductLocations.svelte';
	import LearnModal from '$lib/components/LearnModal.svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';
	import { getLocation, parseLocation } from '$lib/warehouse/layout';
	import type { BrandColor } from '$lib/warehouse/brands';
	import { scanQueue } from '$lib/scanQueue';

	const netErr = (e: unknown) => error('Chyba spojení: ' + (e as Error).message);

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
	let loadMode = $state(false);
	// the scanned product already has a position somewhere else
	let conflict = $state<{ barcode: string; product: { id: number; code: string; name: string }; unit: 'kus' | 'krabice'; pack: number; elsewhere: any[] } | null>(null);
	const unitText = (u: string) => (u === 'krabice' ? '📦 krabice' : '🧴 kusy');
	/** unknown EAN scanned while loading: which product is it? */
	let learning = $state('');
	/** what was loaded into the active position in this round (newest first) */
	type Done = { n: number; name: string; unit: string; what: 'new' | 'here' | 'moved'; from?: string };
	let session = $state<Done[]>([]);
	let doneN = 0;
	const logDone = (d: Omit<Done, 'n'>) => (session = [{ ...d, n: ++doneN }, ...session].slice(0, 50));

	const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
	const usedBrands = $derived([...new Set(items.map((i) => i.brand))].map((k) => brands[k]).filter(Boolean));

	async function loadMap() {
		const r = await (await fetch('/api/locations')).json();
		items = r.items;
		brands = r.brands;
	}
	async function select(code: string) {
		if (code !== active) session = [];
		active = code;
		notice = '';
		try {
			const r = await (await fetch(`/api/locations/${encodeURIComponent(code)}`)).json();
			if (r.ok && active === code) here = r.items;
			else if (!r.ok) error(r.message ?? 'Pozici se nepodařilo načíst');
		} catch (e) {
			netErr(e);
		}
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
				if (loadMode) logDone({ name: r.product.name, unit: r.unit, what: r.added ? 'new' : 'here' });
				loadMap();
			} else if (r.unknown) {
				buzz();
				if (loadMode) learning = barcode;
				else notice = `Neznámý EAN ${barcode} – nejdřív ho nauč v Info & EANy`;
			} else error(r.message);
		} catch (e) {
			netErr(e);
		} finally {
			busy = false;
		}
	}

	/** loading mode: put the scanned product on the active position */
	async function loadProduct(barcode: string) {
		if (!active || busy) return;
		busy = true;
		try {
			const r = await (await fetch(`/api/barcodes/${encodeURIComponent(barcode)}`)).json();
			if (!r.found) {
				buzz();
				notice = '';
				learning = barcode; // which product is it? then it's put here
				return;
			}
			const pack = r.barcode?.multiplier ?? 1;
			const unit: 'kus' | 'krabice' = pack > 1 ? 'krabice' : 'kus';
			const pl: any[] = (await (await fetch(`/api/locations/product/${r.product.id}`)).json()).items;
			if (pl.some((p) => p.location === active && p.unit === unit)) {
				ok();
				notice = `✔ ${r.product.name} už tu je (${unitText(unit)})`;
				logDone({ name: r.product.name, unit, what: 'here' });
				return;
			}
			const elsewhere = pl.filter((p) => p.location !== active);
			if (elsewhere.length) {
				conflict = { barcode, product: r.product, unit, pack, elsewhere };
				return;
			}
		} catch (e) {
			netErr(e);
			return;
		} finally {
			busy = false;
		}
		await place(barcode);
	}

	async function moveHere() {
		const c = conflict;
		if (!c || !active) return;
		conflict = null;
		const same = c.elsewhere.find((p) => p.unit === c.unit);
		if (!same) return place(c.barcode);
		let r;
		try {
			r = await (
				await fetch(`/api/locations/item/${same.id}`, {
					method: 'PATCH',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ location: active })
				})
			).json();
		} catch (e) {
			return netErr(e);
		}
		if (!r.ok) return error(r.message);
		ok();
		await select(active);
		notice = `↔ ${c.product.name}: ${same.location} → ${active}`;
		logDone({ name: c.product.name, unit: c.unit, what: 'moved', from: same.location });
		loadMap();
	}

	function goToPlace(code: string) {
		conflict = null;
		loadMode = false;
		select(code);
	}

	async function showProduct(barcode: string) {
		let r;
		try {
			r = await (await fetch(`/api/barcodes/${encodeURIComponent(barcode)}`)).json();
		} catch (e) {
			return netErr(e);
		}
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
		let r;
		try {
			r = await (await fetch(`/api/locations/item/${it.id}`, { method: 'DELETE' })).json();
		} catch (e) {
			return netErr(e);
		}
		if (!r.ok) return error(r.message);
		here = r.items;
		notice = `✕ ${it.name} odebrán z ${it.location}`;
		ok();
		loadMap();
	}

	// scans wait in line (slow Wi-Fi, or a "move it here?" question open) instead of being lost
	const queue = scanQueue(
		async (raw) => {
			const code = parseLocation(raw);
			if (code) {
				ok();
				await select(code);
				if (loadMode) notice = `📥 Teď nahráváš do ${code}`;
			} else if (active && loadMode) await loadProduct(raw);
			else if (!detail) await showProduct(raw); // just looking: one product card at a time
		},
		{ wait: () => busy || !!conflict || !!learning, onQueued: (n) => (notice = `⏳ ukládám pípnutí… (${n} čeká)`) }
	);
	useBarcodeScanner({
		enabled: () => !detail && !conflict && !learning,
		onScan: (raw) => {
			if (!queue.push(raw)) error('Moc pípnutí najednou – počkej, až se uloží, a pípni znovu');
		},
		onKey: (k) => {
			if (k === '0') {
				if (loadMode) loadMode = false;
				else if (active) {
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
		<a href="/" class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black">←</a>
		<div class="min-w-0 flex-1 text-base font-black">📍 Mapa skladu</div>
		<a href="/pozice/bez-pozice" class="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-black text-black">❓ Bez pozice</a>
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

	<!-- with a position open the list gets most of the screen, the map stays small above it -->
	<WarehouseMap class={active ? 'h-[30%] min-h-32 flex-none' : 'min-h-0 flex-1'} {items} {brands} highlight={active ? [active] : []} onpick={(c) => select(c)} />

	<div class="flex flex-col gap-1.5 overflow-auto {active ? 'min-h-0 flex-1' : 'max-h-[42%]'}">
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
				{#if loadMode}
					<div class="mt-1 flex items-center gap-2 rounded-lg bg-emerald-600 px-2 py-1.5">
						<span class="flex-1 text-sm font-black text-white"
							>📥 Nahrávám sem – pípej všechno, co tu leží (EAN krabice = krabice). Neznámý EAN se zeptá, co je to za produkt.</span
						>
						<button type="button" class="rounded bg-black/30 px-2.5 py-1 text-xs font-black text-white" onclick={() => (loadMode = false)}>Hotovo</button>
					</div>
				{:else}
					<button type="button" class="mt-1.5 w-full rounded-lg bg-emerald-600 py-2 text-sm font-black text-white" onclick={() => ((loadMode = true), (notice = ''))}
						>📥 Nahrávat produkty sem</button
					>
					<div class="mt-0.5 text-center text-[11px] text-emerald-200/80">Bez nahrávání pípnutý produkt jen ukáže, kde leží.</div>
				{/if}
			</div>
			{#if loadMode && session.length}
				<div class="rounded-xl bg-gray-900 p-1.5">
					<div class="mb-1 text-[11px] font-black tracking-wide text-emerald-300 uppercase">Nahráno teď ({session.length})</div>
					{#each session as d (d.n)}
						<div class="flex items-center gap-1.5 border-t border-gray-800 py-1 text-xs first:border-t-0">
							<span class="w-5 shrink-0 text-center">{d.what === 'new' ? '✅' : d.what === 'moved' ? '↔' : '✔'}</span>
							<span class="min-w-0 flex-1 font-bold break-words">{d.name}</span>
							<span class="shrink-0 text-[10px] text-gray-400"
								>{d.unit === 'krabice' ? '📦' : '🧴'} {d.what === 'new' ? 'přidáno' : d.what === 'moved' ? `z ${d.from}` : 'už tu bylo'}</span
							>
						</div>
					{/each}
				</div>
			{/if}
			<div class="px-1 text-[11px] font-black tracking-wide text-gray-400 uppercase">
				{here.length ? `V pozici ${active} je ${here.length} ${here.length === 1 ? 'položka' : here.length < 5 ? 'položky' : 'položek'}` : ''}
			</div>
			{#each here as it (it.id)}
				<div class="flex items-center gap-1.5 rounded-xl bg-gray-900 p-1.5">
					<span class="inline-block h-6 w-3 shrink-0 rounded-sm" style="background:{hex(brands[it.brand]?.body ?? 0xb08a5a)};border-top:6px solid {hex(brands[it.brand]?.top ?? 0xb08a5a)}"></span>
					<button
						type="button"
						class="min-w-0 flex-1 text-left"
						onclick={() => (detail = { product: { id: it.productId, code: it.code, name: it.name }, unit: it.unit })}
					>
						<ProductName name={it.name} code={it.code} />
						<div class="mt-0.5 text-[10px] text-gray-400">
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

{#if conflict}
	<div class="fixed inset-0 z-40 flex flex-col justify-end bg-black/80 p-2">
		<div class="flex flex-col gap-2 rounded-xl border border-amber-500/60 bg-gray-900 p-3">
			<div class="text-base font-black text-amber-300">Tento produkt už je jinde</div>
			<div class="text-sm font-bold">{conflict.product.name}</div>
			<div class="flex flex-col gap-1">
				{#each conflict.elsewhere as p (p.id)}
					<button type="button" class="flex items-center gap-2 rounded-lg bg-black/40 px-2.5 py-2 text-left" onclick={() => goToPlace(p.location)}>
						<span class="font-mono text-lg font-black text-teal-300">📍 {p.location}</span>
						<span class="flex-1 text-xs text-gray-300">{unitText(p.unit)}</span>
						<span class="text-xs font-black text-sky-300">ukázat →</span>
					</button>
				{/each}
			</div>
			<div class="text-sm text-gray-300">Chceš změnit pozici na <b class="font-mono text-emerald-300">{active}</b>?</div>
			<button type="button" class="rounded-lg bg-emerald-600 py-2.5 text-base font-black text-white" onclick={moveHere}>
				↔ {conflict.elsewhere.some((p) => p.unit === conflict?.unit) ? `Přesunout sem (${unitText(conflict.unit)})` : `Přidat sem (${unitText(conflict.unit)})`}
			</button>
			{#if conflict.elsewhere.some((p) => p.unit === conflict?.unit)}
				<button
					type="button"
					class="rounded-lg bg-gray-800 py-2 text-sm font-black"
					onclick={() => {
						const b = conflict?.barcode;
						conflict = null;
						if (b) place(b);
					}}>+ Nechat i tam a přidat sem</button
				>
			{/if}
			<button type="button" class="rounded-lg bg-gray-800 py-2 text-sm font-black text-gray-400" onclick={() => (conflict = null)}>Zrušit</button>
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
			if (active && loadMode) loadProduct(c);
			else showProduct(c);
		}}
	/>
{/if}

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
