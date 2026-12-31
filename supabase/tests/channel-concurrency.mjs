import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

// Two connections racing over a team's channels. Run against the isolated
// project prepared by prepare-isolated-database.mjs, after the pgTAP tests:
// fixtures are committed and stay in that disposable database.
const container = 'supabase_db_inninglink-tournament-tests';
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
async function race(name, first, second) {
  let ready;
  const held = new Promise((resolve) => { ready = resolve; });
  const holder = sqlProcess(`BEGIN; ${first} SELECT 'HELD';`, { open: true, onOutput: (output) => { if (output.includes('HELD')) ready(); } });
  try {
    await Promise.race([held, holder.finished.then((result) => { throw new Error(result.stderr || 'The first transaction ended early.'); })]);
    const waiter = sqlProcess(`SET application_name = 'channel_race'; ${second}`);
    let sawWait = false;
    for (let attempt = 0; attempt < 50 && !sawWait; attempt++) {
      sawWait = Number(await run("SELECT count(*) FROM pg_stat_activity WHERE application_name = 'channel_race' AND wait_event_type = 'Lock';")) > 0;
      if (!sawWait) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    holder.child.stdin.end('COMMIT;\n');
    const [a, b] = await Promise.all([holder.finished, waiter.finished]);
    assert.equal(a.code, 0, a.stderr);
    assert.ok(sawWait, `${name}: the second transaction must wait for the first. It answered: ${b.stdout}${b.stderr}`);
    return b;
  } finally {
    if (!holder.child.stdin.writableEnded) holder.child.stdin.end('ROLLBACK;\n');
  }
}

const user = (n) => `f1000000-0000-4000-8000-00000000000${n}`;
const team = 'f2000000-0000-4000-8000-000000000001';
const channel = 'f3000000-0000-4000-8000-000000000001';
// 1 head coach, 2 assistant, 3 player joining, 4 head coach joining, 5 parent to add.
await run(`
  INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
  SELECT ('f1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'channel-race-' || n || '@example.test',
         'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
  FROM generate_series(1, 5) AS n;
  INSERT INTO public.teams (id, name, created_by) VALUES ('${team}', 'Race Huskies', '${user(1)}');
  INSERT INTO public.team_members (team_id, user_id, role) VALUES
    ('${team}', '${user(1)}', 'head_coach'), ('${team}', '${user(2)}', 'assistant_coach'), ('${team}', '${user(5)}', 'parent');`);
const join = (n, role) => `INSERT INTO public.team_members (team_id, user_id, role) VALUES ('${team}', '${user(n)}', '${role}');`;
const create = (name, membership) =>
  `SELECT public.create_team_channel('${team}', 'topic', '${name}', NULL, '${membership}', '{}', '${user(1)}');`;
const isIn = async (name, n) => Number(await run(`SELECT count(*) FROM public.channel_members cm JOIN public.channels c ON c.id = cm.channel_id
  WHERE c.name = '${name}' AND cm.user_id = '${user(n)}';`));

const created = await race('join, then create', join(3, 'player'), create('Joined first', 'everyone'));
assert.equal(created.code, 0, created.stderr);
assert.equal(await isIn('Joined first', 3), 1, 'someone joining as a whole-team channel is made must be in it');

const joined = await race('create, then join', create('Made first', 'chosen'), join(4, 'head_coach'));
assert.equal(joined.code, 0, joined.stderr);
assert.equal(await isIn('Made first', 4), 1, 'a head coach joining as a chosen channel is made must be in it');
console.log('PASS: joining a team and creating a channel wait for each other, whichever comes first.');

await run(`INSERT INTO public.channels (id, team_id, channel_type, name, created_by, membership)
  VALUES ('${channel}', '${team}', 'topic', 'Staff', '${user(1)}', 'chosen');
  INSERT INTO public.channel_members (channel_id, user_id, can_post) VALUES ('${channel}', '${user(1)}', true), ('${channel}', '${user(2)}', true);`);
const add = `SELECT public.add_channel_members('${channel}', ARRAY['${user(5)}']::uuid[], '${user(2)}');`;
const refused = async (name, change) => {
  const result = await race(name, change, add);
  assert.notEqual(result.code, 0, `${name}: the change must be refused`);
  assert.match(result.stderr, /channel_not_manageable/);
  assert.equal(await isIn('Staff', 5), 0);
};
await refused('taken out of the channel', `SELECT public.remove_channel_member('${channel}', '${user(2)}', '${user(1)}');`);
await run(`SELECT public.add_channel_members('${channel}', ARRAY['${user(2)}']::uuid[], '${user(1)}');`);
await refused('demoted', `UPDATE public.team_members SET role = 'parent' WHERE team_id = '${team}' AND user_id = '${user(2)}';`);
console.log('PASS: a coach who loses the channel or the role mid-request changes nothing.');
