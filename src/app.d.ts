import type { Operator } from '$lib/server/auth';

declare global {
	namespace App {
		interface Locals {
			/** Logged-in warehouse operator (PDA), null when locked */
			operator: Operator | null;
			/** Admin session (PC /admin) */
			isAdmin: boolean;
			/** Enrolled PDA making the request (null on the PC / unknown devices) */
			device: { id: number; name: string; callMode: 'qr' | 'call' } | null;
		}
	}
}

export {};
