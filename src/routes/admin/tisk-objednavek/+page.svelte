<script lang="ts">
	/**
	 * Printing orders on the office printer: open orders split B2C / B2B. "K tisku" = not printed yet,
	 * or printed on an earlier day and still not done. "Netisknout" hides one that just waits.
	 */
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import { sendOrdersToPrinter } from '$lib/orderPrintClient';
	import { payState } from '$lib/payState';
	let { data, form } = $props();
	let sending = $state<{ done: number; total: number } | null>(null);
	let sendResult = $state<{ sent: number; failed: string[] } | null>(null);
	async function sendToPrinter() {
		if (!ids.length || sending) return;
		sendResult = null;
		sending = { done: 0, total: ids.length };
		sendResult = await sendOrdersToPrinter(ids, '/admin/tisk-objednavek/send', (done, total) => (sending = { done, total }));
		sending = null;
		await invalidateAll();
	}

	type Row = (typeof data.list)[number];
	let side = $state<'b2c' | 'b2b'>('b2c');
	let view = $state<'todo' | 'all' | 'skipped'>('todo');
	let picked = $state<Set<number>>(new Set());
	let headOpen = $state(false);

	const inSide = (r: Row) => (side === 'b2b' ? r.isB2b : !r.isB2b);
	const inView = (r: Row) => (view === 'todo' ? r.toPrint : view === 'skipped' ? r.printSkip : !r.printSkip);
	const rows = $derived(data.list.filter((r) => inSide(r) && inView(r)));
	const count = (b2b: boolean) => data.list.filter((r) => r.isB2b === b2b && r.toPrint).length;

	// what's shown in "K tisku" starts ticked
	let seen = '';
	$effect(() => {
		const key = `${side}|${view}|${rows.map((r) => r.id).join(',')}`;
		if (key === seen) return;
		seen = key;
		picked = new Set(view === 'todo' ? rows.map((r) => r.id) : []);
	});
	const toggle = (id: number) => {
		const n = new Set(picked);
		if (n.has(id)) n.delete(id);
		else n.add(id);
		picked = n;
	};
	const ids = $derived(rows.filter((r) => picked.has(r.id)).map((r) => r.id));

	// the list refreshes itself (new orders come from Pohoda every few minutes)
	onMount(() => {
		const t = setInterval(() => document.visibilityState === 'visible' && invalidateAll(), 60_000);
		const back = () => document.visibilityState === 'visible' && invalidateAll();
		document.addEventListener('visibilitychange', back);
		return () => {
			clearInterval(t);
			document.removeEventListener('visibilitychange', back);
		};
	});

	const STATUS: Record<string, string> = { PENDING: 'čeká', PICKING: 'vychystává se', PICKED: 'vychystáno' };
	const when = (iso: string | null) =>
		iso ? new Date(iso).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
	const day = (s: string | null) => (s ? new Date(s + 'T12:00:00').toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' }) : '');
	const delivery = (r: Row) => (r.extraLines ?? []).find((l) => /gls|z[áa]silkovn|osobn|doprav|po[šs]ta|ppl|dpd|geis/i.test(l.text))?.text ?? '';
</script>

<svelte:head><title>Tisk objednávek – WMS Admin</title></svelte:head>

<div class="flex flex-col gap-3">
	<div class="flex flex-wrap items-center gap-3">
		<div class="flex-1">
			<h1 class="text-2xl font-black">🖨 Tisk objednávek</h1>
			<p class="text-xs text-gray-400">
				Nevyřízené objednávky z Pohody. Co se ten den nevyřídí, nabídne se další den k tisku znovu – když objednávka jen čeká, dej „Netisknout“.
			</p>
		</div>
		<button class="rounded-lg bg-gray-800 px-3 py-2 text-xs" onclick={() => (headOpen = !headOpen)}>✎ Hlavička dodavatele</button>
	</div>
	{#if form?.msg}<div class="rounded-lg bg-emerald-900/60 px-3 py-2 text-sm font-bold text-emerald-200">{form.msg}</div>{/if}

	{#if sendResult}
		<div class="rounded-lg px-3 py-2 text-sm font-bold {sendResult.failed.length ? 'bg-red-900/60 text-red-200' : 'bg-emerald-900/60 text-emerald-200'}">
			✔ Odesláno na tiskárnu objednávek: {sendResult.sent} – vytištěné se označí samy, jakmile vyjedou
			{#each sendResult.failed as f (f)}<div class="text-xs font-normal">⚠ {f}</div>{/each}
		</div>
	{/if}
	{#if headOpen}
		<form method="POST" action="?/supplier" use:enhance class="flex flex-col gap-2 rounded-xl bg-gray-900 p-3">
			<div class="text-sm font-bold">Hlavička „Dodavatel“ na objednávce (první řádek tučně, první čtyři řádky = adresa)</div>
			<div class="grid gap-2 md:grid-cols-2">
				<label class="flex flex-col gap-1 text-xs text-gray-400"
					>B2C – maloobchod<textarea name="text" rows="12" class="rounded-lg border border-gray-700 bg-gray-950 p-2 font-mono text-sm text-white">{data.supplier}</textarea></label
				>
				<label class="flex flex-col gap-1 text-xs text-gray-400"
					>B2B – velkoobchod<textarea name="textB2b" rows="12" class="rounded-lg border border-gray-700 bg-gray-950 p-2 font-mono text-sm text-white">{data.supplierB2b}</textarea></label
				>
			</div>
			<button class="self-start rounded-lg bg-emerald-700 px-4 py-2 font-black">Uložit</button>
		</form>
	{/if}

	<div class="grid grid-cols-2 gap-2">
		{#each [['b2c', 'B2C – fit-house'], ['b2b', 'B2B – fitprosport']] as [k, label] (k)}
			<button
				class="rounded-xl py-3 text-base font-black {side === k ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400'}"
				onclick={() => (side = k as 'b2c' | 'b2b')}
				>{label} <span class="ml-1 rounded-full bg-black/30 px-2 text-sm">{count(k === 'b2b')} k tisku</span></button
			>
		{/each}
	</div>
	<div class="flex flex-wrap items-center gap-1.5">
		{#each [['todo', 'K tisku'], ['all', 'Všechny nevyřízené'], ['skipped', 'Netisknout']] as [k, label] (k)}
			<button class="rounded-full px-3 py-1 text-sm font-bold {view === k ? 'bg-amber-500 text-black' : 'bg-gray-800 text-gray-300'}" onclick={() => (view = k as typeof view)}
				>{label}</button
			>
		{/each}
		<div class="flex-1"></div>
		{#if rows.length}
			<button class="text-xs text-sky-300 underline" onclick={() => (picked = new Set(ids.length === rows.length ? [] : rows.map((r) => r.id)))}
				>{ids.length === rows.length ? 'Zrušit výběr' : 'Vybrat vše'}</button
			>
		{/if}
	</div>

	<div class="flex flex-col gap-1">
		{#each rows as r (r.id)}
			<div class="flex items-center gap-3 rounded-xl px-3 py-2 {picked.has(r.id) ? 'bg-blue-950' : 'bg-gray-900'}">
				<input type="checkbox" class="h-5 w-5" checked={picked.has(r.id)} onchange={() => toggle(r.id)} />
				<button class="min-w-0 flex-1 text-left" onclick={() => toggle(r.id)}>
					<div class="flex flex-wrap items-baseline gap-2">
						<span class="font-mono font-black">{r.orderNumber}</span>
						<span class="truncate font-bold text-white">{r.customerName}</span>
						{#if r.currency && r.currency !== 'CZK'}<span class="rounded bg-sky-800 px-1.5 text-[10px] font-bold">{r.currency}</span>{/if}
						<span class="rounded px-1.5 text-[10px] font-black {payState(r).tone}">{payState(r).icon} {payState(r).label}</span>
					</div>
					<div class="flex flex-wrap gap-2 text-xs text-gray-400">
						<span>{day(r.orderDate)}</span>
						<span>{STATUS[r.status] ?? r.status}</span>
						{#if delivery(r)}<span>{delivery(r)}</span>{/if}
						{#if r.printedAt}
							<span class={r.printedToday ? 'text-emerald-400' : 'font-bold text-amber-300'}
								>{r.printedToday ? '✔ vytištěno dnes' : '↻ znovu – vytištěno'} {when(r.printedAt)}{r.printCount > 1 ? ` (${r.printCount}×)` : ''}</span
							>
						{:else}<span class="font-bold text-sky-300">nová</span>{/if}
					</div>
				</button>
				<form method="POST" action={r.printSkip ? '?/unskip' : '?/skip'} use:enhance>
					<input type="hidden" name="ids" value={r.id} />
					<button class="rounded-lg px-3 py-1.5 text-xs font-bold {r.printSkip ? 'bg-emerald-800' : 'bg-gray-800 text-gray-300'}"
						>{r.printSkip ? '↶ Vrátit k tisku' : '🚫 Netisknout'}</button
					>
				</form>
			</div>
		{:else}
			<div class="rounded-xl bg-gray-900 p-6 text-center text-gray-500">{view === 'todo' ? 'Vše vytištěno 👍' : 'Nic tu není'}</div>
		{/each}
	</div>

	<div class="sticky bottom-0 flex gap-2 bg-gray-950/95 py-2">
		<button
			class="flex-1 rounded-xl py-3.5 text-lg font-black {ids.length && !sending ? 'bg-emerald-600' : 'bg-gray-800 text-gray-500'}"
			disabled={!ids.length || !!sending}
			title="Pošle objednávky na tiskárnu objednávek (PC s Brotherem) – bez okna tisku"
			onclick={sendToPrinter}>{sending ? `⏳ Posílám ${sending.done}/${sending.total}…` : `🖨 Na tiskárnu objednávek (${ids.length})`}</button
		>
		<a
			href={ids.length ? `/admin/tisk-objednavek/print?ids=${ids.join(',')}` : undefined}
			target="_blank"
			class="rounded-xl px-4 py-3.5 text-center text-sm font-bold {ids.length ? 'bg-gray-700' : 'pointer-events-none bg-gray-800 text-gray-500'}"
			>🖥 Tisk z tohoto PC</a
		>
		{#if ids.length && view !== 'skipped'}
			<form method="POST" action="?/skip" use:enhance>
				<input type="hidden" name="ids" value={ids.join(',')} />
				<button class="h-full rounded-xl bg-gray-800 px-4 text-sm font-bold">🚫 Netisknout vybrané</button>
			</form>
		{/if}
	</div>
</div>
