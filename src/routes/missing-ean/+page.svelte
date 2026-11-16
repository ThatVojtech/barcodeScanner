<script lang="ts">
	import { goto } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';
	import EanCheckMenu from '$lib/components/EanCheckMenu.svelte';
	import { CHECKSUM_MSG, eanChecksumOk, eanProblem } from '$lib/ean';

	let { data } = $props();
	type P = (typeof data.products)[number];

	// svelte-ignore state_referenced_locally
	let list = $state<P[]>(data.products);
	let sort = $state<'alpha' | 'stock'>('stock');
	let search = $state('');
	let assigning = $state<P | null>(null);
	let busy = $state(false);
	let lastMsg = $state('');
	/** a code with a wrong check digit is saved only when scanned twice in a row */
	let checksumArmed = '';

	const visible = $derived.by(() => {
		const q = search.trim().toLowerCase();
		const base = q
			? list.filter((p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q))
			: list;
		return [...base].sort((a, b) =>
			sort === 'stock'
				? b.stockQuantity - a.stockQuantity || a.name.localeCompare(b.name, 'cs')
				: a.name.localeCompare(b.name, 'cs')
		);
	});
	const inStock = $derived(list.filter((p) => p.stockQuantity > 0).length);

	async function assign(code: string) {
		const p = assigning;
		if (!p || busy) return;
		const bad = eanProblem(code);
		if (bad) {
			error(bad);
			return;
		}
		const allowBadChecksum = !eanChecksumOk(code) && checksumArmed === code;
		if (!eanChecksumOk(code) && !allowBadChecksum) {
			checksumArmed = code;
			buzz();
			lastMsg = `⚠ ${code}: ${CHECKSUM_MSG} Když sedí, pípni ho znovu.`;
			return;
		}
		checksumArmed = '';
		busy = true;
		try {
			const r = await (
				await fetch('/api/barcodes', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ barcode: code, productId: p.id, multiplier: 1, label: 'Kus', allowBadChecksum })
				})
			).json();
			if (!r.ok) {
				error(r.error || 'EAN se nepodařilo uložit');
				return;
			}
			ok();
			list = list.filter((x) => x.id !== p.id);
			lastMsg = `✔ ${code} → ${p.code}${r.queuedForPohoda ? ' (do Pohody ve frontě)' : r.syncedImmediately ? ' (zapsáno i do Pohody)' : ''}`;
			assigning = null;
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		} finally {
			busy = false;
		}
	}

	useBarcodeScanner({
		onScan: (code) => {
			if (assigning) assign(code);
			else {
				buzz();
				lastMsg = 'Nejdřív klepni na produkt, ke kterému EAN patří';
			}
		},
		onKey: (k) => {
			if (k === '0') {
				if (assigning) assigning = null;
				else goto('/lookup');
			} else if (k === '1' && !assigning) sort = sort === 'stock' ? 'alpha' : 'stock';
		}
	});
</script>

<div class="flex h-[calc(100dvh-var(--top-bar,0px))] flex-col bg-black">
	<div class="flex flex-col gap-1.5 border-b border-gray-800 bg-gray-950 p-2">
		<div class="flex items-center gap-2">
			<a href="/lookup" class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black">←</a>
			<h1 class="flex-1 text-base font-black">Produkty bez EANu</h1>
			<span class="rounded bg-gray-800 px-1.5 py-0.5 text-[11px] text-gray-300">
				{list.length} · skladem {inStock}
			</span>
			<EanCheckMenu current="/missing-ean" />
		</div>
		<div class="flex gap-1.5">
			<input
				class="min-w-0 flex-1 rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-1 text-xs text-white placeholder-gray-500"
				placeholder="Filtrovat název / kód…"
				bind:value={search}
			/>
			<button
				type="button"
				class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold text-gray-200"
				onclick={() => (sort = sort === 'stock' ? 'alpha' : 'stock')}
			>
				[1] {sort === 'stock' ? 'Dle skladu' : 'A–Z'}
			</button>
		</div>
		{#if lastMsg}
			<div class="rounded bg-gray-900 px-2 py-1 text-xs text-emerald-300">{lastMsg}</div>
		{/if}
	</div>

	<div class="flex flex-1 flex-col gap-1 overflow-auto p-1.5">
		{#each visible as p (p.id)}
			<button
				type="button"
				class="flex items-center gap-2 rounded-xl bg-gray-900 p-1.5 text-left active:bg-blue-900"
				onclick={() => (assigning = p)}
			>
				<div class="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white">
					<img
						src="/api/thumb/{encodeURIComponent(p.code)}"
						alt=""
						loading="lazy"
						class="h-full w-full object-contain"
						onerror={(e) => ((e.currentTarget as HTMLImageElement).hidden = true)}
					/>
				</div>
				<div class="min-w-0 flex-1">
					<div class="line-clamp-2 text-xs font-bold leading-snug text-white">{p.name}</div>
					<div class="font-mono text-[10px] text-gray-400">
						{p.code}
						{#if p.pohodaEan}<span class="text-amber-400"> · v Pohodě {p.pohodaEan} (sdílený?)</span>{/if}
					</div>
				</div>
				<div class="shrink-0 text-right">
					<div class="text-base font-black {p.stockQuantity > 0 ? 'text-white' : 'text-gray-500'}">
						{p.stockQuantity}
					</div>
					<div class="text-[10px] text-gray-500">ks</div>
				</div>
			</button>
		{:else}
			<div class="flex flex-1 items-center justify-center text-center text-sm text-gray-500">
				{list.length ? 'Nic neodpovídá filtru.' : '🎉 Všechny produkty mají EAN.'}
			</div>
		{/each}
	</div>
</div>

{#if assigning}
	<div class="fixed inset-0 z-30 flex flex-col justify-center gap-3 bg-gray-950 p-4 text-center">
		<div class="mx-auto flex h-28 w-28 items-center justify-center overflow-hidden rounded-xl bg-white">
			<img
				src="/api/thumb/{encodeURIComponent(assigning.code)}"
				alt=""
				class="h-full w-full object-contain"
				onerror={(e) => ((e.currentTarget as HTMLImageElement).hidden = true)}
			/>
		</div>
		<div class="text-base font-black leading-snug">{assigning.name}</div>
		<div class="font-mono text-xs text-gray-400">{assigning.code} · skladem {assigning.stockQuantity} ks</div>
		<div class="rounded-xl bg-blue-800 p-3 text-xl font-black">
			{busy ? 'Ukládám…' : '📷 Pípni EAN (1 kus)'}
		</div>
		<div class="text-[11px] text-gray-500">Krabicový EAN přiřaď přes Info o produktu.</div>
		<button class="btn bg-gray-700" disabled={busy} onclick={() => (assigning = null)}>[0] Zrušit</button>
	</div>
{/if}
