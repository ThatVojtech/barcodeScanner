<script lang="ts">
	/**
	 * Scanner: print the orders on the office printer (PC with the Brother). Morning: tick what's new,
	 * tap Tisknout – the scanner draws the pages and the PC prints them.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, error } from '$lib/feedback.svelte';
	import { sendOrdersToPrinter } from '$lib/orderPrintClient';
	import { payState } from '$lib/payState';

	type Row = {
		id: number;
		orderNumber: string;
		customerName: string;
		isB2b: boolean;
		status: string;
		orderDate: string | null;
		extraLines: { text: string }[] | null;
		currency: string | null;
		isPaid: boolean | null;
		paymentType: string | null;
		printedAt: string | null;
		printCount: number;
		printSkip: boolean;
		printedToday: boolean;
		toPrint: boolean;
	};
	let list = $state<Row[]>([]);
	let agent = $state<{ ago: number; printer: string | null; host: string | null } | null>(null);
	let loaded = $state(false);
	let side = $state<'b2c' | 'b2b'>('b2c');
	let view = $state<'todo' | 'all' | 'skipped'>('todo');
	let picked = $state<Set<number>>(new Set());
	let progress = $state<{ done: number; total: number; number?: string } | null>(null);
	let result = $state<{ sent: number; failed: string[]; offline?: boolean } | null>(null);

	async function load() {
		try {
			const r = await (await fetch('/api/orders-print')).json();
			if (r.ok) {
				list = r.list;
				agent = r.agent;
			} else error(r.error);
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		}
		loaded = true;
	}
	onMount(() => {
		load();
		const t = setInterval(() => !progress && load(), 60_000);
		return () => clearInterval(t);
	});

	const inSide = (r: Row) => (side === 'b2b' ? r.isB2b : !r.isB2b);
	const inView = (r: Row) => (view === 'todo' ? r.toPrint : view === 'skipped' ? r.printSkip : !r.printSkip);
	const rows = $derived(list.filter((r) => inSide(r) && inView(r)));
	const count = (b2b: boolean) => list.filter((r) => r.isB2b === b2b && r.toPrint).length;
	let seen = '';
	$effect(() => {
		const key = `${side}|${view}|${rows.map((r) => r.id).join(',')}`;
		if (key === seen) return;
		seen = key;
		picked = new Set(view === 'todo' ? rows.map((r) => r.id) : []);
	});
	const ids = $derived(rows.filter((r) => picked.has(r.id)).map((r) => r.id));
	const agentOk = $derived(Boolean(agent && agent.ago < 60 && agent.printer));

	function toggle(id: number) {
		const n = new Set(picked);
		if (n.has(id)) n.delete(id);
		else n.add(id);
		picked = n;
	}
	async function skip(id: number, on: boolean) {
		let r;
		try {
			r = await (await fetch('/api/orders-print', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: on ? 'skip' : 'unskip', ids: [id] }) })).json();
		} catch (e) {
			return error('Chyba spojení: ' + (e as Error).message);
		}
		if (r.ok) {
			ok();
			list = list.map((x) => (x.id === id ? { ...x, printSkip: on, toPrint: !on && !x.printedToday } : x));
		} else error(r.error);
	}
	async function print() {
		if (!ids.length || progress) return;
		result = null;
		progress = { done: 0, total: ids.length };
		const r = await sendOrdersToPrinter(ids, '/api/orders-print', (done, total, number) => (progress = { done, total, number }));
		progress = null;
		result = { ...r, offline: !agentOk };
		if (r.failed.length) error(`${r.failed.length} se nepodařilo poslat`);
		else ok();
		await load();
	}

	useBarcodeScanner({ onScan: () => {}, enabled: () => !progress, onKey: (k) => k === '0' && goto('/picking') });

	const STATUS: Record<string, string> = { PENDING: 'čeká', PICKING: 'vychystává se', PICKED: 'vychystáno' };
	const day = (s: string | null) => (s ? new Date(s + 'T12:00:00').toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' }) : '');
	const when = (iso: string | null) =>
		iso ? new Date(iso).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
	const delivery = (r: Row) => (r.extraLines ?? []).find((l) => /gls|z[áa]silkovn|osobn|doprav|po[šs]ta|ppl|dpd|geis/i.test(l.text))?.text ?? '';
</script>

<div class="flex h-[calc(100dvh-var(--top-bar,0px))] flex-col gap-1.5 bg-black p-2">
	<div class="flex items-center gap-2">
		<a href="/picking" class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black">←</a>
		<div class="min-w-0 flex-1">
			<div class="text-lg leading-tight font-black">🖨 Tisk objednávek</div>
			<div class="truncate text-[11px] {agentOk ? 'text-emerald-400' : 'font-bold text-red-300'}">
				{agentOk ? `✔ ${agent?.printer} (${agent?.host})` : agent ? '⚠ PC s tiskárnou neodpovídá – je zapnuté?' : '⚠ Tiskárna objednávek zatím není nastavená'}
			</div>
		</div>
	</div>

	<div class="grid grid-cols-2 gap-1.5">
		{#each [['b2c', 'B2C fit-house'], ['b2b', 'B2B fitprosport']] as [k, label] (k)}
			<button class="rounded-xl py-3 text-base font-black {side === k ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400'}" onclick={() => (side = k as 'b2c' | 'b2b')}
				>{label} <span class="rounded-full bg-black/30 px-2 text-sm">{count(k === 'b2b')}</span></button
			>
		{/each}
	</div>
	<div class="flex gap-1.5">
		{#each [['todo', 'K tisku'], ['all', 'Všechny'], ['skipped', 'Netisknout']] as [k, label] (k)}
			<button class="flex-1 rounded-lg py-2 text-sm font-bold {view === k ? 'bg-amber-500 text-black' : 'bg-gray-800 text-gray-300'}" onclick={() => (view = k as typeof view)}
				>{label}</button
			>
		{/each}
	</div>

	{#if result}
		<div class="rounded-lg px-3 py-2 text-sm font-bold {result.failed.length ? 'bg-red-900/70 text-red-100' : result.offline ? 'bg-amber-800 text-amber-50' : 'bg-emerald-900/70 text-emerald-100'}">
			{#if result.offline}
				⏳ Zařazeno do fronty: {result.sent} – PC s tiskárnou neodpovídá, vytiskne se, až se zapne
			{:else}
				✔ Odesláno na tiskárnu: {result.sent}
			{/if}
			{#each result.failed as f (f)}<div class="text-xs font-normal">⚠ {f}</div>{/each}
		</div>
	{/if}

	<div class="flex flex-1 flex-col gap-1.5 overflow-auto">
		{#each rows as r (r.id)}
			<div class="flex items-center gap-2 rounded-xl p-2 {picked.has(r.id) ? 'bg-blue-950 ring-1 ring-blue-600' : 'bg-gray-900'}">
				<button class="flex min-w-0 flex-1 items-center gap-2.5 text-left" onclick={() => toggle(r.id)}>
					<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xl {picked.has(r.id) ? 'bg-blue-600' : 'bg-gray-800'}"
						>{picked.has(r.id) ? '✓' : ''}</span
					>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm font-black"><span class="font-mono">{r.orderNumber}</span> · {r.customerName}</span>
						<span class="mt-0.5 inline-block rounded px-1.5 text-[10px] font-black {payState(r).tone}">{payState(r).icon} {payState(r).label}</span>
						<span class="block truncate text-[11px] text-gray-400"
							>{day(r.orderDate)} · {STATUS[r.status] ?? r.status}{delivery(r) ? ` · ${delivery(r)}` : ''}{r.currency && r.currency !== 'CZK' ? ` · ${r.currency}` : ''}</span
						>
						{#if r.printedAt}
							<span class="block text-[11px] {r.printedToday ? 'text-emerald-400' : 'font-bold text-amber-300'}"
								>{r.printedToday ? '✔ vytištěno dnes' : '↻ znovu – vytištěno'} {when(r.printedAt)}</span
							>
						{/if}
					</span>
				</button>
				<button class="shrink-0 rounded-lg px-2.5 py-2.5 text-xs font-bold {r.printSkip ? 'bg-emerald-800' : 'bg-gray-800 text-gray-300'}" onclick={() => skip(r.id, !r.printSkip)}
					>{r.printSkip ? '↶ Vrátit' : '🚫 Netisknout'}</button
				>
			</div>
		{:else}
			<div class="py-10 text-center text-gray-500">{!loaded ? 'Načítám…' : view === 'todo' ? 'Vše vytištěno 👍' : 'Nic tu není'}</div>
		{/each}
	</div>

	<div class="flex gap-1.5">
		<button class="rounded-xl bg-gray-800 px-4 text-sm font-bold" onclick={() => (picked = new Set(ids.length === rows.length ? [] : rows.map((r) => r.id)))}
			>{ids.length === rows.length && rows.length ? 'Nic' : 'Vše'}</button
		>
		<button class="flex-1 rounded-xl py-4 text-lg font-black {ids.length && !progress ? 'bg-emerald-600' : 'bg-gray-800 text-gray-500'}" disabled={!ids.length || !!progress} onclick={print}>
			🖨 Tisknout ({ids.length})
		</button>
	</div>
</div>

{#if progress}
	<div class="fixed inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-black/90 p-6 text-center">
		<div class="text-5xl">🖨</div>
		<div class="text-xl font-black">Posílám na tiskárnu… {progress.done}/{progress.total}</div>
		{#if progress.number}<div class="text-sm text-gray-400">{progress.number}</div>{/if}
		<div class="h-3 w-full max-w-sm overflow-hidden rounded-full bg-gray-800">
			<div class="h-full bg-emerald-500 transition-all" style="width: {Math.round((progress.done / Math.max(1, progress.total)) * 100)}%"></div>
		</div>
	</div>
{/if}
