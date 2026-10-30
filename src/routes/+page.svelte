<script lang="ts">
	import { goto } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';

	const items = [
		{ k: '1', href: '/picking', label: 'Vychystávání', cls: 'bg-blue-700' },
		{ k: '2', href: '/receiving', label: 'Nová příjemka', cls: 'bg-amber-600' },
		{ k: '3', href: '/lookup', label: 'Info & EANy produktů', cls: 'bg-emerald-700' },
		{ k: '4', href: '/sync', label: 'Synchronizace Pohoda', cls: 'bg-purple-700' },
		{ k: '5', href: '/pos', label: 'Pokladna (POS)', cls: 'bg-rose-600' }
	];

	useBarcodeScanner({
		onScan: (code) => goto(`/lookup?code=${encodeURIComponent(code)}`),
		onKey: (k) => {
			const it = items.find((i) => i.k === k);
			if (it) goto(it.href);
		}
	});
</script>

<div class="grid flex-1 grid-rows-5 gap-1.5 p-2">
	{#each items as it}
		<a href={it.href} class="flex items-center gap-3 rounded-xl px-3.5 text-xl font-black {it.cls}">
			<span class="rounded bg-black/40 px-2.5 py-0.5 text-2xl">{it.k}</span>{it.label}
		</a>
	{/each}
</div>
