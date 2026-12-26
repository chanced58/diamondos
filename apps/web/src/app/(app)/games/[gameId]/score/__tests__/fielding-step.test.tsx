/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  DEMO_GAME,
  DEMO_INITIAL_EVENTS,
  DEMO_LINEUP,
  DEMO_OPPONENT_LINEUP,
} from '@/lib/demo/scorekeeper';
import { ScoringBoard } from '../ScoringBoard';

type Row = { event_type: string; payload: Record<string, unknown> };

let saved: Row[] = [];
/**
 * True for a save that never answers. The scorer is left on the same step as
 * after a failed one, whose rejection (dropped by the click) Jest would report
 * as a failed test.
 */
let saveHangs = false;

jest.mock('@/lib/supabase/client', () => ({
  createBrowserClient: () => {
    const channel = { on: () => channel, subscribe: () => channel };
    return {
      channel: () => channel,
      removeChannel: jest.fn(),
      from: () => ({
        upsert: async (row: Row) => {
          if (saveHangs) return new Promise(() => {});
          saved.push(row);
          return { error: null };
        },
      }),
    };
  },
}));
jest.mock('../../actions', () => ({ endGameAction: jest.fn() }));
// Next's React has these; the one the tests run on doesn't.
jest.mock('react-dom', () => ({
  ...jest.requireActual<typeof import('react-dom')>('react-dom'),
  useFormState: () => [null, '/end-game'],
  useFormStatus: () => ({ pending: false }),
}));

const button = (name: string | RegExp) => screen.getByRole('button', { name });

/** A tap, with whatever it saves settled. */
async function tap(name: string | RegExp) {
  await act(async () => {
    fireEvent.click(button(name));
  });
}

/** A ground ball fielded by the shortstop, up to the fielding step. */
async function enterOut() {
  await tap('In Play');
  await tap('Shortstop');
  await tap('Out');
  await tap('Ground Ball');
}

const lastOut = () => saved.filter((row) => row.event_type === 'out').pop()!.payload;

/** A leadoff triple, so an out may be a sacrifice. */
const RUNNER_ON_THIRD = {
  ...DEMO_INITIAL_EVENTS[0],
  id: 'triple',
  sequence_number: 2,
  event_type: 'hit',
  payload: { batterId: 'opp-1', pitcherId: 'demo-1', hitType: 'triple', trajectory: 'line_drive' },
};

function renderBoard(events: typeof DEMO_INITIAL_EVENTS | (typeof RUNNER_ON_THIRD)[] = DEMO_INITIAL_EVENTS) {
  render(
    <ScoringBoard
      game={DEMO_GAME}
      lineup={DEMO_LINEUP}
      opponentLineup={DEMO_OPPONENT_LINEUP}
      initialEvents={events}
      currentUserId="u1"
      isCoach
      scoringConfig={{ pitchType: false, pitchLocation: false, sprayChart: true }}
    />,
  );
}

const withRunnerOnThird = [...DEMO_INITIAL_EVENTS, RUNNER_ON_THIRD] as (typeof RUNNER_ON_THIRD)[];

async function toggleSprayChart() {
  await act(async () => {
    fireEvent.click(screen.getByRole('switch', { name: 'Batter spray chart' }));
  });
}

async function turnSprayChartOff() {
  await tap('Scoring options');
  await toggleSprayChart();
}

beforeEach(() => {
  saveHangs = false;
  saved = [];
  let id = 0;
  Object.defineProperty(window.crypto, 'randomUUID', { value: () => `event-${++id}`, configurable: true });
});

