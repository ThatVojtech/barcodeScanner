<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';

	let { data } = $props();

	let q = $state('');
	let now = $state(Date.now());
	let refreshing = $state(false);

	const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

	const rows = $derived.by(() => {
		const s = norm(q.trim());
		if (!s) return data.transactions;
		return data.transactions.filter((t) =>
			norm(
				[t.counterName, t.counterAccount, t.bankCode, t.vs, t.ks, t.ss, t.message, t.comment, t.userIdent, t.type, String(t.amount)]
					.filter(Boolean)
					.join(' ')
			).includes(s)
		);
	});
	const sumIn = $derived(rows.reduce((a, t) => a + (t.amount > 0 ? t.amount : 0), 0));
	const sumOut = $derived(rows.reduce((a, t) => a + (t.amount < 0 ? t.amount : 0), 0));
	const ago = $derived(data.fetchedAt ? Math.max(0, Math.round((now - new Date(data.fetchedAt).getTime()) / 1000)) : null);

	const fmtAmt = (n: number) => n.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	const fmtDate = (d: string) => {
		const [y, m, dd] = d.split('-');
		return `${Number(dd)}.${Number(m)}.${y?.slice(2)}`;
	};
	const fmtAgo = (s: number) => (s < 90 ? `${s} s` : `${Math.round(s / 60)} min`);

	async function refresh() {
		refreshing = true;
		await invalidateAll();
		refreshing = false;
	}

	onMount(() => {
		const tick = setInterval(() => (now = Date.now()), 1000);
		const auto = setInterval(refresh, 60_000);
		return () => {
			clearInterval(tick);
			clearInterval(auto);
		};
	});

	useBarcodeScanner({ onScan: (c) => (q = c), onKey: (k) => k === '0' && goto('/') });
</script>

<div class="flex h-[calc(100dvh-var(--top-bar,0px))] flex-col bg-black">
	<div class="flex items-center gap-1.5 border-b border-gray-800 bg-gray-950 px-2 py-1.5">
		<a href="/" class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black">←</a>
		<input
			class="w-full rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-1 text-sm text-white placeholder-gray-500"
			placeholder="Hledat (jméno, VS, zpráva, částka)…"
			bind:value={q}
		/>
		<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black" disabled={refreshing} onclick={refresh} title="Obnovit">
			{refreshing ? '…' : '⟳'}
		</button>
	</div>

	<div class="flex items-center justify-between gap-2 border-b border-gray-800 bg-gray-950 px-2 py-1 text-[11px] text-gray-400">
		<span>
			{rows.length} pohybů · 30 dní ·
			{#if ago !== null}aktualizováno před {fmtAgo(ago)}{:else}zatím nenačteno{/if}
		</span>
		<span class="tabular-nums">
			<span class="text-emerald-400">+{fmtAmt(sumIn)}</span> <span class="text-rose-400">{fmtAmt(sumOut)}</span>
		</span>
	</div>
	{#if data.error}
		<div class="bg-amber-700 px-2 py-1 text-xs font-bold text-black">{data.error}</div>
	{/if}

	<div class="flex-1 overflow-auto">
		{#each rows as t (t.id + t.date)}
			<div class="border-b border-gray-800/80 px-2 py-1.5">
				<div class="flex items-baseline justify-between gap-2">
					<span class="min-w-0 truncate text-xs font-bold text-white">
						{t.counterName || t.userIdent || t.type || '—'}
					</span>
					<span class="shrink-0 text-sm font-black tabular-nums {t.amount >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
						{t.amount > 0 ? '+' : ''}{fmtAmt(t.amount)}{t.currency !== 'CZK' ? ` ${t.currency}` : ''}
					</span>
				</div>
				<div class="flex flex-wrap gap-x-2 text-[10px] text-gray-400">
					<span class="tabular-nums">{fmtDate(t.date)}</span>
					{#if t.counterAccount}<span class="font-mono">{t.counterAccount}{t.bankCode ? `/${t.bankCode}` : ''}</span>{/if}
					{#if t.vs}<span class="font-mono">VS {t.vs}</span>{/if}
				</div>
				{#if t.message || t.comment}
					<div class="truncate text-[11px] text-gray-300">{t.message || t.comment}</div>
				{/if}
			</div>
		{:else}
			<div class="p-4 text-center text-sm text-gray-500">{q ? 'Nic nenalezeno' : 'Žádné pohyby'}</div>
		{/each}
	</div>
</div>
