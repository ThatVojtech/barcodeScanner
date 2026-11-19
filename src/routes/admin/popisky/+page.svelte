<script lang="ts">
	/**
	 * Czech product labels: import from the Word files, automatic pairing with products, checking.
	 * Every card shows the label exactly as it prints (60 × 60 mm) and the products it goes on.
	 */
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { goto, invalidateAll } from '$app/navigation';
	import { renderLabel, labelPng, type LabelPara } from '$lib/labelRender';
	import LabelPicker from '$lib/components/LabelPicker.svelte';

	let { data, form } = $props();

	type Found = { id: number; code: string; name: string; stockQuantity: number };
	let editing = $state<number | null>(null);
	// click on a paired label → big preview of what is being confirmed
	type Peek = { labelId: number; products: number[]; name: string; status: string | null; score: number | null; productId: number };
	let peek = $state<Peek | null>(null);
	let peekLabel = $state<{ title: string; source: string; paras: LabelPara[] } | null>(null);
	let peekErr = $state('');
	async function openPeek(p: Peek) {
		peek = p;
		peekLabel = null;
		peekErr = '';
		try {
			const r = await (await fetch(`/admin/popisky/label/${p.labelId}`)).json();
			if (r.ok) peekLabel = r.label;
			else peekErr = r.error;
		} catch (e) {
			peekErr = (e as Error).message;
		}
	}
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
	/** "Změnit popisek" for a product (all flavours by default) */
	let picking = $state<{ productId: number; name: string; labelId: number | null } | null>(null);
	/** new label: upload a .docx/.odt or write it; optionally straight onto a product */
	let adding2 = $state<{ productId: number | null; name: string | null } | null>(null);
	let upText = $state('');
	let upGroup = $state(true);
	let upMsg = $state('');
	let upBusy = $state(false);
	async function upload(e: SubmitEvent) {
		e.preventDefault();
		const fd = new FormData(e.currentTarget as HTMLFormElement);
		if (adding2?.productId) fd.set('productId', String(adding2.productId));
		fd.set('lang', data.lang);
		if (upGroup) fd.set('group', '1');
		upBusy = true;
		upMsg = '';
		try {
			const r = await (await fetch('/admin/popisky/upload', { method: 'POST', body: fd })).json();
			if (!r.ok) {
				upMsg = '⚠ ' + r.error;
				return;
			}
			upMsg = `✔ Popisek „${r.label.title}“ přidán${r.products ? ` a přiřazen ${r.products} ${r.products === 1 ? 'produktu' : 'produktům'}` : ''}`;
			upText = '';
			await invalidateAll();
			setTimeout(() => (adding2 = null), 1200);
		} catch (err) {
			upMsg = '⚠ ' + (err as Error).message;
		} finally {
			upBusy = false;
		}
	}
	const FILTERS = [
		['suggested', 'Neověřené návrhy'],
		['none', 'Skladem bez popisku'],
		['confirmed', 'Potvrzené'],
		['all', 'Všechny produkty']
	] as const;
	const PLACEHOLDER = 'Název produktu – 300 g\n**Složení:** …\n**Doporučené dávkování:** …\n**Upozornění:** …\n**Distributor:** Fit pro sport s.r.o., …';
	const sameLabel = (vs: { labelId: number | null }[]) => vs.every((v) => v.labelId === vs[0].labelId);
	const TABS = [
		['products', 'Podle produktů'],
		['review', 'Ke kontrole'],
		['confirmed', 'Potvrzené'],
		['unlinked', 'Bez produktu'],
		['all', 'Všechny soubory']
	] as const;
</script>

<svelte:head><title>{data.lang === 'sk' ? 'Slovenské' : 'České'} popisky – WMS Admin</title></svelte:head>

