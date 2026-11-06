<script lang="ts">
	import ProductFinder from './ProductFinder.svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	type P = { id: number; code: string; name: string; stockQuantity?: number };
	let {
		code,
		candidates = [],
		onsaved,
		oncancel
	}: { code: string; candidates?: P[]; onsaved: () => void; oncancel: () => void } = $props();

	let q = $state('');
	let selected = $state<P | null>(null);
	let multiplier = $state(1);
	let label = $state('');
	let err = $state('');
	let saving = $state(false);

	// scanning the product's own EAN (taken out of the box) finds it; works even when the search box isn't focused
	useBarcodeScanner({
		onScan: (c) => {
			if (!selected && c !== code) q = c;
		},
		enabled: () => !selected
	});

	async function save() {
		if (!selected) return;
		saving = true;
		err = '';
		const res = await fetch('/api/barcodes', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ barcode: code, productId: selected.id, multiplier, label: label || (multiplier === 1 ? 'Kus' : `Krabice ${multiplier}ks`) })
		});
		const r = await res.json();
		saving = false;
		if (r.ok) onsaved();
		else err = r.error;
	}
</script>

<div class="fixed inset-0 z-30 flex flex-col gap-2 overflow-auto bg-gray-950 p-2">
	<div class="rounded bg-red-700 p-2 text-lg font-bold">Neznámý EAN: {code}<br />Přiřadit k produktu?</div>

	{#if !selected}
		<!-- svelte-ignore a11y_autofocus -->
		<input class="inp" placeholder="Název, kód, nebo pípni EAN kusu z krabice…" bind:value={q} autofocus />
		{#if !q.trim() && candidates.length}
			<div class="flex flex-col gap-1">
				{#each candidates as p}
					<button class="rounded bg-gray-800 p-2 text-left" onclick={() => (selected = p)}>
						<div class="font-bold">{p.name}</div>
						<div class="text-sm text-gray-400">{p.code}</div>
					</button>
				{/each}
			</div>
		{:else}
			<div class="rounded-lg bg-gray-900">
				<ProductFinder query={q} barcodes onpick={(p) => (selected = p)} />
			</div>
		{/if}
	{:else}
		<div class="rounded bg-gray-800 p-2">
			<div class="font-bold">{selected.name}</div>
			<div class="text-sm text-gray-400">{selected.code}</div>
		</div>
		<div class="text-lg">Kusů v balení:</div>
		<div class="grid grid-cols-5 gap-1">
			{#each [1, 2, 4, 6, 12] as m}
				<button class="btn {multiplier === m ? 'bg-amber-500 text-black' : 'bg-gray-700'}" onclick={() => (multiplier = m)}>{m}</button>
			{/each}
		</div>
		<input class="inp" type="number" min="1" inputmode="numeric" bind:value={multiplier} />
		<input class="inp" placeholder="Poznámka (např. Karton 4ks)" bind:value={label} />
		{#if err}<div class="text-red-400">{err}</div>{/if}
		<button class="btn bg-green-600" disabled={saving || multiplier < 1} onclick={save}>Uložit</button>
		<button class="btn bg-gray-700" onclick={() => (selected = null)}>Změnit produkt</button>
	{/if}
	<button class="btn mt-auto bg-gray-800" onclick={oncancel}>Zrušit</button>
</div>
