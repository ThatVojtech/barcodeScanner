<script lang="ts">
	import { goto } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import EanCheckMenu from '$lib/components/EanCheckMenu.svelte';

	let { data } = $props();

	let search = $state('');
	let onlyStock = $state(true);

	const fmt = (n: number) =>
		Number(n || 0).toLocaleString('cs-CZ', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

	const visible = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return data.items.filter(
			(p) => (!onlyStock || p.stockQuantity > 0) && (!q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q))
		);
	});
	const inStock = $derived(data.items.filter((p) => p.stockQuantity > 0).length);

	useBarcodeScanner({
		onScan: (code) => goto(`/lookup?code=${encodeURIComponent(code)}`),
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
			<h1 class="flex-1 text-base font-black">Rozdíly cen</h1>
			<span class="rounded bg-gray-800 px-1.5 py-0.5 text-[11px] text-gray-300">{data.items.length} · skladem {inStock}</span>
			<EanCheckMenu current="/price-diff" />
		</div>
		<div class="flex gap-1.5">
			<input
				class="min-w-0 flex-1 rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-1 text-xs text-white placeholder-gray-500"
				placeholder="Filtrovat název / kód…"
				bind:value={search}
			/>
			<button type="button" class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold text-gray-200" onclick={() => (onlyStock = !onlyStock)}>
				[1] {onlyStock ? 'Jen skladem' : 'Vše'}
			</button>
		</div>
		<div class="text-[10px] leading-snug text-gray-500">
			Prodejní cena v Pohodě ≠ cena na e-shopu (s DPH). Cenu přepíšeš v detailu produktu – ťukni na řádek.
		</div>
	</div>

	<div class="flex flex-1 flex-col gap-1 overflow-auto p-1.5">
		{#each visible as p (p.id)}
			<a href="/lookup?code={encodeURIComponent(p.code)}" class="flex items-center gap-2 rounded-xl bg-gray-900 p-1.5 text-left active:bg-blue-900">
				<div class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white">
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
					<div class="font-mono text-[10px] text-gray-400">{p.code}</div>
					<div class="text-[11px]">
						<span class="text-gray-400">Pohoda</span> <b class="text-amber-300">{fmt(p.pohodaVat)}</b>
						<span class="text-gray-400">· e-shop</span> <b class="text-emerald-300">{fmt(p.shopVat)}</b>
						<span class="font-bold {p.pct < 0 ? 'text-red-400' : 'text-sky-300'}">({p.pct > 0 ? '+' : ''}{Math.round(p.pct)} %)</span>
						{#if p.actionVat > 0}<span class="text-pink-300"> · akce {fmt(p.actionVat)}</span>{/if}
						{#if p.vatMismatch}<span class="font-bold text-red-400"> · jiné DPH!</span>{/if}
					</div>
				</div>
				<div class="shrink-0 text-right">
					<div class="text-base font-black {p.stockQuantity > 0 ? 'text-white' : 'text-gray-500'}">{p.stockQuantity}</div>
					<div class="text-[10px] text-gray-500">ks</div>
				</div>
			</a>
		{:else}
			<div class="flex flex-1 items-center justify-center text-center text-sm text-gray-500">
				{data.items.length ? 'Nic neodpovídá filtru.' : 'Žádné rozdíly – nebo ještě není stažený ceník e-shopu (Synchronizace).'}
			</div>
		{/each}
	</div>
</div>
