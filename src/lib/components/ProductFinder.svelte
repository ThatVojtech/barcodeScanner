<script lang="ts" module>
	export type PickedProduct = { id: number; code: string; name: string; stockQuantity: number };
</script>

<script lang="ts">
	/**
	 * Product list for a search box:
	 * - empty query: products recently used on this scanner ("Naposledy")
	 * - typed words: results with flavours folded into one row per product/size
	 * - tapping a product with flavours opens its flavours
	 */
	import { recentCodes, rememberRecent } from '$lib/recent';

	type Entry =
		| { kind: 'group'; groupId: string; name: string; count: number; stock: number; thumbCode: string | null }
		| { kind: 'product'; id: number; code: string; name: string; stockQuantity: number; thumbCode: string | null; exact?: boolean };
	type Variant = PickedProduct & { label: string; thumbCode: string | null };

	let {
		query,
		onpick,
		showRecent = true,
		barcodes = false
	}: {
		query: string;
		onpick: (p: PickedProduct) => void;
		showRecent?: boolean;
		/** also search scanned EANs; a product with exactly this EAN is picked right away */
		barcodes?: boolean;
	} = $props();

	let results = $state<Entry[]>([]);
	let recent = $state<Entry[]>([]);
	let loading = $state(false);
	let group = $state<{ id: string; name: string; variants: Variant[] | null } | null>(null);
	let timer: ReturnType<typeof setTimeout>;
	let seq = 0;

	const q = $derived(query.trim());
	// a scanned EAN typed into the box is handled by the screen itself (unless `barcodes`)
	const isEan = $derived(/^\d{8,}$/.test(q));
	const searchable = $derived(q.length >= 2 && (barcodes || !isEan));

	$effect(() => {
		const s = q;
		clearTimeout(timer);
		group = null;
		if (!searchable) {
			results = [];
			return;
		}
		const my = ++seq;
		loading = true;
		timer = setTimeout(async () => {
			try {
				const r = await (await fetch(`/api/products/grouped?q=${encodeURIComponent(s)}`)).json();
				if (my !== seq) return;
				results = Array.isArray(r) ? r : [];
				const exact = results.filter((e) => e.kind === 'product' && e.exact);
				if (barcodes && isEan && exact.length === 1 && exact[0].kind === 'product') pick(exact[0]);
			} catch {
				if (my === seq) results = [];
			} finally {
				if (my === seq) loading = false;
			}
		}, 200);
	});

	async function loadRecent() {
		const codes = recentCodes();
		if (!codes.length) return;
		try {
			const r = await (await fetch(`/api/products/grouped?codes=${encodeURIComponent(codes.join(','))}`)).json();
			recent = Array.isArray(r) ? r.slice(0, 8) : [];
		} catch {}
	}
	$effect(() => {
		if (showRecent && !q) loadRecent();
	});

	async function openGroup(e: Extract<Entry, { kind: 'group' }>) {
		group = { id: e.groupId, name: e.name, variants: null };
		try {
			const r = await (await fetch(`/api/products/group/${encodeURIComponent(e.groupId)}`)).json();
			if (group?.id === e.groupId) group.variants = r.variants ?? [];
		} catch {
			if (group?.id === e.groupId) group.variants = [];
		}
	}

	function pick(p: PickedProduct) {
		rememberRecent(p.code);
		group = null;
		onpick({ id: p.id, code: p.code, name: p.name, stockQuantity: p.stockQuantity });
	}

	function choose(e: Entry) {
		if (e.kind === 'group') openGroup(e);
		else pick(e);
	}

	const list = $derived(searchable ? results : showRecent && !q ? recent : []);
</script>

{#snippet thumb(code: string | null)}
	{#if code}
		<img src="/api/thumb/{encodeURIComponent(code)}" alt="" loading="lazy" class="h-9 w-9 shrink-0 rounded bg-white object-contain" />
	{:else}
		<div class="h-9 w-9 shrink-0 rounded bg-gray-800"></div>
	{/if}
{/snippet}

{#if group}
	<div class="flex flex-col">
		<div class="sticky top-0 z-10 flex items-center gap-2 border-b border-gray-700 bg-gray-900 px-2 py-1.5">
			<button type="button" class="rounded-lg bg-gray-800 px-2.5 py-1 text-sm font-black" onclick={() => (group = null)}>←</button>
			<div class="min-w-0 flex-1 text-xs leading-tight font-black text-amber-300">{group.name}</div>
		</div>
		{#if group.variants === null}
			<div class="p-3 text-center text-xs text-gray-400">Načítám varianty…</div>
		{:else if group.variants.length === 0}
			<div class="p-3 text-center text-xs text-gray-400">Žádné varianty</div>
		{:else}
			<div class="grid grid-cols-2 gap-1 p-1">
				{#each group.variants as v (v.id)}
					<button
						type="button"
						class="flex min-h-12 flex-col justify-center rounded-lg bg-gray-800 px-2 py-1.5 text-left active:bg-amber-600"
						onclick={() => pick(v)}
					>
						<span class="text-xs leading-tight font-black text-white">{v.label}</span>
						<span class="text-[10px] text-gray-400">{v.code} · {v.stockQuantity} ks</span>
					</button>
				{/each}
			</div>
		{/if}
	</div>
{:else if list.length > 0}
	{#if !searchable}
		<div class="sticky top-0 bg-gray-900 px-2.5 pt-1.5 pb-1 text-[10px] font-bold tracking-wide text-gray-400 uppercase">Naposledy</div>
	{/if}
	{#each list as e (e.kind === 'group' ? 'g' + e.groupId : 'p' + e.id)}
		<button
			type="button"
			class="flex w-full items-center gap-2 border-b border-gray-800 px-2 py-1.5 text-left hover:bg-gray-800"
			onclick={() => choose(e)}
		>
			{@render thumb(e.thumbCode)}
			<div class="min-w-0 flex-1">
				<div class="text-xs leading-tight font-bold text-white">{e.name}</div>
				<div class="text-[10px] text-gray-400">
					{#if e.kind === 'group'}
						<span class="text-amber-300">{e.count} variant ›</span>
					{:else}
						{e.code}
					{/if}
				</div>
			</div>
			<span class="shrink-0 rounded bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-300">
				{e.kind === 'group' ? e.stock : e.stockQuantity} ks
			</span>
		</button>
	{/each}
{:else if searchable && !loading}
	<div class="p-3 text-center text-xs text-gray-400">
		{isEan ? 'Produkt s tímhle EAN nemáme – najdi ho podle názvu' : 'Nic nenalezeno'}
	</div>
{/if}