<div class="flex flex-col gap-3">
	<div class="flex flex-wrap items-center gap-2">
		<h1 class="text-2xl font-black">🏷 {data.lang === 'sk' ? 'Slovenské' : 'České'} popisky produktů</h1>
		<div class="flex flex-1 gap-1">
			{#each [['cz', '🇨🇿 CZ'], ['sk', '🇸🇰 SK']] as [lg, label] (lg)}
				<button
					class="rounded-lg px-3 py-1.5 text-sm font-black {data.lang === lg ? 'bg-white text-black' : 'bg-gray-800 text-gray-300'}"
					onclick={() => nav({ lang: lg === 'cz' ? null : lg, p: null, q: null, f: null })}>{label}</button
				>
			{/each}
		</div>
		<button class="rounded-lg bg-teal-700 px-3 py-2 text-sm font-black" onclick={() => ((adding2 = { productId: null, name: null }), (upMsg = ''))}>➕ Nový popisek</button>
		<form method="POST" action="?lang={data.lang}&/import" use:enhance={pending('import')}>
			<button class="rounded-lg bg-gray-700 px-3 py-2 text-sm font-black" disabled={!!busy}>{busy === 'import' ? 'Načítám…' : '📂 Načíst ze složky'}</button>
		</form>
		<form method="POST" action="?lang={data.lang}&/suggest" use:enhance={pending('suggest')}>
			<button class="rounded-lg bg-amber-600 px-3 py-2 text-sm font-black text-black" disabled={!!busy}>{busy === 'suggest' ? 'Páruji…' : '🤖 Spárovat s produkty'}</button>
		</form>
	</div>
	<p class="text-xs text-gray-400">
		Složka: <span class="font-mono">{data.dir}</span> (přednost má podsložka BARCODE; „stare“ a „EANY ACURATTE“ se přeskakují; slovenské se poznají podle podsložky „SK“ nebo „SK“ v názvu souboru a mají vlastní párování).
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
	<div class="text-xs text-gray-500">
		{data.tab === 'products' ? `${data.total} produktů – podle zásoby` : `${data.total} popisků${data.tab === 'review' ? ' – nejméně jisté páry nahoře' : ''}`}
	</div>

	{#if data.tab === 'products'}
		<div class="flex flex-wrap gap-1.5">
			{#each FILTERS as [f, label] (f)}
				<button class="rounded-full px-3 py-1 text-xs font-bold {data.f === f ? 'bg-amber-500 text-black' : 'bg-gray-800 text-gray-300'}" onclick={() => nav({ f, p: null })}>{label}</button>
			{/each}
		</div>
		<div class="flex flex-col gap-2">
			{#each data.groups as g (g.key)}
				{@const one = sameLabel(g.variants)}
				<div class="rounded-2xl bg-gray-900 p-3">
					<div class="flex flex-wrap items-baseline gap-2">
						<div class="min-w-0 flex-1 text-sm font-black text-white">{g.name}</div>
						<div class="text-xs text-gray-400">{g.variants.length > 1 ? `${g.variants.length} příchutí · ` : ''}<b class="text-white">{g.stock}</b> ks skladem</div>
					</div>
					{#if one}
						{@const v = g.variants[0]}
						<div class="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs {v.status === 'confirmed' ? 'bg-emerald-950' : v.status ? 'bg-amber-950' : 'bg-gray-950'}">
							{#if v.labelId}
								<button
									class="min-w-0 flex-1 rounded px-1 py-0.5 text-left hover:bg-white/10"
									title="Ukázat popisek"
									onclick={() => openPeek({ labelId: v.labelId!, products: g.variants.map((x) => x.id), name: g.name, status: v.status, score: v.score, productId: v.id })}
								>
									<span class="text-gray-400">popisek:</span> <b class="text-white underline decoration-dotted">{v.labelTitle}</b>
									{#if v.status === 'confirmed'}<span class="text-emerald-400">✔ potvrzeno</span>{:else}<span class="font-bold text-amber-300">návrh {Math.round((v.score ?? 0) * 100)} %</span>{/if}
									<span class="text-sky-300">👁 náhled</span>
								</button>
							{:else}<span class="min-w-0 flex-1 text-gray-500">bez popisku</span>{/if}
							{#if v.status === 'suggested'}
								<form method="POST" action="?lang={data.lang}&/confirm" use:enhance>
									<input type="hidden" name="products" value={g.variants.map((x) => x.id).join(',')} />
									<button class="rounded bg-emerald-700 px-2 py-1 font-black">✓ Potvrdit</button>
								</form>
							{/if}
							<button class="rounded bg-gray-700 px-2 py-1 font-bold" onclick={() => (picking = { productId: v.id, name: g.name, labelId: v.labelId })}
								>{v.labelId ? 'Změnit' : 'Vybrat popisek'}</button
							>
							<button class="rounded bg-gray-800 px-2 py-1" onclick={() => ((adding2 = { productId: v.id, name: g.name }), (upMsg = ''))}>⬆ Nahrát nový</button>
						</div>
					{:else}
						<div class="mt-1.5 flex flex-col gap-1">
							{#each g.variants as v (v.id)}
								<div class="flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-1 text-xs {v.status === 'confirmed' ? 'bg-emerald-950' : v.status ? 'bg-amber-950' : 'bg-gray-950'}">
									<span class="w-40 truncate font-bold text-gray-200" title={v.name}>{v.label ?? v.name}</span>
									<span class="w-12 text-right text-gray-500">{v.stock} ks</span>
									{#if v.labelId}
										<button
											class="min-w-0 flex-1 truncate rounded px-1 text-left hover:bg-white/10"
											title="Ukázat popisek"
											onclick={() => openPeek({ labelId: v.labelId!, products: [v.id], name: v.name, status: v.status, score: v.score, productId: v.id })}
											><b class="underline decoration-dotted">{v.labelTitle}</b> {v.status === 'confirmed' ? '✔' : `· návrh ${Math.round((v.score ?? 0) * 100)} %`} 👁</button
										>
									{:else}<span class="min-w-0 flex-1 truncate text-gray-500">bez popisku</span>{/if}
									{#if v.status === 'suggested'}
										<form method="POST" action="?lang={data.lang}&/confirm" use:enhance>
											<input type="hidden" name="products" value={v.id} />
											<button class="rounded bg-emerald-700 px-1.5 font-black">✓</button>
										</form>
									{/if}
									<button class="rounded bg-gray-700 px-2 py-0.5 font-bold" onclick={() => (picking = { productId: v.id, name: v.name, labelId: v.labelId })}>{v.labelId ? 'Změnit' : 'Vybrat'}</button>
								</div>
							{/each}
						</div>
					{/if}
				</div>
			{:else}
				<div class="rounded-2xl bg-gray-900 p-6 text-center text-gray-500">Nic tu není 👍</div>
			{/each}
		</div>
	{:else}
	<div class="grid gap-3 lg:grid-cols-2">
		{#each data.labels as l (l.id)}
			{@const suggested = l.links.filter((x) => x.status === 'suggested')}
			<div class="flex gap-3 rounded-2xl bg-gray-900 p-3 {l.hidden || l.dup ? 'opacity-60' : ''}">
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
									<form method="POST" action="?lang={data.lang}&/confirm" use:enhance>
										<input type="hidden" name="products" value={x.productId} />
										<button class="rounded bg-emerald-700 px-1.5 font-black" title="Potvrdit">✓</button>
									</form>
								{:else}
									<span class="shrink-0 text-emerald-400">✔</span>
								{/if}
								<form method="POST" action="?lang={data.lang}&/unlink" use:enhance>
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
							<form method="POST" action="?lang={data.lang}&/confirm" use:enhance>
								<input type="hidden" name="products" value={suggested.map((x) => x.productId).join(',')} />
								<button class="rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-black">✓ Potvrdit vše ({suggested.length})</button>
							</form>
						{/if}
						{#if suggested.length}
							<form method="POST" action="?lang={data.lang}&/unlink" use:enhance>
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
						<form method="POST" action="?lang={data.lang}&/hide" use:enhance>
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
								<form method="POST" action="?lang={data.lang}&/link" use:enhance={() => async ({ update }) => {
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
						<form method="POST" action="?lang={data.lang}&/edit" class="flex flex-col gap-1" use:enhance={() => async ({ update }) => {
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
	{/if}

	{#if data.pages > 1}
		<div class="flex items-center justify-center gap-2">
			<button class="rounded-lg bg-gray-800 px-3 py-1.5 text-sm" disabled={data.page === 0} onclick={() => nav({ p: data.page - 1 })}>←</button>
			<span class="text-sm">strana {data.page + 1} / {data.pages}</span>
			<button class="rounded-lg bg-gray-800 px-3 py-1.5 text-sm" disabled={data.page >= data.pages - 1} onclick={() => nav({ p: data.page + 1 })}>→</button>
		</div>
	{/if}
</div>

{#if picking}
	<LabelPicker
		productId={picking.productId}
		productName={picking.name}
		currentId={picking.labelId}
		size={data.size}
		linkUrl="/admin/popisky/link"
		lang={data.lang}
		onpicked={() => ((picking = null), invalidateAll())}
		onclose={() => (picking = null)}
	/>
{/if}

{#if adding2}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
		<form class="flex w-full max-w-xl flex-col gap-2 rounded-2xl border border-gray-700 bg-gray-900 p-4 text-sm" onsubmit={upload}>
			<div class="flex items-center gap-2">
				<div class="flex-1 text-lg font-black">➕ Nový {data.lang === 'sk' ? 'slovenský 🇸🇰' : 'český 🇨🇿'} popisek</div>
				<button type="button" class="rounded bg-gray-800 px-2 py-1 text-xs" onclick={() => (adding2 = null)}>✕</button>
			</div>
			{#if adding2.name}<div class="text-xs text-gray-400">rovnou pro: <b class="text-white">{adding2.name}</b></div>{/if}
			<label class="flex flex-col gap-1 rounded-lg bg-gray-950 p-3">
				<span class="font-bold">Nahrát soubor ze Wordu (.docx) nebo LibreOffice (.odt)</span>
				<input type="file" name="file" accept=".docx,.odt" class="text-xs" />
				<span class="text-[11px] text-gray-500"
					>{data.lang === 'sk' ? 'Slovenský popisek – uloží se do složky popisy/nahrane/SK' : 'Uloží se do složky popisy/nahrane'} a dá se pak upravit tady v adminu.</span
				>
			</label>
			<div class="text-center text-xs text-gray-500">– nebo napiš text –</div>
			<textarea name="text" rows="8" class="rounded-lg bg-gray-950 p-2 font-mono text-xs" placeholder={PLACEHOLDER} bind:value={upText}></textarea>
			<div class="text-[11px] text-gray-500">Jeden odstavec na řádek, první řádek je název. Tučně: **Složení:**</div>
			{#if adding2.productId}
				<label class="flex items-center gap-2 text-xs"><input type="checkbox" bind:checked={upGroup} /> i pro ostatní příchutě tohoto produktu</label>
			{/if}
			{#if upMsg}<div class="rounded p-2 text-xs font-bold {upMsg.startsWith('✔') ? 'bg-emerald-950 text-emerald-300' : 'bg-red-950 text-red-300'}">{upMsg}</div>{/if}
			<button class="rounded-lg bg-teal-700 py-2 font-black" disabled={upBusy}>{upBusy ? 'Ukládám…' : 'Přidat popisek'}</button>
		</form>
	</div>
{/if}

{#if peek}
	{@const pk = peek}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onclick={() => (peek = null)}>
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="flex max-h-full w-full max-w-lg flex-col gap-3 overflow-auto rounded-2xl bg-gray-900 p-4" onclick={(e) => e.stopPropagation()}>
			<div>
				<div class="text-xs text-gray-400">Produkt</div>
				<div class="text-base font-black text-white">{pk.name}</div>
				{#if pk.products.length > 1}<div class="text-xs text-gray-400">platí pro všech {pk.products.length} příchutí</div>{/if}
			</div>
			{#if peekErr}<div class="rounded bg-red-900/60 p-2 text-sm text-red-200">{peekErr}</div>
			{:else if !peekLabel}<div class="py-10 text-center text-gray-400">Načítám…</div>
			{:else}
				<div class="flex justify-center rounded-xl bg-gray-950 p-3">
					<canvas use:preview={peekLabel.paras} class="h-[300px] w-[300px] max-w-full rounded border border-gray-700 bg-white"></canvas>
				</div>
				<div class="text-xs text-gray-400">📄 {peekLabel.source}</div>
			{/if}
			<div class="text-sm {pk.status === 'confirmed' ? 'text-emerald-300' : 'font-bold text-amber-300'}">
				{pk.status === 'confirmed' ? '✔ Potvrzeno' : `Návrh – shoda ${Math.round((pk.score ?? 0) * 100)} %`}
			</div>
			<div class="flex flex-wrap gap-2">
				{#if pk.status === 'suggested'}
					<form
						method="POST"
						action="?lang={data.lang}&/confirm"
						class="flex-1"
						use:enhance={() =>
							async ({ update }) => {
								peek = null;
								await update();
							}}
					>
						<input type="hidden" name="products" value={pk.products.join(',')} />
						<button class="w-full rounded-lg bg-emerald-700 px-4 py-2.5 font-black">✓ Ano, potvrdit</button>
					</form>
				{/if}
				<button
					class="flex-1 rounded-lg bg-gray-700 px-4 py-2.5 font-bold"
					onclick={() => {
						picking = { productId: pk.productId, name: pk.name, labelId: pk.labelId };
						peek = null;
					}}>Změnit popisek</button
				>
				<button class="rounded-lg bg-gray-800 px-4 py-2.5" onclick={() => (peek = null)}>Zavřít</button>
			</div>
		</div>
	</div>
{/if}
