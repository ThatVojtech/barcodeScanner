<script lang="ts">
	import { goto } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import EanCheckMenu from '$lib/components/EanCheckMenu.svelte';

	let { data } = $props();

	let search = $state('');
	let onlyBroken = $state(false);

	const fmt = (n: number) =>
		Number(n || 0).toLocaleString('cs-CZ', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

	const visible = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return data.items.filter(
			(p) => (!onlyBroken || p.broken) && (!q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q))
		);
	});
	const brokenCount = $derived(data.items.filter((p) => p.broken).length);

	useBarcodeScanner({
		onScan: (code) => goto(`/lookup?code=${encodeURIComponent(code)}`),
		onKey: (k) => {
			if (k === '0') goto('/lookup');
			else if (k === '1') onlyBroken = !onlyBroken;
		}
	});
</script>

<div class="flex h-[calc(100dvh-var(--top-bar,0px))] flex-col bg-black">
	<div class="flex flex-col gap-1.5 border-b border-gray-800 bg-gray-950 p-2">
		<div class="flex items-center gap-2">
			<a href="/lookup" class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black">←</a>
			<h1 class="flex-1 text-base font-black">Podezřelé nákupky</h1>
			<span class="rounded bg-gray-800 px-1.5 py-0.5 text-[11px] text-gray-300">
				{data.items.length} · 0–1 Kč {brokenCount}
			</span>
			<EanCheckMenu current="/suspicious-price" />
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
				onclick={() => (onlyBroken = !onlyBroken)}
			>
				[1] {onlyBroken ? 'Jen 0–1 Kč' : 'Vše'}
			</button>
		</div>
		<div class="text-[10px] leading-snug text-gray-500">
			Jen zboží skladem. Nákupka 0–1 Kč, nebo méně než polovina / víc než dvojnásobek vážené nákupní ceny.
			Řazeno podle hodnoty skladu. Ceny bez DPH, stav z posledního stažení skladu.
		</div>
	</div>

	<div class="flex flex-1 flex-col gap-1 overflow-auto p-1.5">
		{#each visible as p (p.id)}
			<a
				href="/lookup?code={encodeURIComponent(p.code)}"
				class="flex items-center gap-2 rounded-xl bg-gray-900 p-1.5 text-left active:bg-blue-900"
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
					<div class="flex flex-wrap items-center gap-1 font-mono text-[10px] text-gray-400">
						{p.code}
						{#each p.reasons as r}
							<span class="rounded px-1 font-sans font-bold {p.broken ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/20 text-amber-300'}">{r}</span>
						{/each}
					</div>
					<div class="text-[10px] text-gray-400">
						Nákupka <b class={p.broken ? 'text-red-300' : 'text-amber-300'}>{fmt(p.purchasingPrice)} Kč</b> · vážená
						<b class="text-gray-200">{p.weightedPurchasePrice > 0 ? `${fmt(p.weightedPurchasePrice)} Kč` : '—'}</b>
					</div>
				</div>
				<div class="shrink-0 text-right">
					<div class="text-base font-black text-white">{p.stockQuantity}</div>
					<div class="text-[10px] text-gray-500">ks</div>
				</div>
			</a>
		{:else}
			<div class="flex flex-1 items-center justify-center text-center text-sm text-gray-500">
				{data.items.length ? 'Nic neodpovídá filtru.' : '🎉 Žádné podezřelé nákupky u zboží skladem.'}
			</div>
		{/each}
	</div>
</div>
