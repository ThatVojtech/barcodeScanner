<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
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
	/** row whose number series is being chosen before the invoice is made */
	type Series = { ids: string; label: string };
	let choose = $state<{ key: string; series: string; suggested: string; reason: string; loading: boolean; list: Series[] } | null>(null);
	const FALLBACK: Series[] = [
		{ ids: '265', label: 'Pokladna / terminál Comgate' },
		{ ids: '266', label: 'Maloobchod (objednávky)' },
		{ ids: '267', label: 'Zahraniční velkoobchod s DIČ' },
		{ ids: '268', label: 'Zahraniční bez DIČ' },
		{ ids: '269', label: 'Velkoobchod ČR' }
	];

	async function openChoose(r: Row) {
		const key = keyOf(r);
		choose = { key, series: r.kind === 'pos' ? '265' : '', suggested: '', reason: '', loading: true, list: FALLBACK };
		try {
			const x = await (await fetch(`/api/invoices?suggest=${key}`)).json();
			if (choose?.key !== key) return;
			choose.list = x.series_list ?? FALLBACK;
			if (x.ok) {
				choose.suggested = x.series;
				choose.reason = x.reason;
				if (!choose.series) choose.series = x.series;
			} else choose.reason = `Návrh nejde zjistit (${x.error}) – vyber řadu sám`;
		} catch (e) {
			if (choose?.key === key) choose.reason = 'Návrh nejde zjistit – vyber řadu sám';
		} finally {
			if (choose?.key === key) choose.loading = false;
		}
	}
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
		if (running || !choose?.series) return;
		const key = keyOf(r);
		const series = choose.series;
		running = key;
		result = null;
		try {
			const x = await (
				await fetch('/api/invoices', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ kind: r.kind, id: r.id, series })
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
			choose = null;
			await load();
		}
	}

	// ---------- several at once: tick výdejky, every one gets its own series (pre-filled, changeable), then one by one ----------
	let picked = $state<string[]>([]);
	const isPicked = (r: Row) => picked.includes(keyOf(r));
	function togglePick(r: Row) {
		const k = keyOf(r);
		picked = picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k];
	}
	const pickable = $derived(shown.filter((r) => !r.invoiceNumber));
	const allPicked = $derived(pickable.length > 0 && pickable.every((r) => picked.includes(keyOf(r))));
	function toggleAll() {
		const keys = pickable.map(keyOf);
		picked = allPicked ? picked.filter((k) => !keys.includes(k)) : [...new Set([...picked, ...keys])];
	}
	type BatchRow = { row: Row; series: string; suggested: string; reason: string; loading: boolean; state: 'wait' | 'run' | 'ok' | 'warn' | 'err'; text: string };
	let batch = $state<{ list: Series[]; rows: BatchRow[]; running: boolean; done: boolean } | null>(null);
	async function openBatch() {
		const sel = rows.filter((r) => picked.includes(keyOf(r)) && !r.invoiceNumber);
		if (!sel.length) return;
		choose = null;
		batch = {
			list: FALLBACK,
			running: false,
			done: false,
			rows: sel.map((row) => ({ row, series: row.kind === 'pos' ? '265' : '', suggested: '', reason: '', loading: true, state: 'wait', text: '' }))
		};
		// the suggestions read Pohoda – one after another, not a burst
		for (const b of batch.rows) {
			try {
				const x = await (await fetch(`/api/invoices?suggest=${keyOf(b.row)}`)).json();
				if (!batch) return;
				if (x.series_list) batch.list = x.series_list;
				if (x.ok) {
					b.suggested = x.series;
					b.reason = x.reason;
					if (!b.series) b.series = x.series;
				} else b.reason = `Návrh nejde zjistit – vyber řadu`;
			} catch {
				b.reason = 'Návrh nejde zjistit – vyber řadu';
			} finally {
				b.loading = false;
			}
		}
	}
	const batchReady = $derived(!!batch && !batch.running && !batch.done && batch.rows.every((b) => !b.loading && !!b.series));
	const batchCounts = $derived(
		batch ? Object.entries(batch.rows.reduce<Record<string, number>>((a, b) => (b.series ? ((a[b.series] = (a[b.series] ?? 0) + 1), a) : a), {})) : []
	);
	async function runBatch() {
		if (!batch || !batchReady) return;
		batch.running = true;
		result = null;
		let okN = 0;
		let badN = 0;
		for (const b of batch.rows) {
			b.state = 'run';
			try {
				const x = await (
					await fetch('/api/invoices', {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ kind: b.row.kind, id: b.row.id, series: b.series })
					})
				).json();
				if (!x.ok) {
					b.state = 'err';
					b.text = x.error;
					badN++;
				} else {
					const warn = x.warnings?.length ? ' ⚠ ' + x.warnings.join('; ') : '';
					b.state = warn ? 'warn' : 'ok';
					b.text = (x.already ? `faktura už existovala – ${x.invoiceNumber}` : `faktura ${x.invoiceNumber}`) + warn;
					if (warn) badN++;
					else okN++;
				}
			} catch (e) {
				b.state = 'err';
				b.text = (e as Error).message;
				badN++;
			}
		}
		batch.running = false;
		batch.done = true;
		picked = [];
		if (badN) error(`Hotovo ${okN} z ${batch.rows.length} – zkontroluj označené řádky`);
		else ok();
		await load();
	}

	// back goes where we came from: Synchronizace (its button) or the home menu (Další → 2)
	let backTo = $state('/');
	afterNavigate(({ from }) => {
		if (from?.url.pathname === '/sync') backTo = '/sync';
	});
	useBarcodeScanner({
		onScan: () => {},
		onKey: (k) => {
			if (k === '0') {
				if (batch && !batch.running) batch = null;
				else if (!batch) goto(backTo);
			}
		}
	});
