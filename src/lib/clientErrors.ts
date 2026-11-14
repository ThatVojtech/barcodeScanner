/** Sends a browser error to /api/client-error (errors.log on the server); at most 20 per page load */
let sent = 0;
export function reportError(kind: string, error: unknown, url = location.pathname + location.search) {
	if (sent++ >= 20) return;
	const e = error as { message?: string; stack?: string } | undefined;
	const body = JSON.stringify({ kind, url, message: String(e?.message ?? error).slice(0, 1000), stack: String(e?.stack ?? '').slice(0, 3000) });
	try {
		if (!navigator.sendBeacon?.('/api/client-error', new Blob([body], { type: 'application/json' })))
			fetch('/api/client-error', { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: true }).catch(() => {});
	} catch {}
}
