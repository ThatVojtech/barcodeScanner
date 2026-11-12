<script lang="ts">
	/**
	 * Full-screen window "where is this product": its positions on the map (single packages and boxes
	 * can be in different places), add / move / remove a position by scanning a QR or tapping the map.
	 * mode 'ask' = "Kde je zboží?" after a scan in picking (starts in adding, can be skipped).
	 */
	import { onDestroy, onMount } from 'svelte';
	import WarehouseMap from './WarehouseMap.svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error, ui } from '$lib/feedback.svelte';
	import { getLocation, parseLocation } from '$lib/warehouse/layout';
	import type { BrandColor } from '$lib/warehouse/brands';

	type Placement = { id: number; location: string; unit: 'kus' | 'krabice'; pack: number; productId: number; brand: string; operatorCode: string | null; createdAt: string };
	let {
		product,
		unit: startUnit = 'kus',
		mode = 'view',
		onclose,
		onchange
	}: {
		product: { id: number; code: string; name: string };
		unit?: 'kus' | 'krabice';
		mode?: 'view' | 'ask';
		onclose: () => void;
		onchange?: (placements: Placement[]) => void;
	} = $props();

	let placements = $state<Placement[]>([]);
	/* eslint-disable @typescript-eslint/no-explicit-any */
	let mapItems = $state<any[]>([]);
	let brands = $state<Record<string, BrandColor>>({});
	let loaded = $state(false);
	let selected = $state<number | null>(null);
	// what a scanned / tapped position does
	// svelte-ignore state_referenced_locally
	let action = $state<{ kind: 'add'; unit: 'kus' | 'krabice' } | { kind: 'move'; id: number } | null>(mode === 'ask' ? { kind: 'add', unit: startUnit } : null);
	let pending = $state<string | null>(null);
	let armedDelete = $state<number | null>(null);
	let busy = $state(false);
	let notice = $state('');

	const unitText = (u: string) => (u === 'krabice' ? 'krabice' : 'kusy');
	const unitIcon = (u: string) => (u === 'krabice' ? '📦' : '🧴');

	const highlight = $derived.by(() => {
		if (pending) return [pending];
		if (selected !== null) {
			const p = placements.find((x) => x.id === selected);
			if (p) return [p.location];
		}
		return [...new Set(placements.map((p) => p.location))];
	});
	const moving = $derived(action?.kind === 'move' ? placements.find((p) => p.id === (action as { id: number }).id) : null);

	async function load() {
		const [mine, all] = await Promise.all([
			fetch(`/api/locations/product/${product.id}`).then((r) => r.json()),
			fetch('/api/locations').then((r) => r.json())
		]);
		placements = mine.items;
		mapItems = all.items;
		brands = all.brands;
		loaded = true;
		if (mode === 'view' && !placements.length) action = { kind: 'add', unit: startUnit };
	}
	async function refreshMap() {
		const all = await fetch('/api/locations').then((r) => r.json());
		mapItems = all.items;
		brands = all.brands;
	}

	async function save(code: string) {
		if (busy || !action) return;
		busy = true;
		try {
			if (action.kind === 'add') {
				const r = await (
					await fetch(`/api/locations/${encodeURIComponent(code)}`, {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ productId: product.id, unit: action.unit })
					})
				).json();
				if (!r.ok) return error(r.message);
				placements = (await (await fetch(`/api/locations/product/${product.id}`)).json()).items;
				notice = r.message;
			} else {
				const from = moving?.location;
				const r = await (
					await fetch(`/api/locations/item/${action.id}`, {
						method: 'PATCH',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ location: code })
					})
				).json();
				if (!r.ok) return error(r.message);
				placements = r.placements;
				notice = `↔ Přesunuto ${from} → ${code}`;
			}
			ok();
			pending = null;
			action = null;
			selected = null;
			onchange?.(placements);
			refreshMap();
			if (mode === 'ask') setTimeout(onclose, 700);
		} catch (e) {
			error((e as Error).message);
		} finally {
			busy = false;
		}
	}

	async function remove(p: Placement) {
		if (armedDelete !== p.id) {
			armedDelete = p.id;
			setTimeout(() => armedDelete === p.id && (armedDelete = null), 3500);
			return;
		}
		armedDelete = null;
		const r = await (await fetch(`/api/locations/item/${p.id}`, { method: 'DELETE' })).json();
		if (!r.ok) return error(r.message);
		placements = r.placements;
		notice = `✕ Odebráno z ${p.location}`;
		selected = null;
		ok();
		onchange?.(placements);
		refreshMap();
	}

	function startAdd(unit: 'kus' | 'krabice') {
		action = { kind: 'add', unit };
		pending = null;
		selected = null;
		notice = '';
	}
	function startMove(p: Placement) {
		action = { kind: 'move', id: p.id };
		pending = null;
		selected = p.id;
		notice = '';
	}
	function cancel() {
		action = null;
		pending = null;
	}

	function onpick(code: string) {
		if (action) {
			pending = code; // tapping can miss – confirm with a button
			return;
		}
		const p = placements.find((x) => x.location === code);
		selected = p ? (selected === p.id ? null : p.id) : null;
	}

	useBarcodeScanner({
		overlay: true,
		onScan: (raw) => {
			const code = parseLocation(raw);
			if (!code) {
				buzz();
				notice = `„${raw}“ není QR pozice – naskenuj štítek na regálu`;
				return;
			}
			// scanning is unambiguous: save right away (with nothing chosen, a scan adds the position)
			if (!action) action = { kind: 'add', unit: startUnit };
			save(code);
		},
		onKey: (k) => {
			if (k === 'Escape' || k === '0') onclose();
		}
	});

	onMount(() => {
		ui.overlay = true;
		load().catch((e) => error((e as Error).message));
	});
	onDestroy(() => (ui.overlay = false));
