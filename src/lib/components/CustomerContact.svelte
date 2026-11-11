<script lang="ts">
	/** Customer's contact (from Pohoda); a phone number shows a QR code – scan it with a phone to call */
	let { orderId, onclose }: { orderId: number; onclose: () => void } = $props();

	type Addr = { company: string; name: string; street: string; city: string; zip: string; country: string };
	let c = $state<{
		billing: Addr;
		delivery: Addr | null;
		phones: { display: string; tel: string; qr: string }[];
		email: string;
		callMode: 'qr' | 'call';
	} | null>(null);
	let err = $state('');
	let qrIndex = $state(0);

	(async () => {
		try {
			const r = await (await fetch(`/api/picking/${orderId}/contact`)).json();
			if (r.ok) {
				c = r;
				// device with a SIM: dial right away when there is just one number
				if (r.callMode === 'call' && r.phones.length === 1) location.href = `tel:${r.phones[0].tel}`;
			} else err = r.error;
		} catch (e) {
			err = 'Chyba spojení: ' + (e as Error).message;
		}
	})();

	const same = (a: Addr, b: Addr | null) => !b || [a.name, a.street, a.city, a.zip].join('|') === [b.name, b.street, b.city, b.zip].join('|');
</script>

<svelte:window onkeydown={(e) => (e.key === 'Escape' || e.key === 'Enter') && onclose()} />

{#snippet address(title: string, a: Addr)}
	<div class="rounded-lg bg-gray-900 px-3 py-2 text-sm">
		<div class="text-[10px] font-bold tracking-wide text-gray-400 uppercase">{title}</div>
		{#if a.company}<div class="font-bold text-white">{a.company}</div>{/if}
		{#if a.name && a.name.replace(/\W/g, '').toLowerCase() !== a.company.replace(/\W/g, '').toLowerCase()}<div class="font-bold text-white">{a.name}</div>{/if}
		<div class="text-gray-300">{a.street}</div>
		<div class="text-gray-300">{a.zip} {a.city}{a.country && a.country !== 'CZ' ? ` · ${a.country}` : ''}</div>
	</div>
{/snippet}

<div class="fixed inset-0 z-40 flex flex-col gap-2 overflow-auto bg-gray-950 p-2.5">
	<div class="flex items-center justify-between">
		<h2 class="text-base font-black">👤 Kontakt na zákazníka</h2>
		<button class="rounded-lg bg-gray-800 px-2.5 py-1 text-xs font-bold" onclick={onclose}>✕ Zavřít</button>
	</div>

	{#if err}
		<div class="rounded-lg bg-red-900/60 p-2 text-sm font-bold text-red-200">{err}</div>
	{:else if !c}
		<div class="p-4 text-center text-sm text-gray-400">Načítám z Pohody…</div>
	{:else}
		{#if c.phones.length}
			{@const p = c.phones[Math.min(qrIndex, c.phones.length - 1)]}
			{#if c.callMode === 'call'}
				{#each c.phones as ph (ph.tel)}
					<a href="tel:{ph.tel}" class="btn bg-emerald-600 py-4 text-center text-xl font-black text-white">📞 Volat {ph.display}</a>
				{/each}
			{:else}
			<div class="flex flex-col items-center gap-1 rounded-xl bg-white p-3">
				<img src={p.qr} alt="QR pro zavolání" class="w-56 max-w-full" />
				<div class="font-mono text-xl font-black text-black">{p.display}</div>
				<div class="text-center text-xs text-gray-600">Naskenuj fotoaparátem telefonu → vytočí se číslo</div>
			</div>
			<a href="tel:{p.tel}" class="btn bg-emerald-700 py-2.5 text-center text-sm font-black text-white">📞 Volat z této čtečky</a>
			{#if c.phones.length > 1}
				<div class="flex gap-1">
					{#each c.phones as ph, i (ph.tel)}
						<button
							class="flex-1 rounded-lg px-2 py-1.5 text-xs font-bold {i === qrIndex ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-300'}"
							onclick={() => (qrIndex = i)}>{ph.display}</button
						>
					{/each}
				</div>
			{/if}
			{/if}
		{:else}
			<div class="rounded-lg bg-gray-900 p-2 text-center text-sm text-gray-400">V objednávce není telefon</div>
		{/if}
		{#if c.email}
			<div class="rounded-lg bg-gray-900 px-3 py-2 text-sm"><span class="text-gray-400">E-mail:</span> <span class="font-bold break-all text-white">{c.email}</span></div>
		{/if}
		{@render address('Fakturační adresa', c.billing)}
		{#if c.delivery && !same(c.billing, c.delivery)}
			{@render address('Doručovací adresa', c.delivery)}
		{/if}
	{/if}
</div>
