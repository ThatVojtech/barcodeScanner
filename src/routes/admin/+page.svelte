<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();



	let editId = $state<number | null>(null);
	const label = (a: string) => data.actionLabels[a] ?? a;

	// Per-operator summary: code -> { action -> count }
	const summaryByOp = $derived.by(() => {
		const m = new Map<string, Record<string, number>>();
		for (const s of data.summary) {
			const k = s.code ?? '—';
			m.set(k, { ...(m.get(k) ?? {}), [s.action]: s.n });
		}
		return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
	});
	const csvHref = $derived(
		`/admin/log.csv?${new URLSearchParams({ op: data.filter.op, action: data.filter.action, from: data.filter.from, to: data.filter.to })}`
	);
	const fmtDetails = (d: string | null) => {
		if (!d) return '';
		try {
			const o = JSON.parse(d);
			return typeof o === 'object' ? Object.entries(o).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ') : String(o);
		} catch {
			return d;
		}
	};
</script>

<svelte:head><title>WMS Admin</title></svelte:head>

<div class="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 text-sm">
	<div class="flex items-center gap-3">
		<h1 class="flex-1 text-2xl font-black">WMS Admin</h1>
		<form method="POST" action="?/logout"><button class="btn bg-gray-800 px-3 py-1.5 text-xs">Odhlásit</button></form>
	</div>

	{#if form?.error}<div class="rounded-lg bg-red-900/60 px-3 py-2 font-bold text-red-200">{form.error}</div>{/if}
	{#if form?.success}<div class="rounded-lg bg-emerald-900/60 px-3 py-2 font-bold text-emerald-200">{form.success}</div>{/if}

	<!-- Operators -->
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Skladníci</h2>
		<p class="text-xs text-gray-400">
			PIN (3–8 číslic) je zároveň přihlášení – čtečka pustí skladníka hned, jak PIN rozpozná. Proto nesmí jeden PIN začínat jiným
			(např. 123 a 1234). Zkratka se zapisuje do Pohody.
		</p>
		<div class="overflow-x-auto">
			<table class="w-full text-left">
				<thead class="text-xs text-gray-400">
					<tr><th class="py-1">Jméno</th><th>Zkratka</th><th>PIN</th><th>Stav</th><th class="text-right">Akce</th></tr>
				</thead>
				<tbody>
					{#each data.operators as op (op.id)}
						<tr class="border-t border-gray-800 {op.active ? '' : 'opacity-50'}">
							<td class="py-1.5 font-bold">{op.name}</td>
							<td class="font-mono">{op.code}</td>
							<td class="font-mono">{op.pin ?? '(nastav znovu)'}</td>
							<td>{op.active ? 'aktivní' : 'deaktivován'}{op.canBank ? ' · 🏦 účet' : ''}</td>
							<td class="text-right">
								<button class="rounded bg-gray-800 px-2 py-1 text-xs" onclick={() => (editId = editId === op.id ? null : op.id)}>Upravit / PIN</button>
								<form method="POST" action="?/toggle" use:enhance class="inline">
									<input type="hidden" name="id" value={op.id} />
									<button class="rounded px-2 py-1 text-xs {op.active ? 'bg-rose-800' : 'bg-emerald-800'}">{op.active ? 'Deaktivovat' : 'Aktivovat'}</button>
								</form>
								<form method="POST" action="?/remove" use:enhance class="inline" title="Jen pro skladníky bez záznamů v logu">
									<input type="hidden" name="id" value={op.id} />
									<button class="rounded bg-gray-800 px-2 py-1 text-xs text-gray-400">Smazat</button>
								</form>
							</td>
						</tr>
						{#if editId === op.id}
							<tr>
								<td colspan="5" class="pb-2">
									<form method="POST" action="?/update" use:enhance={() => async ({ update, result }) => { await update(); if (result.type === 'success') editId = null; }} class="flex flex-wrap gap-2 rounded-lg bg-gray-950 p-2">
										<input type="hidden" name="id" value={op.id} />
										<input class="inp w-48 py-1 text-sm" name="name" placeholder="Jméno" value={op.name} />
										<input class="inp w-24 py-1 text-sm uppercase" name="code" placeholder="Zkratka" value={op.code} />
										<input class="inp w-36 py-1 text-sm" name="pin" placeholder="Nový PIN (nepovinné)" inputmode="numeric" autocomplete="off" />
										<label class="flex items-center gap-1 text-xs"><input type="checkbox" name="canBank" checked={op.canBank} /> Vidí pohyby na účtu</label>
										<button class="btn bg-emerald-600 px-3 py-1 text-xs">Uložit</button>
									</form>
								</td>
							</tr>
						{/if}
					{:else}
						<tr><td colspan="5" class="py-2 text-gray-500">Zatím žádní skladníci. Přidej prvního níže.</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
		<form method="POST" action="?/create" use:enhance class="mt-1 flex flex-wrap gap-2">
			<input class="inp w-48 py-1 text-sm" name="name" placeholder="Jméno (Jan Novák)" required />
			<input class="inp w-24 py-1 text-sm uppercase" name="code" placeholder="JN" required />
			<input class="inp w-28 py-1 text-sm" name="pin" placeholder="PIN" inputmode="numeric" autocomplete="off" required />
			<label class="flex items-center gap-1 text-xs"><input type="checkbox" name="canBank" /> Vidí pohyby na účtu</label>
			<button class="btn bg-blue-700 px-3 py-1 text-xs">+ Přidat skladníka</button>
		</form>
	</section>

	<!-- Devices -->
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Zařízení</h2>
		<p class="text-xs text-gray-400">
			Aplikace běží jen na povolených zařízeních. Přidej zařízení, na PDA otevři aplikaci a zadej zobrazený kód (jednou, platí 30 min).
		</p>
		{#each data.devices as d (d.id)}
			<div class="flex flex-wrap items-center gap-2 border-t border-gray-800 py-1.5 text-xs {d.blocked ? 'opacity-50' : ''}">
				<span class="min-w-32 flex-1 font-bold">{d.name}</span>
				{#if d.blocked}
					<span class="text-rose-400">zablokováno</span>
				{:else if d.code}
					<span class="rounded bg-amber-500/20 px-2 py-0.5 font-mono text-base font-black text-amber-300">{d.code}</span>
					<span class="text-gray-400">platí do {d.codeUntil}</span>
				{:else if d.enrolled}
					<span class="text-emerald-400">povoleno</span>
				{:else}
					<span class="text-gray-400">kód vypršel</span>
				{/if}
				<span class="text-gray-500">{d.lastSeen ? `naposledy ${d.lastSeen}` : ''}</span>
				<form method="POST" action="?/deviceCallMode" use:enhance class="inline">
					<input type="hidden" name="id" value={d.id} />
					<button class="rounded px-2 py-1 {d.callMode === 'call' ? 'bg-sky-800' : 'bg-gray-800'}" title="Co udělá 📞 u objednávky">
						📞 {d.callMode === 'call' ? 'volá přímo' : 'QR kód'}
					</button>
				</form>
				<form method="POST" action="?/deviceRenew" use:enhance class="inline">
					<input type="hidden" name="id" value={d.id} /><button class="rounded bg-gray-800 px-2 py-1">Nový kód</button>
				</form>
				<form method="POST" action="?/deviceBlock" use:enhance class="inline">
					<input type="hidden" name="id" value={d.id} />
					<button class="rounded px-2 py-1 {d.blocked ? 'bg-emerald-800' : 'bg-rose-800'}">{d.blocked ? 'Odblokovat' : 'Zablokovat'}</button>
				</form>
				<form method="POST" action="?/deviceRemove" use:enhance class="inline">
					<input type="hidden" name="id" value={d.id} /><button class="rounded bg-gray-800 px-2 py-1 text-gray-400">Odebrat</button>
				</form>
			</div>
		{:else}
			<div class="text-xs text-amber-400">Zatím žádné zařízení – dokud nějaké nepřidáš, čtečky aplikaci neotevřou.</div>
		{/each}
		<form method="POST" action="?/deviceAdd" use:enhance class="mt-1 flex flex-wrap gap-2">
			<input class="inp w-48 py-1 text-sm" name="name" placeholder="Název (PDA 1, Pokladna…)" required />
			<button class="btn bg-blue-700 px-3 py-1 text-xs">+ Přidat zařízení</button>
		</form>
	</section>

	<!-- Customer address book for phones (CardDAV) -->
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<div class="flex items-center gap-3">
			<h2 class="flex-1 text-lg font-black">Kontakty zákazníků do telefonu</h2>
			<form method="POST" action="?/contactsSync" use:enhance>
				<button class="btn bg-gray-700 px-3 py-1.5 text-xs">Načíst z objednávek teď</button>
			</form>
		</div>
		<p class="text-xs text-gray-400">
			{data.contacts.count} kontaktů z objednávek (doplňují se při každém „⟳ Pohoda“ ve vychystávání). Firma se v telefonu ukáže jako „Firma Jméno Příjmení“.
		</p>
		<div class="flex flex-wrap items-center gap-2">
			<a href="/admin/kontakty.vcf" download class="rounded-lg bg-sky-600 px-3 py-2 text-sm font-black text-white">⬇ Stáhnout všechny kontakty (.vcf)</a>
			<span class="text-xs text-gray-400">jeden soubor – v telefonu ho otevři a dej Importovat (nebo do Outlooku / Google kontaktů). Bez dalšího přihlašování.</span>
		</div>
		<p class="text-xs text-gray-400">
			Průběžná synchronizace do telefonu přes aplikaci DAVx⁵ (adresa níže <b>není pro prohlížeč</b> – chce uživatele <b>i heslo</b>):
		</p>
		<div class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-gray-950 p-2.5 text-sm">
			<span class="text-gray-400">Adresa</span><span class="font-mono font-bold break-all select-all">{data.contacts.url}</span>
			<span class="text-gray-400">Uživatel</span><span class="font-mono font-bold select-all">{data.contacts.user}</span>
			<span class="text-gray-400">Heslo</span><span class="font-mono font-bold select-all">{data.contacts.password}</span>
		</div>
		<ol class="list-decimal pl-5 text-xs text-gray-300">
			<li>Na čtečce/telefonu nainstaluj <b>DAVx⁵</b> (Google Play nebo F-Droid).</li>
			<li>DAVx⁵ → <b>+</b> → „Přihlásit pomocí URL a uživatelského jména“ → zadej adresu, uživatele a heslo výše.</li>
			<li>Varování o nezabezpečeném spojení (http) potvrď – adresa funguje jen ve firemní Wi-Fi.</li>
			<li>Zaškrtni adresář <b>„Zákazníci WMS“</b>, povol přístup ke kontaktům a v nastavení účtu dej synchronizaci třeba každou hodinu.</li>
		</ol>
	</section>

	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Docházka</h2>
		<p class="text-sm text-gray-400">Pracovní doba skladníků: příchod = první přihlášení PINem, odchod = „Končím – jdu domů“ na čtečce.</p>
		<a href="/admin/dochazka" class="self-start rounded-lg bg-emerald-700 px-3 py-2 text-sm font-black text-white">🕘 Docházka skladníků</a>
	</section>

	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Pozice ve skladu</h2>
		<p class="text-sm text-gray-400">QR štítky na regály (jeden na regál a patro / polici). Po naskenování čtečka ukáže místo na mapě.</p>
		<div class="flex flex-wrap gap-2">
			<a href="/admin/pozice-qr" class="rounded-lg bg-teal-700 px-3 py-2 text-sm font-black text-white">🖨 Vytisknout QR štítky pozic</a>
			<a href="/pozice" class="rounded-lg bg-gray-800 px-3 py-2 text-sm font-black">📍 Mapa skladu</a>
		</div>
		<form method="POST" action="?/askLocation" use:enhance class="flex items-center gap-2 rounded-lg bg-gray-800 px-3 py-2">
			<span class="flex-1">
				<span class="font-black">Vyžadovat pozici po naskenování: {data.askLocation ? 'ZAPNUTO' : 'vypnuto'}</span>
				<span class="block text-xs text-gray-400">
					Když se ve vychystávání, v Info nebo v příjemce pípne produkt bez pozice, vyskočí „Kde je zboží?“. Jde přeskočit
					(stejný produkt se pak 20 s neptá). Pokladna se neptá.
				</span>
			</span>
			<button class="rounded-lg px-3 py-1.5 text-sm font-black {data.askLocation ? 'bg-gray-700' : 'bg-teal-700 text-white'}"
				>{data.askLocation ? 'Vypnout' : 'Zapnout'}</button
			>
		</form>
	</section>

	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Faktury a ceny</h2>
		<div class="flex flex-wrap gap-2">
			<a href="/faktury" class="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-black text-white">🧾 Faktury z výdejek</a>
		</div>
		<form method="POST" action="?/costMarkup" use:enhance class="flex flex-wrap items-center gap-2 rounded-lg bg-gray-800 px-3 py-2">
			<span class="flex-1">
				<span class="font-black">Ceník „Nákupka“ = nákupní cena + DPH + přirážka</span>
				<span class="block text-xs text-gray-400">
					Pokladna klávesa 9 a tlačítko „Nákupka +“ při úpravě cen objednávky. Nákupní cena je ze skladové karty v Pohodě (poslední naskladnění).
				</span>
			</span>
			<input name="pct" class="w-20 rounded-lg bg-gray-950 px-2 py-1.5 text-right font-black" inputmode="decimal" value={data.costMarkup} />
			<span class="font-bold">%</span>
			<button class="rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-black text-white">Uložit</button>
		</form>
	</section>

	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Tiskárny štítků (Zebra + TJ45)</h2>
		<a href="/admin/popisky" class="self-start rounded-lg bg-amber-600 px-3 py-2 text-sm font-black text-black">🏷 České popisky produktů</a>
		{#if data.printing.agent && data.printing.agent.ago < 30}
			<p class="text-xs font-bold text-emerald-300">
				✔ Tiskový pomocník běží na PC {data.printing.agent.host ?? ''} · Zebra: {data.printing.agent.printer || '⚠ nenalezena'}
				· popisky (TJ45): {data.printing.agent.png
					? data.printing.agent.labelPrinter
						? `${data.printing.agent.labelPrinter} (${data.printing.agent.labelDpi ?? '?'} dpi)`
						: '⚠ tiskárna nenalezena'
					: '⚠ starý pomocník – stáhni a nainstaluj znovu (1. a 2. níže)'}
			</p>
		{:else}
			<p class="text-xs font-bold text-amber-300">
				⚠ Tiskový pomocník se {data.printing.agent ? `neozval ${Math.round(data.printing.agent.ago / 60)} min` : 'zatím neozval'} – je zapnuté skladové PC?
			</p>
		{/if}
		<p class="text-xs text-gray-400">
			Instalace na skladovém PC (se Zebrou): na tom PC otevři tuhle stránku, stáhni oba soubory do stejné složky a spusť
			<span class="font-mono">install-wms-tisk.cmd</span>. Pomocník pak běží sám i po restartu.
		</p>
		<div class="flex flex-wrap items-center gap-2">
			<a class="btn bg-gray-700 px-3 py-1.5 text-xs" href="/admin/print-agent/wms-tisk.ps1" download>1. Stáhnout wms-tisk.ps1</a>
			<a class="btn bg-gray-700 px-3 py-1.5 text-xs" href="/admin/print-agent/install-wms-tisk.cmd" download>2. Stáhnout install-wms-tisk.cmd</a>
			<form method="POST" action="?/printTest" use:enhance>
				<button class="btn bg-indigo-600 px-3 py-1.5 text-xs">Testovací štítek</button>
			</form>
		</div>
		{#if data.printing.jobs.length}
			<div class="overflow-x-auto">
				<table class="w-full text-left text-xs">
					<tbody>
						{#each data.printing.jobs as j (j.id)}
							<tr class="border-t border-gray-800">
								<td class="py-1 pr-2 whitespace-nowrap">{j.time}</td>
								<td class="pr-2">{j.title}</td>
								<td class="pr-2 font-bold {j.status === 'done' ? 'text-emerald-300' : j.status === 'failed' ? 'text-red-300' : 'text-amber-300'}">
									{({ queued: 'čeká', taken: 'tiskne se', done: 'vytištěno', failed: 'chyba' } as Record<string, string>)[j.status] ?? j.status}
									{#if j.error}<div class="text-[10px] font-normal">{j.error}</div>{/if}
								</td>
								<td class="py-1">
									<form method="POST" action="?/reprint" use:enhance>
										<input type="hidden" name="id" value={j.id} />
										<button class="btn bg-gray-700 px-2 py-1 text-[11px]">Tisknout znovu</button>
									</form>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<!-- Comgate card terminal: test without any order -->
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Platební terminál Comgate</h2>
		{#if !data.comgate.enabled}
			<p class="text-xs text-gray-400">
				Není nastavený. Do <span class="font-mono">.env</span> na Macu doplň
				<span class="font-mono">COMGATE_TERMINAL_LOGIN</span> a <span class="font-mono">COMGATE_TERMINAL_SECRET</span> (z portálu Comgate → Platební
				terminály) a restartuj server.
			</p>
		{:else}
			<p class="text-xs text-gray-400">
				Test bez objednávky – do Pohody se nic nezapisuje. Testovací platbu zaplať na terminálu kartou, pak ji můžeš stornovat (jen do uzávěrky).
			</p>
			<div class="flex flex-wrap items-center gap-2">
				<form method="POST" action="?/cgState" use:enhance>
					<button class="btn bg-gray-700 px-3 py-1.5 text-xs">Stav terminálu</button>
				</form>
				<form method="POST" action="?/cgPay" use:enhance class="flex items-center gap-1">
					<input name="amount" value="1" inputmode="decimal" class="inp w-20 py-1 text-xs" />
					<span class="text-xs text-gray-400">Kč</span>
					<button class="btn bg-indigo-600 px-3 py-1.5 text-xs">Poslat testovací platbu</button>
				</form>
				<form method="POST" action="?/cgClosing" use:enhance onsubmit={(e) => { if (!confirm('Udělat uzávěrku terminálu? Po ní už nejde platby stornovat, jen vracet.')) e.preventDefault(); }}>
					<button class="btn bg-gray-700 px-3 py-1.5 text-xs">Uzávěrka</button>
				</form>
			</div>
			{#if data.comgate.payments.length}
				<div class="overflow-x-auto">
					<table class="w-full text-left text-xs">
						<thead class="text-gray-400">
							<tr><th class="py-1">Čas</th><th>Číslo</th><th>Částka</th><th>Stav</th><th>Karta</th><th></th></tr>
						</thead>
						<tbody>
							{#each data.comgate.payments as p (p.id)}
								<tr class="border-t border-gray-800">
									<td class="py-1 pr-2 whitespace-nowrap">{p.time}</td>
									<td class="pr-2 font-mono">{p.refId}<div class="text-[10px] text-gray-500">{p.transId ?? '—'}</div></td>
									<td class="pr-2 whitespace-nowrap">{p.amount} Kč</td>
									<td class="pr-2 font-bold {p.status === 'PAID' && !p.reversed ? 'text-emerald-300' : p.status === 'PENDING' || p.status === 'STARTING' ? 'text-amber-300' : 'text-gray-400'}">
										{p.status}{p.reversed ? ' · storno' : ''}
										{#if p.error}<div class="text-[10px] font-normal text-red-300">{p.error}</div>{/if}
									</td>
									<td class="pr-2 font-mono">{p.cardNumber ?? ''}</td>
									<td class="flex gap-1 py-1">
										{#if p.transId}
											<form method="POST" action="?/cgRefresh" use:enhance>
												<input type="hidden" name="id" value={p.id} />
												<button class="btn bg-gray-700 px-2 py-1 text-[11px]">Zjistit stav</button>
											</form>
										{/if}
										{#if p.status === 'PAID' && !p.reversed}
											<form method="POST" action="?/cgReverse" use:enhance onsubmit={(e) => { if (!confirm(`Stornovat platbu ${p.amount} Kč?`)) e.preventDefault(); }}>
												<input type="hidden" name="id" value={p.id} />
												<button class="btn bg-red-800 px-2 py-1 text-[11px]">Storno</button>
											</form>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		{/if}
	</section>

	<!-- Backups -->
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<div class="flex items-center gap-3">
			<h2 class="flex-1 text-lg font-black">Zálohy databáze</h2>
			<form method="POST" action="?/backup" use:enhance>
				<button class="btn bg-blue-700 px-3 py-1.5 text-xs">Zálohovat teď</button>
			</form>
			<form method="POST" action="?/catalog" use:enhance>
				<button class="btn bg-emerald-700 px-3 py-1.5 text-xs">Stáhnout ceník e-shopu</button>
			</form>
		</div>
		<p class="text-xs text-gray-400">
			Automaticky jednou denně (při běžícím serveru), drží se posledních 30. Složka: <span class="font-mono">{data.backupDir}</span>
		</p>
		{#each data.backups as b}
			<div class="flex items-center gap-3 border-t border-gray-800 py-1 text-xs">
				<span class="flex-1 font-mono">{b.name}</span>
				<span class="text-gray-400">{b.time}</span>
				<span class="w-16 text-right text-gray-400">{b.sizeMb} MB</span>
				<a class="rounded bg-gray-800 px-2 py-0.5" href="/admin/backups/{b.name}">Stáhnout</a>
			</div>
		{:else}
			<div class="text-xs text-amber-400">Zatím žádná záloha.</div>
		{/each}
	</section>

	<!-- Filters -->
	<section class="flex flex-col gap-3 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Aktivita</h2>
		<form method="GET" class="flex flex-wrap items-end gap-2 text-xs">
			<label class="flex flex-col gap-0.5">Od<input class="inp py-1 text-sm" type="date" name="from" value={data.filter.from} /></label>
			<label class="flex flex-col gap-0.5">Do<input class="inp py-1 text-sm" type="date" name="to" value={data.filter.to} /></label>
			<label class="flex flex-col gap-0.5">Skladník
				<select class="inp py-1 text-sm" name="op">
					<option value="">Všichni</option>
					{#each data.operators as op}<option value={op.code} selected={data.filter.op === op.code}>{op.code} – {op.name}</option>{/each}
				</select>
			</label>
			<label class="flex flex-col gap-0.5">Akce
				<select class="inp py-1 text-sm" name="action">
					<option value="">Vše</option>
					{#each Object.entries(data.actionLabels) as [k, v]}<option value={k} selected={data.filter.action === k}>{v}</option>{/each}
				</select>
			</label>
			<button class="btn bg-gray-700 px-3 py-1.5 text-xs">Filtrovat</button>
			<a class="btn bg-gray-800 px-3 py-1.5 text-xs" href={csvHref}>Export CSV</a>
		</form>

		<!-- Summary -->
		{#if summaryByOp.length}
			<div class="overflow-x-auto">
				<table class="w-full text-left text-xs">
					<thead class="text-gray-400">
						<tr>
							<th class="py-1">Skladník</th><th>Pípnutí</th><th>Dokončené obj.</th><th>Záměny</th><th>Vyřazení</th><th>Příjemky</th><th>Prodeje</th><th>EAN změny</th>
						</tr>
					</thead>
					<tbody>
						{#each summaryByOp as [code, s]}
							<tr class="border-t border-gray-800">
								<td class="py-1 font-mono font-bold">{code}</td>
								<td>{s.pick_scan ?? 0}</td>
								<td>{s.order_complete ?? 0}</td>
								<td>{s.pick_swap ?? 0}</td>
								<td>{s.pick_remove ?? 0}</td>
								<td>{s.receiving ?? 0}</td>
								<td>{s.pos_sale ?? 0}</td>
								<td>{(s.ean_add ?? 0) + (s.ean_edit ?? 0) + (s.ean_delete ?? 0)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}

		<!-- Log -->
		<div class="overflow-x-auto">
			<table class="w-full text-left text-xs">
				<thead class="text-gray-400">
					<tr><th class="py-1">Čas</th><th>Kdo</th><th>Akce</th><th>Objednávka / doklad</th><th>Detail</th></tr>
				</thead>
				<tbody>
					{#each data.logs as l (l.id)}
						<tr class="border-t border-gray-800 align-top">
							<td class="py-1 whitespace-nowrap text-gray-400">{l.time}</td>
							<td class="font-mono font-bold">{l.operatorCode ?? '—'}</td>
							<td class="whitespace-nowrap">{label(l.action)}</td>
							<td class="font-mono">{l.ref ?? ''}</td>
							<td class="text-gray-300">{fmtDetails(l.details)}</td>
						</tr>
					{:else}
						<tr><td colspan="5" class="py-2 text-gray-500">Žádné záznamy pro tento filtr.</td></tr>
					{/each}
				</tbody>
			</table>
			{#if data.logs.length === 500}<div class="mt-1 text-[11px] text-gray-500">Zobrazeno posledních 500 záznamů – zúži filtr nebo použij export CSV.</div>{/if}
		</div>
	</section>
</div>
