<script lang="ts">
	/**
	 * Czech or Slovak labels for a picking order: products of the order that have a label, tick which to
	 * print and how many (prefilled with the ordered amount – lower it when part is already labelled).
	 * CZ / SK switch at the top (each language has its own labels and pairs). Prints on the TJ45.
	 */
	import { ok, error } from '$lib/feedback.svelte';
	import { labelPng, renderLabel, type LabelPara, type LabelSize } from '$lib/labelRender';
	import LabelPicker from '$lib/components/LabelPicker.svelte';

	type Item = { productId: number; name: string; qty: number; picked: number; labelId: number; title: string; paras: LabelPara[]; confirmed: boolean };
	let { orderId, orderNumber, onclose }: { orderId: number; orderNumber: string; onclose: () => void } = $props();

	let items = $state<(Item & { on: boolean; copies: number })[] | null>(null);
	/** Czech (default) or Slovak labels */
	let lang = $state<'cz' | 'sk'>('cz');
	let size = $state<LabelSize | null>(null);
	let err = $state('');
	let msg = $state('');
	let busy = $state(false);
	let show = $state<number | null>(null);
	let without = $state<{ productId: number; name: string; qty: number }[]>([]);
	/** printing of this order's labels (last hour) – shown so nobody taps Tisknout again while the printer works */
	type St = { jobs: number; waiting: number; printing: number; done: number; failed: number; cancelled: number; lastAt: string | null };
	let st = $state<St | null>(null);
	/** the server said "already printing / printed" – ask before printing again */
	let repeat = $state<string | null>(null);
	let againArmed = $state(false);
	const left = $derived(st ? st.waiting + st.printing : 0);
	async function loadStatus() {
		try {
			const r = await (await fetch(`/api/labels/print?order=${encodeURIComponent(orderNumber)}&lang=${lang}`)).json();
			if (r.ok) st = r;
		} catch {}
	}
	loadStatus();
	$effect(() => {
		if (!left) return;
		const t = setInterval(loadStatus, 2000);
		return () => clearInterval(t);
	});
	async function cancelRest() {
		busy = true;
		try {
			const r = await (
				await fetch('/api/labels/print', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'cancel', order: orderNumber, lang }) })
			).json();
			if (r.ok) {
				st = r;
				repeat = null;
				ok();
				msg = r.cancelledJobs ? `✔ Zastaveno – zbytek popisků se tisknout nebude${r.printing ? ' (ten, co je zrovna v tiskárně, ještě doběhne)' : ''}` : '✔ Už nebylo co zastavit';
			} else error(r.error);
		} catch (e) {
			error('Chyba spojení: ' + (e as Error).message);
		} finally {
			busy = false;
		}
	}

	/** product whose label is being changed / chosen */
	let picking = $state<{ productId: number; name: string; labelId: number | null } | null>(null);

	async function load() {
		try {
			const want = lang;
			const r = await (await fetch(`/api/labels/order/${orderId}?lang=${want}`)).json();
			if (want !== lang) return;
			if (!r.ok) {
				err = r.error;
				return;
			}
			size = r.size;
			// keep what was ticked / typed when reloading after a change
			const prev = new Map((items ?? []).map((i) => [i.productId, i]));
			items = (r.items as Item[]).map((i) => ({ ...i, on: prev.get(i.productId)?.on ?? true, copies: prev.get(i.productId)?.copies ?? i.qty }));
			without = r.without ?? [];
		} catch (e) {
			err = 'Chyba spojení: ' + (e as Error).message;
		}
	}
	load();

	function setLang(l: 'cz' | 'sk') {
		if (l === lang || busy) return;
		lang = l;
		items = null;
		without = [];
		st = null;
		repeat = null;
		againArmed = false;
		msg = '';
		err = '';
		show = null;
		load();
		loadStatus();
	}

	const chosen = $derived((items ?? []).filter((i) => i.on && i.copies > 0));
	const total = $derived(chosen.reduce((s, i) => s + i.copies, 0));

	function preview(canvas: HTMLCanvasElement, paras: LabelPara[]) {
		if (size) renderLabel(canvas, paras, size);
	}

	async function print(again = false) {
		if (!size || !chosen.length || busy) return;
		busy = true;
		msg = '';
		againArmed = false;
		try {
			// one picture per label; the same label for several flavours is printed once with the sum of pieces
			const byLabel = new Map<number, { labelId: number; copies: number; paras: LabelPara[] }>();
			for (const i of chosen) {
				const x = byLabel.get(i.labelId);
				if (x) x.copies += i.copies;
				else byLabel.set(i.labelId, { labelId: i.labelId, copies: i.copies, paras: i.paras });
			}
			const sz = size;
			const payload = [...byLabel.values()].map((x) => ({ labelId: x.labelId, copies: x.copies, png: labelPng(x.paras, sz).png }));
			const r = await (
				await fetch('/api/labels/print', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: payload, order: orderNumber, again, lang }) })
			).json();
			if (r.repeat) {
				repeat = r.error;
				st = r;
				error(r.error);
				return;
			}
			repeat = null;
			if (!r.ok) {
				msg = r.error;
				error(r.error);
				return;
			}
			ok();
			msg = `✔ ${r.copies} ks ${lang === 'sk' ? 'slovenských ' : ''}popisků posláno na tiskárnu TJ45`;
			await loadStatus();
		} catch (e) {
			msg = 'Chyba spojení: ' + (e as Error).message;
			error(msg);
		} finally {
			busy = false;
		}
	}
