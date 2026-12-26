// Run with: deno test supabase/functions/_shared/expo-tickets.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { readExpoTickets } from './expo-tickets.ts';

const failed = (error: string) => ({ status: 'error', message: 'secret ExponentPushToken[x]', details: { error } });

Deno.test('matches each ticket to its token by position', () =>
  assertEquals(
    readExpoTickets(['a', 'b', 'c', 'd'], {
      data: [
        { status: 'ok', id: '1' },
        failed('DeviceNotRegistered'),
        failed('InvalidCredentials'),
        failed('InvalidCredentials'),
      ],
    }),
    { sent: ['a'], unregistered: ['b'], errorCounts: { InvalidCredentials: 2 } },
  ));

Deno.test('counts an error without a code, and never keeps its message', () =>
  assertEquals(
    readExpoTickets(['a'], { data: [{ status: 'error', message: 'secret ExponentPushToken[x]' }] }),
    { sent: [], unregistered: [], errorCounts: { UnknownError: 1 } },
  ));

Deno.test('does not count a message with no ticket as sent', () => {
  assertEquals(readExpoTickets(['a', 'b'], { data: [{ status: 'ok' }] }), {
    sent: ['a'],
    unregistered: [],
    errorCounts: { MissingTicket: 1 },
  });
  for (const body of [null, 'oops', {}, { data: 'oops' }]) {
    assertEquals(readExpoTickets(['a'], body), {
      sent: [],
      unregistered: [],
      errorCounts: { MissingTicket: 1 },
    });
  }
});
