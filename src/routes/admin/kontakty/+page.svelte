<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
</script>

<svelte:head><title>Kontakty zákazníků – WMS Admin</title></svelte:head>

<div class="flex flex-col gap-4 text-sm">
	<div>
		<h1 class="text-2xl font-black">Kontakty zákazníků</h1>
		<p class="text-xs text-gray-400">Adresář zákazníků z objednávek – do telefonu přes DAVx⁵ nebo jako soubor .vcf.</p>
	</div>
	{#if form?.error}<div class="rounded-lg bg-red-900/60 px-3 py-2 font-bold text-red-200">{form.error}</div>{/if}
	{#if form?.success}<div class="rounded-lg bg-emerald-900/60 px-3 py-2 font-bold text-emerald-200">{form.success}</div>{/if}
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
</div>