</script>

<div class="fixed inset-0 z-40 flex flex-col gap-2 overflow-auto bg-gray-950 p-2.5">
	<div class="flex items-center justify-between">
		<h2 class="text-base font-black">🏷 {lang === 'sk' ? 'Slovenské' : 'České'} popisky</h2>
		<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={onclose}>✕ Zavřít</button>
	</div>

	<!-- which language: each has its own labels -->
	<div class="grid shrink-0 grid-cols-2 gap-1.5">
		{#each [['cz', '🇨🇿 Česky'], ['sk', '🇸🇰 Slovensky']] as [l, label] (l)}
			<button
				class="rounded-xl py-3 text-base font-black {lang === l ? (l === 'sk' ? 'bg-blue-600 text-white ring-2 ring-blue-300' : 'bg-red-600 text-white ring-2 ring-red-300') : 'bg-gray-800 text-gray-400'}"
				disabled={busy}
				onclick={() => setLang(l as 'cz' | 'sk')}>{label}</button
			>
		{/each}
	</div>

	{#if err}
		<div class="rounded-lg bg-red-900/60 p-2 text-sm font-bold text-red-200">{err}</div>
	{:else if !items}
		<div class="p-4 text-center text-sm text-gray-400">Načítám…</div>
	{:else}
		{#if !items.length}
			<div class="rounded-lg bg-gray-900 p-3 text-sm text-gray-300">Žádný produkt v této objednávce zatím nemá {lang === 'sk' ? 'slovenský' : 'český'} popisek – vyber ho níže.</div>
		{/if}
		<div class="text-[11px] text-gray-400">Zaškrtni, co polepit, a kolik kusů. Když je část už polepená, sniž počet.</div>
		{#each items as it (it.productId)}
			<div class="flex flex-col gap-1.5 rounded-lg p-2 {it.on ? 'bg-gray-900 ring-1 ring-amber-500/50' : 'bg-gray-900/50'}">
				<div class="flex items-start gap-2">
					<button class="mt-0.5 h-7 w-7 shrink-0 rounded-lg text-lg font-black {it.on ? 'bg-amber-500 text-black' : 'bg-gray-800 text-gray-500'}" onclick={() => (it.on = !it.on)}
						>{it.on ? '✓' : ''}</button
					>
					<button class="min-w-0 flex-1 text-left" onclick={() => (show = show === it.productId ? null : it.productId)}>
						<div class="text-xs leading-tight font-bold text-white">{it.name}</div>
						<div class="text-[10px] text-gray-400">
							popisek: {it.title}{it.confirmed ? '' : ' · ⚠ neověřený pár'} · <span class="underline">{show === it.productId ? 'skrýt' : 'ukázat'}</span>
						</div>
					</button>
					<button
						class="shrink-0 rounded-lg bg-gray-800 px-2 py-1.5 text-[11px] font-bold text-amber-300"
						onclick={() => (picking = { productId: it.productId, name: it.name, labelId: it.labelId })}>Změnit</button
					>
				</div>
				{#if it.on}
					<div class="flex items-center gap-1.5">
						<span class="flex-1 text-[11px] text-gray-400">v objednávce {it.qty} ks</span>
						<button class="h-9 w-10 rounded-lg bg-gray-800 text-lg font-black" onclick={() => (it.copies = Math.max(0, it.copies - 1))}>−</button>
						<input class="h-9 w-14 rounded-lg bg-black text-center text-lg font-black" inputmode="numeric" bind:value={it.copies} />
						<button class="h-9 w-10 rounded-lg bg-gray-800 text-lg font-black" onclick={() => (it.copies = Math.min(500, it.copies + 1))}>+</button>
						{#if it.copies !== it.qty}
							<button class="h-9 rounded-lg bg-gray-800 px-2 text-[11px] font-bold" onclick={() => (it.copies = it.qty)}>vše</button>
						{/if}
					</div>
				{/if}
				{#if show === it.productId}
					<canvas use:preview={it.paras} class="mx-auto w-56 rounded border border-gray-700 bg-white"></canvas>
				{/if}
			</div>
		{/each}

		{#if without.length}
			<div class="mt-1 text-[11px] font-bold text-gray-400">Bez popisku</div>
			{#each without as w (w.productId)}
				<div class="flex items-center gap-2 rounded-lg bg-gray-900/50 p-2">
					<div class="min-w-0 flex-1 text-xs leading-tight text-gray-300">{w.name}</div>
					<button
						class="shrink-0 rounded-lg bg-gray-800 px-2 py-1.5 text-[11px] font-bold text-amber-300"
						onclick={() => (picking = { productId: w.productId, name: w.name, labelId: null })}>+ Vybrat popisek</button
					>
				</div>
			{/each}
		{/if}

		{#if st && st.jobs && (left || st.done)}
			<div class="rounded-lg p-2 text-sm font-bold {left ? 'bg-sky-900/70 text-sky-100' : 'bg-emerald-900/50 text-emerald-200'}">
				{#if left}
					🖨 Tiskne se: hotovo {st.done} ks, zbývá {left} ks
					<div class="text-[11px] font-normal">Tiskárna popisky tiskne postupně – <b>nemačkej Tisknout znovu</b>, vytiskly by se dvakrát.</div>
					<button class="mt-1.5 w-full rounded-lg bg-red-700 py-2.5 text-sm font-black" disabled={busy} onclick={cancelRest}>⛔ Zastavit zbývající popisky</button>
				{:else}
					✔ Popisky k této objednávce vytištěny: {st.done} ks{st.cancelled ? ` (zastaveno ${st.cancelled} ks)` : ''}
				{/if}
			</div>
		{/if}
		{#if repeat}
			<div class="rounded-lg bg-amber-900/70 p-2 text-sm font-bold text-amber-100">
				⚠ {repeat}
				<div class="mt-1.5 flex gap-1.5">
					<button class="flex-1 rounded-lg bg-gray-800 py-2.5 text-sm font-black" onclick={() => ((repeat = null), (againArmed = false))}>Nechat být</button>
					<button
						class="flex-1 rounded-lg py-2.5 text-sm font-black {againArmed ? 'bg-red-600' : 'bg-amber-600 text-black'}"
						disabled={busy}
						onclick={() => (againArmed ? print(true) : (againArmed = true))}>{againArmed ? `Opravdu znovu ${total} ks?` : 'Přesto tisknout znovu'}</button
					>
				</div>
			</div>
		{/if}
		{#if msg}
			<div class="rounded-lg p-2 text-sm font-bold {msg.startsWith('✔') ? 'bg-emerald-900/60 text-emerald-200' : 'bg-red-900/60 text-red-200'}">{msg}</div>
		{/if}
		<button class="btn mt-auto shrink-0 bg-amber-500 py-4 text-lg font-black text-black" disabled={busy || !total || !!repeat} onclick={() => print()}>
			{busy ? 'Posílám na tiskárnu…' : total ? `🖨 Tisknout ${total} ks ${lang === 'sk' ? 'SK ' : ''}popisků` : 'Nic není vybráno'}
		</button>
	{/if}
</div>

{#if picking && size}
	<LabelPicker
		productId={picking.productId}
		productName={picking.name}
		currentId={picking.labelId}
		{size}
		{lang}
		onpicked={() => ((picking = null), load())}
		onclose={() => (picking = null)}
	/>
{/if}
