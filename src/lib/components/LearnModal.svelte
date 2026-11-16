<script lang="ts">
	import ProductFinder from './ProductFinder.svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { eanChecksumOk, eanProblem } from '$lib/ean';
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

	// a QR code / link / product code can't be saved as an EAN; a wrong check digit needs a second look
	const problem = $derived(eanProblem(code));
	const badChecksum = $derived(!problem && !eanChecksumOk(code));

	// scanning the product's own EAN (taken out of the box) finds it; works even when the search box isn't focused
	useBarcodeScanner({
		onScan: (c) => {
			if (!problem && !selected && c !== code) q = c;
		},
		onKey: (k) => {
			if (problem && (k === 'Enter' || k === 'Escape')) oncancel();
		},
		enabled: () => !selected
	});

	async function save() {
		if (!selected) return;
		saving = true;
		err = '';
		try {
		const res = await fetch('/api/barcodes', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				barcode: code,
				productId: selected.id,
				multiplier,
				label: label || (multiplier === 1 ? 'Kus' : `Krabice ${multiplier}ks`),
				allowBadChecksum: badChecksum
			})
		});
		const r = await res.json();
		if (r.ok) onsaved();
		else err = r.error;
		} catch (e) {
			err = 'Chyba spojení: ' + (e as Error).message + ' – zkus Uložit znovu';
		} finally {
			saving = false;
		}
	}
</script>

<div class="fixed inset-0 z-30 flex flex-col gap-2 overflow-auto bg-gray-950 p-2">
	{#if problem}
		<div class="rounded bg-red-700 p-3 text-center">
			<div class="text-4xl">⛔</div>
			<div class="text-lg font-black">{problem}</div>
			<div class="mt-1 text-sm break-all text-red-100">Načteno: {code.length > 60 ? code.slice(0, 60) + '…' : code}</div>
		</div>
		<div class="rounded bg-gray-800 p-2 text-sm text-gray-200">
			Tenhle kód nejde přiřadit k produktu. Pípni čárový kód s číslicemi (EAN) – ne QR kód výrobce.
		</div>
	{:else}
	<div class="rounded bg-red-700 p-2 text-lg font-bold">Neznámý EAN: {code}<br />Přiřadit k produktu?</div>
	{#if badChecksum}
		<div class="rounded bg-amber-600 p-2 text-sm font-bold text-black">⚠ Kontrolní číslice nesedí – kód se možná načetl špatně. Porovnej ho s číslem pod čárovým kódem.</div>
	{/if}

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
		<button class="btn {badChecksum ? 'bg-amber-600 text-black' : 'bg-green-600'}" disabled={saving || multiplier < 1} onclick={save}>
			{badChecksum ? 'Číslo sedí s obalem – uložit' : 'Uložit'}
		</button>
		<button class="btn bg-gray-700" onclick={() => (selected = null)}>Změnit produkt</button>
	{/if}
	{/if}
	<button class="btn mt-auto bg-gray-800" onclick={oncancel}>{problem ? 'Zavřít (Enter)' : 'Zrušit'}</button>
</div>
