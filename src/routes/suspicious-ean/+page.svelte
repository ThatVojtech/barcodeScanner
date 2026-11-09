<script lang="ts">
	import { goto } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import EanCheckMenu from '$lib/components/EanCheckMenu.svelte';

	let { data } = $props();

	let search = $state('');
	let onlyShared = $state(false);

	const isShared = (g: (typeof data.groups)[number]) => g.products.length > 1;

	const visible = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return data.groups.filter(
			(g) =>
				(!onlyShared || isShared(g)) &&
				(!q ||
					g.ean.toLowerCase().includes(q) ||
					g.products.some((p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)))
		);
	});
	const sharedCount = $derived(data.groups.filter(isShared).length);

	// a scanned EAN goes into the filter
	useBarcodeScanner({
		onScan: (code) => (search = code),
		onKey: (k) => {
			if (k === '0') goto('/lookup');
			else if (k === '1') onlyShared = !onlyShared;
		}
	});
</script>

<div class="flex h-[calc(100dvh-var(--top-bar,0px))] flex-col bg-black">
	<div class="flex flex-col gap-1.5 border-b border-gray-800 bg-gray-950 p-2">
		<div class="flex items-center gap-2">
			<a href="/lookup" class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black">←</a>
			<h1 class="flex-1 text-base font-black">Podezřelé EANy</h1>
			<span class="rounded bg-gray-800 px-1.5 py-0.5 text-[11px] text-gray-300">
				{data.groups.length} · sdílených {sharedCount}
			</span>
			<EanCheckMenu current="/suspicious-ean" />
		</div>
		<div class="flex gap-1.5">
			<input
				class="min-w-0 flex-1 rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-1 text-xs text-white placeholder-gray-500"
				placeholder="Filtrovat EAN / název / kód…"
				bind:value={search}
			/>
			<button
				type="button"
				class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold text-gray-200"
				onclick={() => (onlyShared = !onlyShared)}
			>
				[1] {onlyShared ? 'Jen sdílené' : 'Vše'}
			</button>
		</div>
	</div>

	<div class="flex flex-1 flex-col gap-1.5 overflow-auto p-1.5">
		{#each visible as g (g.ean)}
			<div class="rounded-xl bg-gray-900 p-1.5">
				<div class="flex flex-wrap items-center gap-1 px-0.5 pb-1">
					<span class="font-mono text-sm font-black text-white">{g.ean}</span>
					{#each g.reasons as r}
						<span class="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 ring-1 ring-amber-500/40">
							{r}
						</span>
					{/each}
				</div>
				<div class="flex flex-col gap-1">
					{#each g.products as p (p.id)}
						<a
							href="/lookup?code={encodeURIComponent(p.code)}"
							class="flex items-center gap-2 rounded-lg bg-gray-800/60 p-1 text-left active:bg-blue-900"
						>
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
								<div class="font-mono text-[10px] text-gray-400">
									{p.code}
									{#if isShared(g) && p.scanTarget}<span class="text-blue-300"> · čtečka vybere tento</span>{/if}
								</div>
							</div>
							<div class="shrink-0 text-right">
								<div class="text-base font-black {p.stockQuantity > 0 ? 'text-white' : 'text-gray-500'}">
									{p.stockQuantity}
								</div>
								<div class="text-[10px] text-gray-500">ks</div>
							</div>
						</a>
					{/each}
				</div>
			</div>
		{:else}
			<div class="flex flex-1 items-center justify-center text-center text-sm text-gray-500">
				{data.groups.length ? 'Nic neodpovídá filtru.' : '🎉 Žádné podezřelé EANy.'}
			</div>
		{/each}
	</div>
</div>
