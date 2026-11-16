<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ui } from '$lib/feedback.svelte';
	import { parseLocation } from '$lib/warehouse/layout';

	let { data } = $props();

	const items = $derived([
		{ k: '1', href: '/picking', label: 'Vychystávání', cls: 'bg-blue-700' },
		{ k: '2', href: '/receiving', label: 'Příjemky (naskladnění)', cls: 'bg-amber-600' },
		{ k: '3', href: '/lookup', label: 'Info & EANy produktů', cls: 'bg-emerald-700' },
		{ k: '4', href: '/sync', label: 'Synchronizace Pohoda', cls: 'bg-purple-700' },
		{ k: '5', href: '/pos', label: 'Pokladna (POS)', cls: 'bg-rose-600' },
		...(data.canBank ? [{ k: '6', href: '/bank', label: 'Pohyby na účtu', cls: 'bg-cyan-800' }] : []),
		...(data.gym ? [{ k: '7', href: '/gym', label: 'Fitko – karta člena', cls: 'bg-lime-700' }] : []),
		{ k: '8', href: '/pozice', label: 'Mapa skladu & pozice', cls: 'bg-teal-700' },
		{ k: '9', href: '/zasilky', label: 'Kde je zásilka?', cls: 'bg-sky-800' }
	]);

	// The PIN lock is client-side: reload the menu flags after each login / logout
	let wasLocked: boolean | null = null;
	$effect(() => {
		const l = ui.locked;
		if (wasLocked !== null && l !== wasLocked) invalidateAll();
		wasLocked = l;
	});

	useBarcodeScanner({
		onScan: (code) => {
			// a position QR opens the map with that place lit up
			const loc = parseLocation(code);
			goto(loc ? `/pozice?loc=${loc}` : `/lookup?code=${encodeURIComponent(code)}`);
		},
		onKey: (k) => {
			const it = items.find((i) => i.k === k);
			if (it) goto(it.href);
		}
	});
</script>

<div class="flex flex-1 flex-col gap-1.5 p-2">
	<div class="grid flex-1 gap-1.5" style="grid-template-rows: repeat({items.length}, minmax(0, 1fr))">
		{#each items as it}
			<a href={it.href} class="flex items-center gap-3 rounded-xl px-3.5 text-xl font-black {it.cls}">
				<span class="rounded bg-black/40 px-2.5 py-0.5 text-2xl">{it.k}</span>{it.label}
			</a>
		{/each}
	</div>
	<!-- reachable straight from the menu too (no number key left for them) -->
	<div class="grid grid-cols-2 gap-1.5">
		<a href="/tisk-objednavek" class="rounded-xl bg-gray-800 py-3 text-center text-base font-black">🖨 Tisk objednávek</a>
		<a href="/faktury" class="rounded-xl bg-gray-800 py-3 text-center text-base font-black">🧾 Faktury</a>
	</div>
</div>
