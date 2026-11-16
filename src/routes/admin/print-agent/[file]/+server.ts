import { error } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { agentScript, installScript } from '$lib/server/printAgentFiles';

/** Downloads for the warehouse PC (admin only – the script carries the agent's secret key) */
export const GET = async ({ params, url }) => {
	if (!env.PRINT_AGENT_TOKEN) error(500, 'PRINT_AGENT_TOKEN není v .env');
	const port = url.port || '3000';
	// address the PC used to open this page, plus the Mac's network name (keeps working if the IP changes)
	const servers = [...new Set([url.origin, `http://Vojtechs-Mac-mini.local:${port}`])];
	if (params.file === 'wms-objednavky.ps1') {
		return new Response(agentScript(servers, env.PRINT_AGENT_TOKEN, 'orders'), {
			headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="wms-objednavky.ps1"' }
		});
	}
	if (params.file === 'install-wms-objednavky.cmd') {
		return new Response(installScript('orders'), {
			headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="install-wms-objednavky.cmd"' }
		});
	}
	if (params.file === 'wms-tisk.ps1') {
		return new Response(agentScript(servers, env.PRINT_AGENT_TOKEN), {
			headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="wms-tisk.ps1"' }
		});
	}
	if (params.file === 'install-wms-tisk.cmd') {
		return new Response(installScript(), {
			headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="install-wms-tisk.cmd"' }
		});
	}
	error(404, 'Neznámý soubor');
};
