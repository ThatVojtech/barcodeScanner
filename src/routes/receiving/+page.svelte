<script lang="ts">
	import { goto } from '$app/navigation';
	import { browser } from '$app/environment';
	import { onMount } from 'svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz, error } from '$lib/feedback.svelte';
	import LearnModal from '$lib/components/LearnModal.svelte';

	type RecItem = {
		productId: number;
		code: string;
		name: string;
		qty: number;
		lastMultiplier: number;
		purchasingPrice: number;
		vatRate: number;
	};
	type Partner = { id: number; name: string; ico?: string | null; city?: string | null };
	type SearchProduct = { id: number; code: string; name: string; stockQuantity: number };

	const DRAFT_KEY = 'wms_receiving_draft_v1';

	let partnerName = $state('');
	let note = $state('');
	let items = $state<RecItem[]>([]);
	let selectedCode = $state('');
	let lastMsg = $state('');
	let submitting = $state(false);
	let doneBanner = $state('');

	// Partner picker modal / dropdown
	let showPartnerPicker = $state(false);
	let partnerQuery = $state('');
	let partnerResults = $state<Partner[]>([]);
	let partnerTimer: ReturnType<typeof setTimeout>;

	// Product search
	let prodQuery = $state('');
	let prodSuggestions = $state<SearchProduct[]>([]);
	let prodTimer: ReturnType<typeof setTimeout>;

	// Quantity modal & LearnModal
	let qtyModalCode = $state<string | null>(null);
	let qtyDraft = $state<number>(1);
	let learningBarcode = $state('');

	const totalPcs = $derived(items.reduce((s, i) => s + i.qty, 0));

	function saveDraft() {
		if (!browser) return;
		localStorage.setItem(DRAFT_KEY, JSON.stringify({ partnerName, note, items }));
	}

	onMount(() => {
		try {
			const raw = localStorage.getItem(DRAFT_KEY);
			if (raw) {
				const d = JSON.parse(raw);
				partnerName = d.partnerName || '';
				note = d.note || '';
				items = Array.isArray(d.items) ? d.items : [];
			}
		} catch {}
		loadPartners('');
	});

	async function loadPartners(q: string) {
		try {
			partnerResults = await (await fetch(`/api/partners?q=${encodeURIComponent(q)}`)).json();
		} catch {
			partnerResults = [];
		}
	}

	$effect(() => {
		const q = partnerQuery.trim();
		clearTimeout(partnerTimer);
		partnerTimer = setTimeout(() => loadPartners(q), 150);
	});

	$effect(() => {
		const s = prodQuery.trim();
		clearTimeout(prodTimer);
		if (s.length < 2 || /^\d{8,}$/.test(s)) {
			prodSuggestions = [];
			return;
		}
		prodTimer = setTimeout(async () => {
			try {
				prodSuggestions = await (await fetch(`/api/products/search?q=${encodeURIComponent(s)}`)).json();
			} catch {
				prodSuggestions = [];
			}
		}, 200);
	});

	async function scanOrAdd(rawCode: string, forceAddQty?: number) {
		const code = rawCode.trim();
		if (!code) return;
		prodSuggestions = [];
		prodQuery = '';
		doneBanner = '';
		try {
			const r = await (await fetch(`/api/barcodes/${encodeURIComponent(code)}`)).json();
			if (!r.found) {
				buzz();
				learningBarcode = code;
				return;
			}
			const p = r.product;
			const mult = r.barcode?.multiplier ?? 1;
			const addQty = forceAddQty ?? mult;

			const existing = items.find((i) => i.code === p.code);
			if (existing) {
				existing.qty += addQty;
				existing.lastMultiplier = mult;
			} else {
				items.unshift({
					productId: p.id,
					code: p.code,
					name: p.name,
					qty: addQty,
					lastMultiplier: mult,
					purchasingPrice: Number(p.purchasingPrice || 0),
					vatRate: Number(p.vatRate ?? 12)
				});
			}
			selectedCode = p.code;
			lastMsg = `+${addQty} ks · ${p.name}`;
			saveDraft();
			ok();
		} catch (e) {
			error('Chyba: ' + (e as Error).message);
		}
	}

	function changeQty(code: string, delta: number) {
		const idx = items.findIndex((i) => i.code === code);
		if (idx === -1) return;
		const next = items[idx].qty + delta;
		if (next <= 0) {
			items.splice(idx, 1);
		} else {
			items[idx].qty = next;
		}
		saveDraft();
	}

	function openQtyModal(code: string) {
		const it = items.find((i) => i.code === code);
		if (!it) return;
		qtyModalCode = code;
		qtyDraft = it.qty;
	}

	function saveQtyModal(e: Event) {
		e.preventDefault();
		const it = items.find((i) => i.code === qtyModalCode);
		const n = Math.trunc(Number(qtyDraft));
		if (it) {
			if (n <= 0) items = items.filter((i) => i.code !== it.code);
			else it.qty = n;
			saveDraft();
		}
		qtyModalCode = null;
	}

	async function finishReceiving() {
		if (submitting || items.length === 0) return;
		if (!partnerName.trim()) {
			showPartnerPicker = true;
			return;
		}
		submitting = true;
		try {
			const res = await fetch('/api/receiving', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					partnerName: partnerName.trim(),
					note: note.trim() || null,
					items
				})
			});
			const r = await res.json();
			if (!r.ok) {
				error(r.error);
				return;
			}
			doneBanner = r.queued
				? `⏳ Příjemka uložena do fronty (#${r.queueId}) – docvakneš ji v Pohodě po synchronizaci`
				: `✔ Příjemka ${r.producedNumber || r.producedId || 'OK'} zapsána do Pohody!`;
			items = [];
			note = '';
			lastMsg = '';
			saveDraft();
			ok();
		} catch (e) {
			error('Chyba: ' + (e as Error).message);
		} finally {
			submitting = false;
		}
	}

	useBarcodeScanner({
		onScan: (c) => scanOrAdd(c),
		enabled: () => !showPartnerPicker && !qtyModalCode && !learningBarcode,
		onKey: (k) => {
			if (k === '*' && selectedCode) openQtyModal(selectedCode);
			else if (k === '0' && items.length === 0) goto('/');
		}
	});