</script>

<div class="fixed inset-0 z-30 flex flex-col bg-gray-950 p-2" style="padding-top: max(0.5rem, env(safe-area-inset-top))">
	<div class="flex items-start gap-2 pb-1.5">
		<div class="min-w-0 flex-1">
			<div class="text-base font-black leading-tight">{mode === 'ask' ? '📍 Kde je zboží?' : '📍 Pozice produktu'}</div>
			<div class="truncate text-xs text-gray-400"><span class="font-mono">{product.code}</span> · {product.name}</div>
		</div>
		<button type="button" class="rounded-lg bg-gray-800 px-3 py-1.5 text-sm font-black" onclick={onclose}>{mode === 'ask' ? 'Přeskočit' : '✕'}</button>
	</div>

	<WarehouseMap class="min-h-0 flex-1" items={mapItems} {brands} {highlight} {onpick} />

	<div class="mt-1.5 flex max-h-[46%] flex-col gap-1.5 overflow-auto">
		{#if notice}
			<div class="rounded bg-gray-900 px-2 py-1 text-xs text-emerald-300">{notice}</div>
		{/if}

		{#if action}
			<div class="rounded-xl bg-sky-950 p-2 ring-1 ring-sky-600">
				<div class="text-sm font-black text-sky-100">
					{#if action.kind === 'move' && moving}
						↔ Přesunout {unitText(moving.unit)} z {moving.location} – kam?
					{:else}
						Kam? Naskenuj QR pozice, nebo klepni na mapě
					{/if}
				</div>
				{#if action.kind === 'add'}
					<div class="mt-1.5 grid grid-cols-2 gap-1">
						{#each ['kus', 'krabice'] as u (u)}
							<button
								type="button"
								class="rounded-lg px-2 py-1.5 text-sm font-black {action.unit === u ? 'bg-sky-500 text-black' : 'bg-gray-800 text-gray-300'}"
								onclick={() => action?.kind === 'add' && (action = { kind: 'add', unit: u as 'kus' | 'krabice' })}
								>{unitIcon(u)} {u === 'kus' ? 'Kusy (jednotlivě)' : 'Celé krabice'}</button
							>
						{/each}
					</div>
				{/if}
				{#if pending}
					<div class="mt-1.5 rounded-lg bg-black/40 p-1.5 text-xs text-gray-200">
						<span class="font-mono text-base font-black text-emerald-300">{pending}</span> · {getLocation(pending)?.label}
					</div>
					<div class="mt-1.5 grid grid-cols-[2fr_1fr] gap-1">
						<button type="button" class="rounded-lg bg-emerald-600 py-2 text-sm font-black text-white" disabled={busy} onclick={() => pending && save(pending)}
							>✔ Uložit sem</button
						>
						<button type="button" class="rounded-lg bg-gray-800 py-2 text-sm font-black" onclick={() => (pending = null)}>Jiné místo</button>
					</div>
				{:else if placements.length || action.kind === 'move'}
					<button type="button" class="mt-1.5 w-full rounded-lg bg-gray-800 py-1.5 text-xs font-black text-gray-300" onclick={cancel}>Zrušit</button>
				{/if}
			</div>
		{/if}

		{#if loaded && placements.length}
			{#each placements as p (p.id)}
				{@const sel = selected === p.id || (action?.kind === 'move' && action.id === p.id)}
				<div class="flex items-center gap-1.5 rounded-xl p-1.5 {sel ? 'bg-emerald-900/70 ring-1 ring-emerald-500' : 'bg-gray-900'}">
					<button type="button" class="min-w-0 flex-1 text-left" onclick={() => (selected = selected === p.id ? null : p.id)}>
						<div class="flex items-baseline gap-1.5">
							<span class="font-mono text-base font-black">{p.location}</span>
							<span class="text-xs font-bold text-gray-300">{unitIcon(p.unit)} {unitText(p.unit)}{p.unit === 'krabice' && p.pack > 1 ? ` po ${p.pack} ks` : ''}</span>
						</div>
						<div class="truncate text-[11px] text-gray-400">{getLocation(p.location)?.label ?? ''}</div>
					</button>
					{#if !action}
						<button type="button" class="rounded-lg bg-sky-700 px-2.5 py-1.5 text-xs font-black text-white" onclick={() => startMove(p)}>↔ Přesunout</button>
						<button
							type="button"
							class="rounded-lg px-2.5 py-1.5 text-xs font-black {armedDelete === p.id ? 'bg-red-600 text-white' : 'bg-gray-800 text-gray-300'}"
							onclick={() => remove(p)}>{armedDelete === p.id ? 'Opravdu?' : '✕'}</button
						>
					{/if}
				</div>
			{/each}
		{:else if loaded && !action}
			<div class="text-center text-xs text-gray-500">Zatím nemá žádnou pozici.</div>
		{/if}

		{#if loaded && !action}
			<div class="grid grid-cols-2 gap-1">
				<button type="button" class="rounded-lg bg-gray-800 py-2 text-xs font-black" onclick={() => startAdd('kus')}>+ 🧴 Pozice pro kusy</button>
				<button type="button" class="rounded-lg bg-gray-800 py-2 text-xs font-black" onclick={() => startAdd('krabice')}>+ 📦 Pozice pro krabice</button>
			</div>
		{/if}
	</div>
</div>
