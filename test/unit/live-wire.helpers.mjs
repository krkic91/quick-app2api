export function summarize(events) {
  return {
    text: events.filter((e) => e.type === 'delta').map((e) => e.text).join(''),
    sawDone: events.some((e) => e.type === 'done'),
    incomplete: events.some((e) => e.type === 'incomplete'),
    meta: events.find((e) => e.type === 'meta') ?? null,
    error: events.find((e) => e.type === 'error') ?? null,
    count: events.length,
  };
}
