<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, error } from '$lib/feedback.svelte';

	type Row = {
		kind: 'order' | 'pos';
		id: number;
		date: string;
		orderNumber: string;
		customer: string;
		vydejka: string | null;
		note: string | null;
		pcs: number;
		total: number | null;
		custom: boolean;
		invoiceNumber: string | null;
		invoiceNote: string | null;
	};
	let rows = $state<Row[]>([]);
	let loading = $state(true);
	let onlyOpen = $state(true);
	let what = $state<'all' | 'order' | 'pos'>('all');
	let q = $state('');
	let running = $state('');
	let armed = $state('');
	let armTimer: ReturnType<typeof setTimeout>;
	let result = $state<{ ok: boolean; text: string } | null>(null);

	async function load() {
		try {
			const r = await (await fetch('/api/invoices?days=60')).json();
			rows = r.rows ?? [];
		} catch (e) {
			error((e as Error).message);
		} finally {
			loading = false;
		}
	}
	onMount(load);

	const shown = $derived(
		rows.filter(
			(r) =>
				(!onlyOpen || !r.invoiceNumber) &&
				(what === 'all' || r.kind === what) &&
				(!q.trim() || `${r.orderNumber} ${r.customer} ${r.vydejka ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
		)
	);
	const keyOf = (r: Row) => `${r.kind}-${r.id}`;
	const fmt = (n: number) => n.toLocaleString('cs-CZ', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
	const day = (iso: string) => new Date(iso).toLocaleDateString('cs', { day: 'numeric', month: 'numeric' });

	async function invoice(r: Row) {
		if (running) return;
		const key = keyOf(r);
		if (armed !== key) {
			armed = key;
			clearTimeout(armTimer);
			armTimer = setTimeout(() => (armed = ''), 4000);
			return;
		}
		armed = '';
		running = key;
		result = null;
		try {
			const x = await (
				await fetch('/api/invoices', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ kind: r.kind, id: r.id })
				})
			).json();
			if (!x.ok) {
				result = { ok: false, text: `${r.orderNumber}: ${x.error}` };
				error(x.error);
			} else {
				const warn = x.warnings?.length ? ' ⚠ ' + x.warnings.join('; ') : '';
				result = {
					ok: !warn,
					text: x.already ? `${r.orderNumber}: faktura už existovala – ${x.invoiceNumber}` : `${r.orderNumber} → faktura ${x.invoiceNumber}${warn}`
				};
				if (warn) error('Faktura vytvořena, ale zkontroluj ji v Pohodě');
				else ok();
			}
		} catch (e) {
			result = { ok: false, text: (e as Error).message };
			error((e as Error).message);
		} finally {
			running = '';
			await load();
		}
	}

	useBarcodeScanner({
		onScan: () => {},
		onKey: (k) => {
			if (k === '0') goto('/sync');
		}
	});
</script>

<div class="flex flex-1 flex-col gap-2 p-2">
	<div class="flex items-center gap-2">
		<a href="/sync" class="btn bg-gray-800 px-3 py-1.5">←</a>
		<h1 class="flex-1 text-lg font-black">🧾 Faktury z výdejek</h1>
	</div>
	<div class="text-[11px] text-gray-400">
		Hotové výdejky (vychystané objednávky i pokladna, posledních 60 dní). Faktura se v Pohodě vytvoří přenosem celé výdejky – stejně, jako
		když se to v Pohodě dělá ručně. Ťukni dvakrát.
	</div>

	<div class="flex flex-wrap items-center gap-1.5 text-xs">
		<button class="rounded-lg px-2.5 py-1 font-bold {onlyOpen ? 'bg-sky-500 text-black' : 'bg-gray-800'}" onclick={() => (onlyOpen = !onlyOpen)}>
			{onlyOpen ? '✓ ' : ''}Jen bez faktury
		</button>
		{#each [['all', 'Vše'], ['order', 'Objednávky'], ['pos', 'Pokladna']] as [k, label] (k)}
			<button class="rounded-lg px-2.5 py-1 font-bold {what === k ? 'bg-sky-500 text-black' : 'bg-gray-800'}" onclick={() => (what = k as typeof what)}>{label}</button>
		{/each}
		<input class="min-w-0 flex-1 rounded-lg bg-gray-800 px-2 py-1" placeholder="Hledat…" bind:value={q} />
	</div>

	{#if result}
		<div class="rounded-lg p-2 text-xs font-bold {result.ok ? 'bg-emerald-950 text-emerald-300' : 'bg-red-950 text-red-300'}">
			{result.ok ? '✔' : '✖'} {result.text}
		</div>
	{/if}

	{#if loading}
		<div class="p-4 text-center text-gray-400">Načítám…</div>
	{:else}
		<div class="flex flex-col gap-1.5">
			{#each shown as r (keyOf(r))}
				{@const key = keyOf(r)}
				{@const warn = r.note?.includes('⚠')}
				<div class="rounded-lg bg-gray-900 p-2 text-xs">
					<div class="flex items-baseline gap-2">
						<span class="text-gray-500">{day(r.date)}</span>
						<span class="font-black text-white">{r.orderNumber || '—'}</span>
						<span class="min-w-0 flex-1 truncate text-gray-300">{r.customer}</span>
						{#if r.total != null}<span class="font-black whitespace-nowrap text-white">{fmt(r.total)} Kč</span>{/if}
					</div>
					<div class="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-gray-400">
						<span>{r.kind === 'pos' ? '🛒' : '📦'} výdejka <b class="text-gray-200">{r.vydejka ?? '?'}</b></span>
						<span>{r.pcs} ks</span>
						{#if r.kind === 'pos' && r.note}<span>{r.note}</span>{/if}
						{#if r.custom}<span class="font-bold text-amber-300">💰 ceny na míru</span>{/if}
					</div>
					{#if r.kind === 'order' && warn}
						<div class="mt-0.5 font-bold text-amber-400">{r.note}</div>
					{/if}
					{#if r.invoiceNumber}
						<div class="mt-1 font-black text-emerald-400">✔ Faktura {r.invoiceNumber}</div>
						{#if r.invoiceNote}<div class="text-[11px] {r.invoiceNote.startsWith('⚠') ? 'font-bold text-amber-400' : 'text-gray-500'}">{r.invoiceNote}</div>{/if}
					{:else}
						{#if r.invoiceNote}<div class="mt-0.5 font-bold text-red-400">Minule: {r.invoiceNote}</div>{/if}
						<button
							class="btn mt-1.5 w-full py-2 text-xs font-black {armed === key ? 'bg-red-600' : 'bg-indigo-600'}"
							disabled={!!running}
							onclick={() => invoice(r)}
						>
							{running === key ? 'Vytvářím fakturu…' : armed === key ? 'Opravdu? Ťukni znovu' : '🧾 Přenést na fakturu'}
						</button>
					{/if}
				</div>
			{:else}
				<div class="p-4 text-center text-sm text-gray-500">{onlyOpen ? 'Všechny výdejky mají fakturu 👍' : 'Nic tu není'}</div>
			{/each}
		</div>
	{/if}
</div>
