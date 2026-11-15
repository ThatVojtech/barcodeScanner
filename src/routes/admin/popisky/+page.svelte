<script lang="ts">
	/**
	 * Czech product labels: import from the Word files, automatic pairing with products, checking.
	 * Every card shows the label exactly as it prints (60 × 60 mm) and the products it goes on.
	 */
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { renderLabel, labelPng, type LabelPara } from '$lib/labelRender';

	let { data, form } = $props();

	type Found = { id: number; code: string; name: string; stockQuantity: number };
	let editing = $state<number | null>(null);
	let adding = $state<number | null>(null);
	let search = $state('');
	let found = $state<Found[]>([]);
	let wholeGroup = $state(true);
	let busy = $state('');
	let printMsg = $state<Record<number, string>>({});
	let q = $state(data.q);
	let timer: ReturnType<typeof setTimeout>;

	function preview(canvas: HTMLCanvasElement, paras: LabelPara[]) {
		const draw = (p: LabelPara[]) => {
			const r = renderLabel(canvas, p, data.size);
			canvas.dataset.info = `${r.fontPt} pt${r.overflow ? ' ⚠ nevejde se' : ''}`;
			canvas.title = canvas.dataset.info;
		};
		draw(paras);
		return { update: draw };
	}

	function nav(params: Record<string, string | number | null>) {
		const u = new URL(page.url);
		for (const [k, v] of Object.entries(params)) {
			if (v === null || v === '') u.searchParams.delete(k);
			else u.searchParams.set(k, String(v));
		}
		goto(u, { keepFocus: true, noScroll: k(params) });
	}
	const k = (p: Record<string, unknown>) => 'q' in p;

	function typed() {
		clearTimeout(timer);
		timer = setTimeout(() => nav({ q, p: null }), 300);
	}

	async function findProducts() {
		const s = search.trim();
		if (s.length < 2) {
			found = [];
			return;
		}
		found = await (await fetch(`/api/products/search?q=${encodeURIComponent(s)}`)).json();
	}

	async function testPrint(id: number, paras: LabelPara[]) {
		printMsg[id] = 'Posílám…';
		const { png } = labelPng(paras, data.size);
		const r = await (
			await fetch('/admin/popisky/print', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ labelId: id, copies: 1, png }] }) })
		).json();
		printMsg[id] = r.ok ? '✔ Ve frontě na TJ45' : `⚠ ${r.error}`;
	}

	const pending = (busyName: string) => () => {
		busy = busyName;
		return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			busy = '';
		};
	};
	const TABS = [
		['review', 'Ke kontrole'],
		['confirmed', 'Potvrzené'],
		['unlinked', 'Bez produktu'],
		['all', 'Všechny soubory']
	] as const;
</script>