</script>

<div class="flex h-dvh flex-col bg-black">
	<!-- Top header + Partner & Note selector -->
	<div class="flex flex-col gap-1.5 border-b border-gray-800 bg-gray-950 p-2">
		<div class="flex items-center gap-1.5">
			<a href="/" class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black">←</a>
			<h1 class="flex-1 text-base font-black">Nová příjemka</h1>
			{#if items.length > 0}
				<button
					type="button"
					class="rounded-lg bg-red-950 px-2 py-1 text-xs font-bold text-red-300"
					onclick={() => confirm('Vymazat rozepsanou příjemku?') && ((items = []), (lastMsg = ''), saveDraft())}
				>
					✕ Smazat
				</button>
			{/if}
		</div>

		<!-- Partner button + optional delivery note number -->
		<div class="flex gap-1.5">
			<button
				type="button"
				class="flex flex-1 items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs font-bold {partnerName
					? 'border-amber-500/50 bg-gray-900 text-amber-300'
					: 'border-gray-700 bg-gray-900 text-gray-400'}"
				onclick={() => {
					partnerQuery = partnerName;
					showPartnerPicker = true;
				}}
			>
				<span class="truncate">{partnerName || '👤 Vybrat dodavatele / zákazníka…'}</span>
				<span class="ml-1 text-gray-500">▾</span>
			</button>
			<input
				class="w-28 rounded-lg border border-gray-700 bg-gray-900 px-2 py-1.5 text-xs text-white placeholder-gray-500"
				placeholder="Č. dokladu / pozn."
				bind:value={note}
				oninput={saveDraft}
			/>
		</div>

		<!-- Scan / search product input -->
		<form
			class="relative flex gap-1"
			onsubmit={(e) => {
				e.preventDefault();
				if (prodQuery.trim()) scanOrAdd(prodQuery);
			}}
		>
			<input
				class="w-full rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-1.5 text-sm text-white placeholder-gray-500"
				placeholder="Pípni EAN (kus i karton) nebo hledej…"
				bind:value={prodQuery}
			/>
			{#if prodQuery.trim()}
				<button type="submit" class="rounded-lg bg-amber-500 px-3 py-1 text-xs font-black text-black">OK</button>
			{/if}

			{#if prodSuggestions.length > 0}
				<div class="absolute top-full right-0 left-0 z-30 mt-1 max-h-56 overflow-auto rounded-xl border border-gray-700 bg-gray-900 shadow-2xl">
					{#each prodSuggestions as s}
						<button
							type="button"
							class="flex w-full items-center justify-between border-b border-gray-800 px-2.5 py-2 text-left hover:bg-gray-800"
							onclick={() => scanOrAdd(s.code)}
						>
							<div class="min-w-0 flex-1 pr-2">
								<div class="truncate text-xs font-bold text-white">{s.name}</div>
								<div class="text-[10px] text-gray-400">{s.code}</div>
							</div>
							<span class="rounded bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-300">{s.stockQuantity} ks</span>
						</button>
					{/each}
				</div>
			{/if}
		</form>

		{#if lastMsg}
			<div class="rounded bg-gray-900 px-2 py-1 text-[11px] text-emerald-300">
				{lastMsg} <span class="text-gray-500">· [*] = zadat počet</span>
			</div>
		{/if}
	</div>

	<!-- Scanned items list -->
	<div class="flex flex-1 flex-col gap-1 overflow-auto p-1.5">
		{#each items as it (it.code)}
			<div
				class="flex items-center gap-1.5 rounded-lg border px-2 py-1.5 {selectedCode === it.code
					? 'border-amber-500/60 bg-gray-900'
					: 'border-gray-800/80 bg-gray-900/60'}"
			>
				<div class="min-w-0 flex-1">
					<div class="truncate text-xs font-bold text-white">{it.name}</div>
					<div class="text-[10px] text-gray-400">
						<span class="font-mono">{it.code}</span>
						{#if it.lastMultiplier > 1}
							<span class="ml-1 rounded bg-amber-500/20 px-1 text-amber-300">karton {it.lastMultiplier} ks</span>
						{/if}
					</div>
				</div>

				<div class="flex items-center gap-0.5">
					<button
						type="button"
						class="flex h-7 w-7 items-center justify-center rounded bg-gray-800 text-sm font-black"
						onclick={() => changeQty(it.code, -1)}
					>
						−
					</button>
					<button
						type="button"
						class="min-w-9 rounded bg-black/50 px-1.5 py-1 text-center text-xs font-black text-white"
						onclick={() => openQtyModal(it.code)}
					>
						{it.qty} ks
					</button>
					<button
						type="button"
						class="flex h-7 w-7 items-center justify-center rounded bg-gray-800 text-sm font-black"
						onclick={() => changeQty(it.code, 1)}
					>
						+
					</button>
				</div>
			</div>
		{:else}
			<div class="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-gray-500">
				{#if doneBanner}
					<div class="rounded-lg bg-emerald-950/90 p-3 text-xs font-bold text-emerald-300 ring-1 ring-emerald-500/40">
						{doneBanner}
					</div>
				{/if}
				<div class="text-sm font-bold text-gray-400">Vyber dodavatele/zákazníka a pípej zboží</div>
				<div class="text-xs text-gray-600">Neznámé EANy krabic čtečka rovnou naučí za pochodu</div>
			</div>
		{/each}
	</div>

	<!-- Bottom bar -->
	<div class="border-t border-gray-800 bg-gray-950 p-2">
		<div class="flex items-center justify-between gap-2">
			<div class="text-xs text-gray-300">
				Položek: <b>{items.length}</b> · Kusů: <b class="text-base text-white">{totalPcs}</b>
			</div>
			<button
				type="button"
				class="btn bg-emerald-600 px-4 py-2.5 text-sm font-black text-white disabled:opacity-40"
				disabled={items.length === 0 || submitting}
				onclick={finishReceiving}
			>
				{submitting ? 'Ukládám…' : '✔ Hotovo → Do Pohody'}
			</button>
		</div>
	</div>
</div>

<!-- Partner Picker Modal -->
{#if showPartnerPicker}
	<div class="fixed inset-0 z-40 flex flex-col bg-gray-950 p-2.5">
		<div class="flex items-center justify-between pb-2">
			<div class="text-base font-black">Vyber dodavatele / zákazníka</div>
			<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-bold" onclick={() => (showPartnerPicker = false)}>
				✕
			</button>
		</div>

		<form
			class="flex gap-1"
			onsubmit={(e) => {
				e.preventDefault();
				if (partnerQuery.trim()) {
					partnerName = partnerQuery.trim();
					saveDraft();
					showPartnerPicker = false;
				}
			}}
		>
			<!-- svelte-ignore a11y_autofocus -->
			<input
				class="inp py-1.5 text-sm"
				placeholder="Hledej nebo napiš jméno firmy…"
				bind:value={partnerQuery}
				autofocus
			/>
			{#if partnerQuery.trim()}
				<button type="submit" class="rounded-lg bg-amber-500 px-3 text-xs font-black text-black">Použít</button>
			{/if}
		</form>

		<div class="mt-2 flex flex-1 flex-col gap-1 overflow-auto">
			{#each partnerResults as p}
				<button
					type="button"
					class="flex items-center justify-between rounded-lg bg-gray-900 px-3 py-2 text-left text-xs hover:bg-gray-800"
					onclick={() => {
						partnerName = p.name;
						saveDraft();
						showPartnerPicker = false;
					}}
				>
					<span class="font-bold text-white">{p.name}</span>
					{#if p.city || p.ico}
						<span class="text-[10px] text-gray-400">{[p.city, p.ico].filter(Boolean).join(' · ')}</span>
					{/if}
				</button>
			{/each}
		</div>
	</div>
{/if}

<!-- Quantity Modal -->
{#if qtyModalCode}
	<form class="fixed inset-0 z-40 flex flex-col justify-center gap-2.5 bg-black/95 p-3" onsubmit={saveQtyModal}>
		<div class="text-sm font-bold">Celkový počet kusů u položky:</div>
		<!-- svelte-ignore a11y_autofocus -->
		<input
			class="inp text-center text-3xl font-black"
			type="number"
			min="0"
			inputmode="numeric"
			bind:value={qtyDraft}
			autofocus
			onkeydown={(e) => e.key === 'Escape' && (qtyModalCode = null)}
		/>
		<button type="submit" class="btn bg-green-600">Potvrdit</button>
		<button type="button" class="btn bg-gray-800" onclick={() => (qtyModalCode = null)}>Zrušit</button>
	</form>
{/if}

{#if learningBarcode}
	<LearnModal
		code={learningBarcode}
		oncancel={() => (learningBarcode = '')}
		onsaved={() => {
			const c = learningBarcode;
			learningBarcode = '';
			scanOrAdd(c);
		}}
	/>
{/if}
