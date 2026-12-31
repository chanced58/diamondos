import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

// Two connections racing for a Free team's last game of the year. Run against
// the isolated project prepared by prepare-isolated-database.mjs, after the
// pgTAP tests: fixtures are committed and stay in that disposable database.
const container = 'supabase_db_diamondos-tournament-tests';
function sqlProcess(sql, { open = false, onOutput = () => {} } = {}) {
  const child = spawn('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-A', '-t']);
  let stdout = ''; let stderr = '';
  child.stdout.on('data', (data) => { stdout += data; onOutput(stdout); });
  child.stderr.on('data', (data) => { stderr += data; });
  const finished = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
  child.stdin.write('\\set VERBOSITY verbose\n' + sql + '\n');
  if (!open) child.stdin.end();
  return { child, finished };
}
async function run(sql) {
  const result = await sqlProcess(sql).finished;
  assert.equal(result.code, 0, result.stderr);
  return result.stdout.trim();
}

/** Runs `first` in an open transaction, then `second`; commits the first once the second waits on it. */
async function race(first, second) {
  let ready;
  const held = new Promise((resolve) => { ready = resolve; });
  const holder = sqlProcess(`BEGIN; ${first} SELECT 'HELD';`, { open: true, onOutput: (output) => { if (output.includes('HELD')) ready(); } });
  try {
    await Promise.race([held, holder.finished.then((result) => { throw new Error(result.stderr || 'The first transaction ended early.'); })]);
    const waiter = sqlProcess(`SET application_name = 'game_limit_race'; ${second}`);
    let sawWait = false;
    for (let attempt = 0; attempt < 50 && !sawWait; attempt++) {
      sawWait = Number(await run("SELECT count(*) FROM pg_stat_activity WHERE application_name = 'game_limit_race' AND wait_event_type = 'Lock';")) > 0;
      if (!sawWait) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    holder.child.stdin.end('COMMIT;\n');
    const [a, b] = await Promise.all([holder.finished, waiter.finished]);
    assert.equal(a.code, 0, a.stderr);
    assert.ok(sawWait, `The second game must wait for the first. It answered: ${b.stdout}${b.stderr}`);
    return b;
  } finally {
    if (!holder.child.stdin.writableEnded) holder.child.stdin.end('ROLLBACK;\n');
  }
}

const user = 'f4000000-0000-4000-8000-000000000001';
const team = 'f5000000-0000-4000-8000-000000000001';
await run(`
  INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
  VALUES ('${user}', '00000000-0000-0000-0000-000000000000', 'game-limit-race@example.test',
          'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now());
  INSERT INTO public.teams (id, name, created_by) VALUES ('${team}', 'Race Free Team', '${user}');
  INSERT INTO public.games (team_id, opponent_name, scheduled_at, created_by)
  SELECT '${team}', 'Opponent ' || n, '2027-04-01 18:00:00+00'::timestamptz + n * interval '1 day', '${user}'
  FROM generate_series(1, 9) AS n;`);
const add = (opponent) => `INSERT INTO public.games (team_id, opponent_name, scheduled_at, created_by)
  VALUES ('${team}', '${opponent}', '2027-05-01 18:00:00+00', '${user}');`;

const second = await race(add('First'), add('Second'));
assert.notEqual(second.code, 0, 'the game past the limit must be refused');
assert.match(second.stderr, /game_limit_reached/);
assert.equal(await run(`SELECT string_agg(opponent_name, ',') FROM public.games WHERE team_id = '${team}' AND scheduled_at = '2027-05-01 18:00:00+00';`), 'First');
assert.equal(Number(await run(`SELECT count(*) FROM public.games WHERE team_id = '${team}';`)), 10);
console.log('PASS: two games racing for the last place of the year: the second waits and is refused.');