<div class="mx-auto flex max-w-6xl flex-col gap-3 p-4">
	<div class="flex flex-wrap items-center gap-2">
		<a href="/admin" class="rounded-lg bg-gray-800 px-3 py-1.5 font-black">←</a>
		<h1 class="flex-1 text-2xl font-black">🏷 České popisky produktů</h1>
		<form method="POST" action="?/import" use:enhance={pending('import')}>
			<button class="rounded-lg bg-gray-700 px-3 py-2 text-sm font-black" disabled={!!busy}>{busy === 'import' ? 'Načítám…' : '📂 Načíst ze složky'}</button>
		</form>
		<form method="POST" action="?/suggest" use:enhance={pending('suggest')}>
			<button class="rounded-lg bg-amber-600 px-3 py-2 text-sm font-black text-black" disabled={!!busy}>{busy === 'suggest' ? 'Páruji…' : '🤖 Spárovat s produkty'}</button>
		</form>
	</div>
	<p class="text-xs text-gray-400">
		Složka: <span class="font-mono">{data.dir}</span> (přednost má podsložka BARCODE; „stare“ a „EANY ACURATTE“ se přeskakují, slovenské se nepárují).
		Popisků k použití: <b class="text-white">{data.counts.labels}</b> · páry ke kontrole: <b class="text-amber-300">{data.counts.suggested}</b> · potvrzené:
		<b class="text-emerald-300">{data.counts.confirmed}</b>. Tisk {data.size.wMm} × {data.size.hMm} mm, {data.size.dpi} dpi. U objednávky na čtečce se pak objeví 🏷 Popisky.
	</p>
	{#if form?.msg}
		<div class="rounded-lg p-2 text-sm font-bold {form.msg.startsWith('⚠') ? 'bg-red-950 text-red-300' : 'bg-emerald-950 text-emerald-300'}">{form.msg}</div>
	{/if}

	<div class="flex flex-wrap items-center gap-1.5">
		{#each TABS as [t, label] (t)}
			<button class="rounded-lg px-3 py-1.5 text-sm font-bold {data.tab === t ? 'bg-sky-500 text-black' : 'bg-gray-800'}" onclick={() => nav({ tab: t, p: null })}>{label}</button>
		{/each}
		<input class="ml-auto w-72 rounded-lg bg-gray-800 px-3 py-1.5 text-sm" placeholder="Hledat popisek nebo produkt…" bind:value={q} oninput={typed} />
	</div>
	<div class="text-xs text-gray-500">{data.total} popisků{data.tab === 'review' ? ' – nejméně jisté páry nahoře' : ''}</div>

	<div class="grid gap-3 lg:grid-cols-2">
		{#each data.labels as l (l.id)}
			{@const suggested = l.links.filter((x) => x.status === 'suggested')}
			<div class="flex gap-3 rounded-2xl bg-gray-900 p-3 {l.hidden || l.dup || l.lang !== 'cz' ? 'opacity-60' : ''}">
				<div class="flex shrink-0 flex-col items-center gap-1">
					<canvas use:preview={l.paras} class="h-[180px] w-[180px] rounded border border-gray-700 bg-white [image-rendering:pixelated]"></canvas>
					<button class="w-full rounded bg-gray-800 px-2 py-1 text-[11px] font-bold" onclick={() => testPrint(l.id, l.paras)}>🖨 Zkušební tisk</button>
					{#if printMsg[l.id]}<div class="w-[180px] text-center text-[10px] text-gray-300">{printMsg[l.id]}</div>{/if}
				</div>
				<div class="flex min-w-0 flex-1 flex-col gap-1.5">
					<div class="text-sm leading-tight font-black">{l.title}</div>
					<div class="flex flex-wrap gap-1 text-[10px]">
						<span class="truncate font-mono text-gray-500" title={l.source}>{l.source}</span>
						{#if l.preferred}<span class="rounded bg-sky-900 px-1 text-sky-200">BARCODE</span>{/if}
						{#if l.lang !== 'cz'}<span class="rounded bg-gray-700 px-1">SK</span>{/if}
						{#if l.dup}<span class="rounded bg-gray-700 px-1">duplicita</span>{/if}
						{#if l.hidden}<span class="rounded bg-gray-700 px-1">skrytý</span>{/if}
						{#if l.edited}<span class="rounded bg-violet-900 px-1 text-violet-200">upraveno</span>{/if}
					</div>

					<div class="flex flex-col gap-1">
						{#each l.links as x (x.productId)}
							<div class="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs {x.status === 'confirmed' ? 'bg-emerald-950' : 'bg-amber-950'}">
								<span class="min-w-0 flex-1 truncate" title={`${x.name} (${x.code})`}>{x.name}</span>
								<span class="shrink-0 text-[10px] text-gray-400">{x.stock} ks</span>
								{#if x.status === 'suggested'}
									<span class="shrink-0 text-[10px] font-bold text-amber-300">{Math.round(x.score * 100)} %</span>
									<form method="POST" action="?/confirm" use:enhance>
										<input type="hidden" name="products" value={x.productId} />
										<button class="rounded bg-emerald-700 px-1.5 font-black" title="Potvrdit">✓</button>
									</form>
								{:else}
									<span class="shrink-0 text-emerald-400">✔</span>
								{/if}
								<form method="POST" action="?/unlink" use:enhance>
									<input type="hidden" name="products" value={x.productId} />
									<button class="rounded bg-gray-800 px-1.5 font-black text-red-300" title="Odebrat">✕</button>
								</form>
							</div>
						{:else}
							<div class="text-xs text-gray-500">Zatím na žádném produktu.</div>
						{/each}
					</div>

					<div class="flex flex-wrap gap-1.5">
						{#if suggested.length > 1}
							<form method="POST" action="?/confirm" use:enhance>
								<input type="hidden" name="products" value={suggested.map((x) => x.productId).join(',')} />
								<button class="rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-black">✓ Potvrdit vše ({suggested.length})</button>
							</form>
						{/if}
						{#if suggested.length}
							<form method="POST" action="?/unlink" use:enhance>
								<input type="hidden" name="products" value={suggested.map((x) => x.productId).join(',')} />
								<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold text-red-300">✕ Zamítnout návrhy</button>
							</form>
						{/if}
						<button
							class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold"
							onclick={() => {
								adding = adding === l.id ? null : l.id;
								search = '';
								found = [];
							}}>+ Přidat produkt</button
						>
						<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={() => (editing = editing === l.id ? null : l.id)}>✏ Upravit text</button>
						<form method="POST" action="?/hide" use:enhance>
							<input type="hidden" name="label" value={l.id} />
							<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold text-gray-400">{l.hidden ? 'Zobrazit' : 'Skrýt'}</button>
						</form>
					</div>

					{#if adding === l.id}
						<div class="flex flex-col gap-1 rounded-lg bg-gray-950 p-2">
							<input class="rounded bg-gray-800 px-2 py-1 text-sm" placeholder="Hledat produkt (název, kód, EAN)…" bind:value={search} oninput={findProducts} />
							<label class="flex items-center gap-1.5 text-xs text-gray-300"
								><input type="checkbox" bind:checked={wholeGroup} /> i všem ostatním příchutím stejného produktu</label
							>
							{#each found.slice(0, 12) as p (p.id)}
								<form method="POST" action="?/link" use:enhance={() => async ({ update }) => {
									await update({ reset: false });
									adding = null;
								}}>
									<input type="hidden" name="label" value={l.id} />
									<input type="hidden" name="product" value={p.id} />
									{#if wholeGroup}<input type="hidden" name="group" value="1" />{/if}
									<button class="w-full truncate rounded bg-gray-800 px-2 py-1 text-left text-xs hover:bg-gray-700">{p.name} <span class="text-gray-500">· {p.code} · {p.stockQuantity} ks</span></button>
								</form>
							{/each}
						</div>
					{/if}

					{#if editing === l.id}
						<form method="POST" action="?/edit" class="flex flex-col gap-1" use:enhance={() => async ({ update }) => {
								await update({ reset: false });
								editing = null;
							}}>
							<input type="hidden" name="label" value={l.id} />
							<textarea name="text" rows="10" class="rounded bg-gray-950 p-2 font-mono text-xs">{l.text}</textarea>
							<div class="text-[10px] text-gray-500">Jeden odstavec na řádek, první řádek je název. Tučně: **Složení:**</div>
							<button class="self-start rounded-lg bg-teal-700 px-3 py-1 text-xs font-black">Uložit text</button>
						</form>
					{/if}
				</div>
			</div>
		{:else}
			<div class="col-span-2 p-6 text-center text-gray-500">
				{data.counts.all ? 'Nic tu není.' : 'Zatím žádné popisky – klikni na „📂 Načíst ze složky“ a pak „🤖 Spárovat s produkty“.'}
			</div>
		{/each}
	</div>

	{#if data.pages > 1}
		<div class="flex items-center justify-center gap-2">
			<button class="rounded-lg bg-gray-800 px-3 py-1.5 text-sm" disabled={data.page === 0} onclick={() => nav({ p: data.page - 1 })}>←</button>
			<span class="text-sm">strana {data.page + 1} / {data.pages}</span>
			<button class="rounded-lg bg-gray-800 px-3 py-1.5 text-sm" disabled={data.page >= data.pages - 1} onclick={() => nav({ p: data.page + 1 })}>→</button>
		</div>
	{/if}
</div>
