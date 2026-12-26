import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HardHitAnswer } from '@baseball/shared';
import { HardHitRow } from '../HardHitRow';

function markupFor(value: HardHitAnswer): string {
  return renderToStaticMarkup(<HardHitRow value={value} onChange={() => {}} />);
}

type ButtonElement = ReactElement<{ onClick: () => void; children?: ReactNode }>;

/** The row has no hooks, so its element tree can be read without a DOM. */
function buttonsIn(node: ReactNode): ButtonElement[] {
  if (Array.isArray(node)) return node.flatMap(buttonsIn);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  if (node.type === 'button') return [node as ButtonElement];
  return buttonsIn(node.props.children);
}

function answerAfterTapping(label: string, value: HardHitAnswer): HardHitAnswer | undefined {
  let answer: HardHitAnswer | undefined;
  const row = HardHitRow({ value, onChange: (next) => { answer = next; } });
  buttonsIn(row).find((button) => button.props.children === label)!.props.onClick();
  return answer;
}

describe('HardHitRow', () => {
  it('should ask the question with a Yes and a No', () => {
    const markup = markupFor(null);
    expect(markup).toContain('Hard hit ball?');
    expect(markup).toContain('>Yes</button>');
    expect(markup).toContain('>No</button>');
  });

  it('should press neither button until the question is answered', () => {
    expect(markupFor(null)).not.toContain('aria-pressed="true"');
  });

  it.each([
    [true, 'Yes'],
    [false, 'No'],
  ])('should press only the chosen button when the answer is %s', (value, label) => {
    const pressed = markupFor(value).match(/<button[^>]*aria-pressed="true"[^>]*>[^<]*/g) ?? [];
    expect(pressed).toHaveLength(1);
    expect(pressed[0]).toMatch(new RegExp(`>${label}$`));
  });

  it('should not submit a surrounding form', () => {
    expect(markupFor(null).match(/type="button"/g)).toHaveLength(2);
  });

  it('should report the tapped answer, and clear it when tapped again', () => {
    expect(answerAfterTapping('Yes', null)).toBe(true);
    expect(answerAfterTapping('No', true)).toBe(false);
    expect(answerAfterTapping('Yes', true)).toBeNull();
    expect(answerAfterTapping('No', false)).toBeNull();
  });
});
