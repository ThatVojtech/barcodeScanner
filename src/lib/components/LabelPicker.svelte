<script lang="ts">
	/**
	 * "Změnit popisek": choose which Czech label goes on a product. The best fitting labels come first,
	 * search narrows the list, tap shows a big preview, "Použít" saves it (for all flavours by default).
	 * Same window on the scanner (order → Popisky) and in the admin.
	 */
	import { onMount } from 'svelte';
	import { ui } from '$lib/feedback.svelte';
	import { renderLabel, type LabelPara, type LabelSize } from '$lib/labelRender';

	type L = { id: number; title: string; folder: string; source: string; paras: LabelPara[]; score: number };
	let {
		productId,
		productName,
		currentId = null,
		size,
		linkUrl = '/api/labels/link',
		lang = 'cz',
		onpicked,
		onclose
	}: {
		productId: number;
		productName: string;
		currentId?: number | null;
		size: LabelSize;
		/** '/api/labels/link' (scanner, operator) or '/admin/popisky/link' (admin) */
		linkUrl?: string;
		/** which language's labels: 'cz' or 'sk' */
		lang?: 'cz' | 'sk';
		onpicked: (labelId: number | null) => void;
		onclose: () => void;
	} = $props();

	let q = $state('');
	let list = $state<L[] | null>(null);
	let sel = $state<L | null>(null);
	let group = $state(true);
	let busy = $state(false);
	let err = $state('');
	let removeArmed = $state(false);
	let timer: ReturnType<typeof setTimeout>;
	let seq = 0;

	onMount(() => {
		ui.overlay = true;
		load();
		return () => (ui.overlay = false);
	});

	async function load() {
		const my = ++seq;
		try {
			const r = await (await fetch(`/api/labels/list?product=${productId}&lang=${lang}&q=${encodeURIComponent(q.trim())}`)).json();
			if (my !== seq) return;
			list = r.labels ?? [];
			if (!sel && list && !q.trim()) sel = list.find((l) => l.id === currentId) ?? null;
		} catch (e) {
			err = 'Chyba spojení: ' + (e as Error).message;
		}
	}
	function typed() {
		clearTimeout(timer);
		timer = setTimeout(load, 250);
	}

	async function save(labelId: number | null) {
		busy = true;
		err = '';
		try {
			const r = await (
				await fetch(linkUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productId, labelId, group, lang }) })
			).json();
			if (!r.ok) {
				err = r.error;
				return;
			}
			onpicked(labelId);
		} catch (e) {
			err = 'Chyba spojení: ' + (e as Error).message;
		} finally {
			busy = false;
		}
	}

	function preview(canvas: HTMLCanvasElement, paras: LabelPara[]) {
		renderLabel(canvas, paras, size);
		return { update: (p: LabelPara[]) => renderLabel(canvas, p, size) };
	}
</script>

<div class="fixed inset-0 z-[52] flex justify-center bg-black/80 sm:p-6">
	<div class="flex w-full max-w-3xl flex-col gap-2 overflow-hidden bg-gray-950 p-2.5 sm:rounded-2xl sm:border sm:border-gray-700">
		<div class="flex items-start gap-2">
			<div class="min-w-0 flex-1">
				<div class="text-[11px] font-bold text-gray-400">{lang === 'sk' ? '🇸🇰 Slovenský' : '🇨🇿 Český'} popisek pro produkt</div>
				<div class="text-sm leading-tight font-black text-white">{productName}</div>
			</div>
			<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={onclose}>✕ Zavřít</button>
		</div>
		<input class="rounded-lg border border-gray-700 bg-gray-900 px-2.5 py-2 text-sm" placeholder="Hledat štítek (název, značka, gramáž)…" bind:value={q} oninput={typed} />
		<label class="flex items-center gap-2 text-xs text-gray-300"><input type="checkbox" bind:checked={group} class="h-4 w-4" /> stejný popisek i pro ostatní příchutě</label>
		{#if err}<div class="rounded bg-red-950 p-2 text-xs font-bold text-red-300">{err}</div>{/if}

		<div class="flex min-h-0 flex-1 flex-col gap-1 overflow-auto">
			{#if list === null}
				<div class="p-4 text-center text-sm text-gray-400">Načítám štítky…</div>
			{:else}
				{#each list as l (l.id)}
					<button
						class="flex items-center gap-2 rounded-lg p-1.5 text-left {sel?.id === l.id ? 'bg-amber-900/60 ring-2 ring-amber-500' : 'bg-gray-900'}"
						onclick={() => (sel = l)}
					>
						<canvas use:preview={l.paras} class="h-14 w-14 shrink-0 rounded bg-white"></canvas>
						<div class="min-w-0 flex-1">
							<div class="text-xs leading-tight font-bold text-white">{l.title}</div>
							<div class="truncate text-[10px] text-gray-500">{l.source}</div>
						</div>
						{#if l.id === currentId}<span class="shrink-0 rounded bg-emerald-800 px-1.5 text-[10px] font-black">teď</span>{/if}
						{#if !q.trim() && l.score >= 0.6}<span class="shrink-0 rounded bg-amber-700 px-1.5 text-[10px] font-black">{Math.round(l.score * 100)} %</span>{/if}
					</button>
				{:else}
					<div class="p-4 text-center text-sm text-gray-500">Žádný štítek neodpovídá hledání.</div>
				{/each}
			{/if}
		</div>

		{#if sel}
			<div class="flex gap-2 rounded-xl border border-amber-600/60 bg-gray-900 p-2">
				<canvas use:preview={sel.paras} class="h-40 w-40 shrink-0 rounded bg-white sm:h-56 sm:w-56"></canvas>
				<div class="flex min-w-0 flex-1 flex-col gap-1.5">
					<div class="text-xs font-black text-white">{sel.title}</div>
					<div class="text-[10px] break-all text-gray-500">{sel.source}</div>
					<button class="btn mt-auto bg-amber-500 py-3 text-base font-black text-black" disabled={busy} onclick={() => sel && save(sel.id)}>
						{busy ? 'Ukládám…' : '✔ Použít tento'}
					</button>
				</div>
			</div>
		{/if}
		{#if currentId}
			<button
				class="btn py-1.5 text-xs {removeArmed ? 'bg-red-700 text-white' : 'bg-gray-800 text-gray-400'}"
				disabled={busy}
				onclick={() => (removeArmed ? save(null) : ((removeArmed = true), setTimeout(() => (removeArmed = false), 4000)))}
			>
				{removeArmed ? 'Opravdu odebrat? Ťukni znovu' : 'Odebrat popisek (produkt ho nepotřebuje)'}
			</button>
		{/if}
	</div>
</div>