describe('the fielding step after a skip', () => {
  it('should credit nobody when In Play resumes a skipped out whose save failed', async () => {
    renderBoard();
    await enterOut();
    saveHangs = true;
    await tap('Skip');
    saveHangs = false;
    await tap('In Play');
    expect(button('Record Out')).toHaveProperty('disabled', true);
    await tap('Skip');
    expect(lastOut()).not.toHaveProperty('fieldingSequence');
  });

  it('should resume the throws of an out whose save failed', async () => {
    renderBoard();
    await enterOut();
    await tap('First Base');
    saveHangs = true;
    await tap('Record Out (6-3)');
    saveHangs = false;
    await tap('In Play');
    await tap('Record Out (6-3)');
    expect(lastOut().fieldingSequence).toEqual([6, 3]);
  });

  it('should stay skipped on the way back from the sacrifice question, and build from the first fielder', async () => {
    renderBoard(withRunnerOnThird);
    await enterOut();
    await tap('Skip');
    await tap('← Back to fielding sequence');
    expect(button('Record Out')).toHaveProperty('disabled', true);
    await tap('First Base');
    expect(button('Record Out (6-3)')).toHaveProperty('disabled', false);
  });
});

describe('turning the spray chart off in the middle of a play', () => {
  it('should keep the throws but not the location', async () => {
    renderBoard();
    await enterOut();
    await tap('First Base');
    await turnSprayChartOff();
    await tap('Record Out (6-3)');
    expect(lastOut().fieldingSequence).toEqual([6, 3]);
    expect(lastOut()).not.toHaveProperty('sprayX');
  });

  it('should keep the throws waiting on the sacrifice question', async () => {
    renderBoard(withRunnerOnThird);
    await enterOut();
    await tap('First Base');
    await tap('Record Out (6-3)');
    await turnSprayChartOff();
    await tap('Regular out');
    expect(lastOut().fieldingSequence).toEqual([6, 3]);
    expect(lastOut()).not.toHaveProperty('sprayX');
  });
});

describe('turning the spray chart off and on again in the middle of a play', () => {
  it('should let the scorer finish the throws already entered', async () => {
    renderBoard();
    await enterOut();
    await tap('Second Base');
    await turnSprayChartOff();
    await toggleSprayChart();
    await tap('3 — 1B');
    await tap('Record Out (6-4-3)');
    expect(lastOut().fieldingSequence).toEqual([6, 4, 3]);
    expect(lastOut()).not.toHaveProperty('sprayX');
  });

  it('should go back to throws tapped on the field once the ball is placed', async () => {
    renderBoard();
    await enterOut();
    await turnSprayChartOff();
    await toggleSprayChart();
    await tap('Shortstop');
    expect(screen.queryByRole('button', { name: '3 — 1B' })).toBeNull();
    await tap('First Base');
    expect(button('Record Out (6-3)')).toBeTruthy();
  });

  it('should still offer someone to charge with an error', async () => {
    renderBoard();
    await tap('In Play');
    await tap('Shortstop');
    await tap('Error');
    await tap('Ground Ball');
    await turnSprayChartOff();
    await toggleSprayChart();
    await tap('5 — 3B');
    expect(saved.filter((row) => row.event_type === 'field_error').pop()!.payload.errorBy).toBe(5);
  });
});

describe('one fielder making two putouts', () => {
  async function enterDoublePlay() {
    await tap('In Play');
    await tap('Shortstop');
    await tap('DP');
    await tap('Ground Ball');
    await tap('First Base');
  }

  it('should be entered on the field with the again button', async () => {
    renderBoard(withRunnerOnThird);
    await enterDoublePlay();
    await tap('First Base');
    expect(button('Next: Assign Outs (6-3)')).toBeTruthy();
    await tap('1B again');
    expect(button('Next: Assign Outs (6-3-3)')).toBeTruthy();
  });

  it('should be entered on the grid by tapping him twice', async () => {
    renderBoard(withRunnerOnThird);
    await enterDoublePlay();
    await turnSprayChartOff();
    await tap('3 — 1B');
    expect(button('Next: Assign Outs (6-3-3)')).toBeTruthy();
  });

  it('should not be offered on a single out', async () => {
    renderBoard();
    await enterOut();
    expect(screen.queryByRole('button', { name: 'SS again' })).toBeNull();
  });
});
