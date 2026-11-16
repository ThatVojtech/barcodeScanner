<script lang="ts">
	import { goto } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import EanCheckMenu from '$lib/components/EanCheckMenu.svelte';

	let { data } = $props();

	let search = $state('');
	let onlyStock = $state(false);

	const visible = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return data.items.filter(
			(p) =>
				(!onlyStock || p.stockQuantity > 0) &&
				(!q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q) || p.shopEan.includes(q) || (p.pohodaEan ?? '').includes(q))
		);
	});

	useBarcodeScanner({
		onScan: (code) => (search = code),
		onKey: (k) => {
			if (k === '0') goto('/lookup');
			else if (k === '1') onlyStock = !onlyStock;
		}
	});
</script>

<div class="flex h-[calc(100dvh-var(--top-bar,0px))] flex-col bg-black">
	<div class="flex flex-col gap-1.5 border-b border-gray-800 bg-gray-950 p-2">
		<div class="flex items-center gap-2">
			<a href="/lookup" class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black">←</a>
			<h1 class="flex-1 text-base font-black">EAN jiný než e-shop</h1>
			<span class="rounded bg-gray-800 px-1.5 py-0.5 text-[11px] text-gray-300">{data.items.length}</span>
			<EanCheckMenu current="/ean-diff" />
		</div>
		<div class="flex gap-1.5">
			<input
				class="min-w-0 flex-1 rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-1 text-xs text-white placeholder-gray-500"
				placeholder="Filtrovat EAN / název / kód…"
				bind:value={search}
			/>
			<button type="button" class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold text-gray-200" onclick={() => (onlyStock = !onlyStock)}>
				[1] {onlyStock ? 'Jen skladem' : 'Vše'}
			</button>
		</div>
		<div class="text-[10px] leading-snug text-gray-500">
			EAN na e-shopu se liší od EANu na kartě v Pohodě. Pípnutím zboží zjistíš, který je na obalu.
		</div>
	</div>

	<div class="flex flex-1 flex-col gap-1 overflow-auto p-1.5">
		{#each visible as p (p.id)}
			<a href="/lookup?code={encodeURIComponent(p.code)}" class="flex items-center gap-2 rounded-xl bg-gray-900 p-1.5 text-left active:bg-blue-900">
				<div class="min-w-0 flex-1">
					<div class="line-clamp-2 text-xs font-bold leading-snug text-white">{p.name}</div>
					<div class="font-mono text-[10px] text-gray-400">{p.code}</div>
					<div class="font-mono text-[11px]">
						<span class="font-sans text-gray-400">Pohoda</span> <b class="text-amber-300">{p.pohodaEan || '—'}</b>
						<span class="font-sans text-gray-400">· e-shop</span> <b class="text-emerald-300">{p.shopEan}</b>
					</div>
					{#if p.otherProduct}
						<div class="text-[10px] font-bold text-red-400">EAN z e-shopu má ve WMS jiný produkt: {p.otherProduct}</div>
					{:else if p.knownToScanner}
						<div class="text-[10px] text-gray-500">Čtečka zná oba EANy</div>
					{/if}
				</div>
				<div class="shrink-0 text-right">
					<div class="text-base font-black {p.stockQuantity > 0 ? 'text-white' : 'text-gray-500'}">{p.stockQuantity}</div>
					<div class="text-[10px] text-gray-500">ks</div>
				</div>
			</a>
		{:else}
			<div class="flex flex-1 items-center justify-center text-center text-sm text-gray-500">
				{data.items.length ? 'Nic neodpovídá filtru.' : '🎉 Žádné rozdíly – nebo ještě není stažený ceník e-shopu.'}
			</div>
		{/each}
	</div>
</div>