</script>

<div class="flex flex-1 flex-col gap-2 p-2">
	<div class="flex items-center gap-2">
		<a href={backTo} class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black">←</a>
		<h1 class="flex-1 text-lg font-black">🧾 Faktury z výdejek</h1>
	</div>
	<div class="text-[11px] text-gray-400">
		Hotové výdejky (vychystané objednávky i pokladna, posledních 60 dní). Faktura se v Pohodě vytvoří přenosem celé výdejky – stejně, jako
		když se to v Pohodě dělá ručně. Před vytvořením vybereš číselnou řadu.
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
	{#if pickable.length > 1 && pickable.length <= 50}
		<button class="self-start rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" disabled={!!running || !!batch} onclick={toggleAll}>
			{allPicked ? '☑ Zrušit výběr' : `☐ Vybrat všechny bez faktury (${pickable.length})`}
		</button>
	{/if}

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
						{#if !r.invoiceNumber}
							<input
								type="checkbox"
								class="h-5 w-5 shrink-0 self-center accent-indigo-500"
								aria-label="Vybrat {r.orderNumber}"
								checked={isPicked(r)}
								disabled={!!running || !!batch}
								onchange={() => togglePick(r)}
							/>
						{/if}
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
						{#if choose?.key === key}
							<div class="mt-1.5 rounded-lg border border-indigo-500/60 bg-gray-950 p-2">
								<div class="text-[11px] font-bold text-gray-300">Číselná řada faktury:</div>
								<div class="mt-1 flex flex-col gap-1">
									{#each choose.list as sr (sr.ids)}
										<button
											class="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm {choose.series === sr.ids
												? 'bg-indigo-600 font-black text-white'
												: 'bg-gray-800 text-gray-200'}"
											disabled={!!running}
											onclick={() => choose && (choose.series = sr.ids)}
										>
											<span class="font-mono font-black">{sr.ids}</span>
											<span class="flex-1">{sr.label}</span>
											{#if choose.suggested === sr.ids}<span class="rounded bg-emerald-600 px-1.5 text-[10px] font-black text-white">návrh</span>{/if}
										</button>
									{/each}
								</div>
								<div class="mt-1 text-[11px] text-gray-400">{choose.loading ? 'Zjišťuji zákazníka v Pohodě…' : choose.reason}</div>
								<button
									class="btn mt-1.5 w-full bg-emerald-600 py-2.5 text-sm font-black"
									disabled={!!running || !choose.series}
									onclick={() => invoice(r)}
								>
									{running === key ? 'Vytvářím fakturu…' : choose.series ? `✔ Vytvořit fakturu v řadě ${choose.series}` : 'Vyber řadu'}
								</button>
								<button class="btn mt-1 w-full bg-gray-800 py-1.5 text-xs" disabled={!!running} onclick={() => (choose = null)}>Zrušit</button>
							</div>
						{:else}
							<button class="btn mt-1.5 w-full bg-indigo-600 py-2 text-xs font-black" disabled={!!running} onclick={() => openChoose(r)}>
								🧾 Přenést na fakturu
							</button>
						{/if}
					{/if}
				</div>
			{:else}
				<div class="p-4 text-center text-sm text-gray-500">{onlyOpen ? 'Všechny výdejky mají fakturu 👍' : 'Nic tu není'}</div>
			{/each}
		</div>
	{/if}
	{#if picked.length && !batch}
		<div class="sticky bottom-0 -mx-2 mt-auto flex items-center gap-2 border-t border-gray-800 bg-gray-950 p-2">
			<button class="rounded-lg bg-gray-800 px-3 py-2.5 text-xs font-bold" onclick={() => (picked = [])}>Zrušit</button>
			<button class="flex-1 rounded-lg bg-indigo-600 py-2.5 text-sm font-black" disabled={!!running} onclick={openBatch}>
				🧾 Fakturovat vybrané ({picked.length}) → řady
			</button>
		</div>
	{/if}
</div>

{#if batch}
	<div class="fixed inset-0 z-40 flex flex-col gap-2 overflow-auto bg-black p-2">
		<div class="flex items-center gap-2">
			<button class="rounded-lg bg-gray-800 px-4 py-2.5 text-lg font-black" disabled={batch.running} onclick={() => (batch = null)}>←</button>
			<h2 class="flex-1 text-lg font-black">{batch.done ? 'Výsledek' : `Faktury: ${batch.rows.length} výdejek`}</h2>
		</div>
		{#if !batch.done}
			<div class="text-[11px] text-gray-400">Každá výdejka má svou číselnou řadu – předvyplněnou podle zákazníka. Zkontroluj je, pak vytvoř. Faktury se vytvoří po jedné, popořadě.</div>
		{/if}
		<div class="flex flex-col gap-1.5">
			{#each batch.rows as b (keyOf(b.row))}
				<div
					class="rounded-lg p-2 text-xs {b.state === 'ok'
						? 'bg-emerald-950'
						: b.state === 'err'
							? 'bg-red-950'
							: b.state === 'warn'
								? 'bg-amber-950'
								: b.state === 'run'
									? 'bg-indigo-950'
									: 'bg-gray-900'}"
				>
					<div class="flex items-baseline gap-2">
						<span class="font-black text-white">{b.row.orderNumber || '—'}</span>
						<span class="min-w-0 flex-1 truncate text-gray-300">{b.row.customer}</span>
						{#if b.row.total != null}<span class="font-black whitespace-nowrap text-white">{fmt(b.row.total)} Kč</span>{/if}
					</div>
					{#if b.state === 'wait'}
						<select
							class="mt-1.5 w-full rounded-lg border px-2 py-2 text-sm font-bold {b.series ? 'border-gray-700 bg-gray-800 text-white' : 'border-amber-500 bg-gray-950 text-amber-300'}"
							disabled={batch.running || b.loading}
							bind:value={b.series}
						>
							<option value="" disabled>{b.loading ? 'Zjišťuji zákazníka v Pohodě…' : '— vyber číselnou řadu —'}</option>
							{#each batch.list as sr (sr.ids)}
								<option value={sr.ids}>{sr.ids} · {sr.label}{b.suggested === sr.ids ? ' (návrh)' : ''}</option>
							{/each}
						</select>
						{#if b.reason}<div class="mt-0.5 text-[11px] text-gray-400">{b.reason}</div>{/if}
					{:else}
						<div class="mt-1 font-bold {b.state === 'ok' ? 'text-emerald-300' : b.state === 'err' ? 'text-red-300' : b.state === 'warn' ? 'text-amber-300' : 'text-indigo-300'}">
							{b.state === 'run' ? `Vytvářím fakturu v řadě ${b.series}…` : `${b.state === 'ok' ? '✔' : b.state === 'warn' ? '⚠' : '✖'} řada ${b.series}: ${b.text}`}
						</div>
					{/if}
				</div>
			{/each}
		</div>
		<div class="sticky bottom-0 mt-auto flex flex-col gap-1.5 border-t border-gray-800 bg-black pt-2">
			{#if batch.done}
				<button class="w-full rounded-lg bg-gray-800 py-3 text-sm font-black" onclick={() => (batch = null)}>Zpět na seznam</button>
			{:else}
				{#if batchCounts.length}
					<div class="text-center text-[11px] text-gray-400">{batchCounts.map(([sr, n]) => `řada ${sr}: ${n}×`).join(' · ')}</div>
				{/if}
				<button class="w-full rounded-lg bg-emerald-600 py-3 text-sm font-black disabled:opacity-40" disabled={!batchReady} onclick={runBatch}>
					{batch.running
						? 'Vytvářím faktury…'
						: batch.rows.some((b) => b.loading)
							? 'Načítám návrhy řad…'
							: batch.rows.some((b) => !b.series)
								? 'Vyber řadu u všech'
								: `✔ Vytvořit ${batch.rows.length} ${batch.rows.length === 1 ? 'fakturu' : batch.rows.length < 5 ? 'faktury' : 'faktur'}`}
				</button>
			{/if}
		</div>
	</div>
{/if}
