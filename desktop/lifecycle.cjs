'use strict';

// Cleanup is best-effort per resource, but never silently successful. One disk,
// window or session failure must not skip the remaining persistence attempts.
async function runCleanup(steps, message) {
  const failures = [];
  for (const { label, run } of steps) {
    const trace = process.env.DOUBAO_DESK_TRACE_LIFECYCLE === '1';
    if (trace) console.error(`[lifecycle] start: ${label}`);
    try { await run(); }
    catch (cause) { failures.push(new Error(`${label}：${cause?.message || String(cause)}`, { cause })); }
    finally { if (trace) console.error(`[lifecycle] finished: ${label}`); }
  }
  if (failures.length) throw new AggregateError(failures, `${message} ${failures.map(error => error.message).join('；')}`);
}

module.exports = { runCleanup };
