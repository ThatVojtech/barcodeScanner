<script lang="ts">
	/**
	 * Products without a warehouse position (from the map). Most stock first, search by product,
	 * a product with flavours opens its flavours (only those without a position). Tapping a product
	 * opens the position window – scan the position QR or tap the map. A scanned EAN opens that product.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import ProductLocations from '$lib/components/ProductLocations.svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';

	type Entry =
		| { kind: 'group'; groupId: string; name: string; count: number; stock: number; thumbCode: string | null }
		| { kind: 'product'; id: number; code: string; name: string; stockQuantity: number; thumbCode: string | null };
	type Variant = { id: number; code: string; name: string; stockQuantity: number; label: string; thumbCode: string | null };
	type Prod = { id: number; code: string; name: string };

	let search = $state('');
	let onlyStock = $state(true);
	let entries = $state<Entry[]>([]);
	let more = $state(0);
	let counts = $state({ products: 0, inStock: 0 });
	let loading = $state(true);
	let group = $state<{ id: string; name: string; variants: Variant[] | null } | null>(null);
	let detail = $state<Prod | null>(null);
	let notice = $state('');
	let seq = 0;
	let timer: ReturnType<typeof setTimeout>;

	async function load() {
		const my = ++seq;
		loading = true;
		try {
			const r = await (await fetch(`/api/locations/unplaced?q=${encodeURIComponent(search.trim())}&stock=${onlyStock ? 1 : 0}`)).json();
			if (my !== seq) return;
			entries = r.entries ?? [];
			more = r.more ?? 0;
			counts = { products: r.products ?? 0, inStock: r.inStock ?? 0 };
		} catch (e) {
			if (my === seq) error((e as Error).message);
		} finally {
			if (my === seq) loading = false;
		}
	}
	async function loadGroup(id: string, name: string) {
		group = { id, name, variants: group?.id === id ? group.variants : null };
		try {
			const r = await (await fetch(`/api/locations/unplaced?group=${encodeURIComponent(id)}&stock=${onlyStock ? 1 : 0}`)).json();
			if (group?.id === id) group.variants = r.variants ?? [];
		} catch {
			if (group?.id === id) group.variants = [];
		}
	}
	function typed() {
		clearTimeout(timer);
		group = null;
		timer = setTimeout(load, 250);
	}
	function toggleStock() {
		onlyStock = !onlyStock;
		group = null;
		load();
	}
	onMount(load);

	async function closed() {
		const p = detail;
		detail = null;
		const placed = p ? ((await (await fetch(`/api/locations/product/${p.id}`)).json()).items ?? []) : [];
		if (p && placed.length) notice = `✔ ${p.name} → ${[...new Set(placed.map((x: { location: string }) => x.location))].join(', ')}`;
		await load();
		if (group) {
			await loadGroup(group.id, group.name);
			if (group?.variants && !group.variants.length) group = null;
		}
	}

	async function scanned(code: string) {
		const r = await (await fetch(`/api/barcodes/${encodeURIComponent(code)}`)).json();
		if (!r.found) {
			buzz();
			notice = `Neznámý EAN ${code}`;
			return;
		}
		ok();
		notice = '';
		detail = { id: r.product.id, code: r.product.code, name: r.product.name };
	}

	useBarcodeScanner({
		enabled: () => !detail,
		onScan: scanned,
		onKey: (k) => {
			if (k === '0') {
				if (group) group = null;
				else goto('/pozice');
			}
		}
	});
</script>

{#snippet thumb(code: string | null)}
	<div class="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white">
		{#if code}
			<img src="/api/thumb/{encodeURIComponent(code)}" alt="" loading="lazy" class="h-full w-full object-contain" />
		{/if}
	</div>
{/snippet}

<div class="flex h-[calc(100dvh-var(--top-bar,0px))] flex-col bg-black">
	<div class="flex flex-col gap-1.5 border-b border-gray-800 bg-gray-950 p-2">
		<div class="flex items-center gap-2">
			<a href="/pozice" class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black">←</a>
			<h1 class="flex-1 text-base font-black">📍 Bez pozice</h1>
			<span class="rounded bg-gray-800 px-1.5 py-0.5 text-[11px] text-gray-300">
				{onlyStock ? `skladem ${counts.inStock}` : `${counts.products} · skladem ${counts.inStock}`}
			</span>
		</div>
		<div class="flex gap-1.5">
			<input
				class="min-w-0 flex-1 rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-1 text-xs text-white placeholder-gray-500"
				placeholder="Hledat produkt…"
				bind:value={search}
				oninput={typed}
			/>
			<button
				type="button"
				class="rounded-lg px-2.5 py-1 text-xs font-bold {onlyStock ? 'bg-sky-500 text-black' : 'bg-gray-800 text-gray-200'}"
				onclick={toggleStock}>{onlyStock ? '✓ ' : ''}Jen skladem</button
			>
		</div>
		{#if notice}
			<div class="rounded bg-gray-900 px-2 py-1 text-xs text-emerald-300">{notice}</div>
		{/if}
	</div>

	<div class="flex flex-1 flex-col gap-1 overflow-auto p-1.5">
		{#if group}
			<div class="sticky top-0 z-10 flex items-center gap-2 rounded-lg bg-gray-900 px-2 py-1.5">
				<button type="button" class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black" onclick={() => (group = null)}>←</button>
				<div class="min-w-0 flex-1 text-xs leading-tight font-black text-amber-300">{group.name}</div>
			</div>
			{#if group.variants === null}
				<div class="p-3 text-center text-xs text-gray-400">Načítám varianty…</div>
			{:else}
				<div class="grid grid-cols-2 gap-1">
					{#each group.variants as v (v.id)}
						<button
							type="button"
							class="flex min-h-12 flex-col justify-center rounded-lg bg-gray-800 px-2 py-1.5 text-left active:bg-amber-600"
							onclick={() => (detail = { id: v.id, code: v.code, name: v.name })}
						>
							<span class="text-xs leading-tight font-black text-white">{v.label}</span>
							<span class="text-[10px] text-gray-400">{v.code} · <b class={v.stockQuantity > 0 ? 'text-white' : ''}>{v.stockQuantity} ks</b></span>
						</button>
					{:else}
						<div class="col-span-2 p-3 text-center text-xs text-gray-400">Všechny varianty už mají pozici 👍</div>
					{/each}
				</div>
			{/if}
		{:else}
			{#each entries as e (e.kind === 'group' ? 'g' + e.groupId : 'p' + e.id)}
				{@const stock = e.kind === 'group' ? e.stock : e.stockQuantity}
				<button
					type="button"
					class="flex items-center gap-2 rounded-xl bg-gray-900 p-1.5 text-left active:bg-blue-900"
					onclick={() => (e.kind === 'group' ? loadGroup(e.groupId, e.name) : (detail = { id: e.id, code: e.code, name: e.name }))}
				>
					{@render thumb(e.thumbCode)}
					<div class="min-w-0 flex-1">
						<div class="line-clamp-2 text-xs leading-snug font-bold text-white">{e.name}</div>
						<div class="text-[10px] text-gray-400">
							{#if e.kind === 'group'}<span class="text-amber-300">{e.count} variant bez pozice ›</span>{:else}<span class="font-mono">{e.code}</span>{/if}
						</div>
					</div>
					<div class="shrink-0 text-right">
						<div class="text-base font-black {stock > 0 ? 'text-white' : 'text-gray-500'}">{stock}</div>
						<div class="text-[10px] text-gray-500">ks</div>
					</div>
				</button>
			{:else}
				<div class="flex flex-1 items-center justify-center text-center text-sm text-gray-500">
					{loading ? 'Načítám…' : search.trim() ? 'Nic neodpovídá hledání.' : onlyStock ? '🎉 Všechno zboží skladem má pozici.' : '🎉 Všechny produkty mají pozici.'}
				</div>
			{/each}
			{#if more}
				<div class="p-2 text-center text-[11px] text-gray-500">… a dalších {more} – zúž hledáním</div>
			{/if}
			<div class="p-1 text-center text-[11px] text-gray-500">Klepni na produkt nebo pípni jeho EAN → pak QR pozice nebo klepni do mapy.</div>
		{/if}
	</div>
</div>

{#if detail}
	{#key detail.id}
		<ProductLocations product={detail} onclose={closed} />
	{/key}
{/if}
