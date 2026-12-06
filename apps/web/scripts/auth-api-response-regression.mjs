import assert from 'node:assert/strict';
import { ApiResponseFormatError, parseApiResponse } from '../app/lib/auth-api.ts';

assert.equal(await parseApiResponse(new Response(null, { status: 204 }), true), undefined);
assert.equal(await parseApiResponse(new Response('', { status: 200 }), true), undefined);
assert.deepEqual(await parseApiResponse(new Response('{"ok":true}', { status: 200 }), false), { ok: true });
await assert.rejects(() => parseApiResponse(new Response('', { status: 200 }), false), ApiResponseFormatError);
await assert.rejects(() => parseApiResponse(new Response('not-json', { status: 200 }), false), ApiResponseFormatError);
