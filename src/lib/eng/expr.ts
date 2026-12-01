/** Expressions typed by the user, compiled with math.js (no eval, so it works under the app's policy). */
import type { EvalFunction } from 'mathjs';

type MathJs = typeof import('mathjs/number');

let math: MathJs | null = null;

export async function mathjs(): Promise<MathJs> {
  math ??= await import('mathjs/number');
  return math;
}

/** Compiles `text` as a function of the named variables; throws a readable error if it does not parse. */
export async function compileFn(text: string, variables: readonly string[]): Promise<(...args: number[]) => number> {
  const m = await mathjs();
  let code: EvalFunction;
  try {
    code = m.compile(text) as EvalFunction;
  } catch (error) {
    throw new Error(`The expression “${text}” could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  return (...args: number[]) => {
    const scope: Record<string, number> = {};
    variables.forEach((name, i) => {
      scope[name] = args[i] as number;
    });
    const value = code.evaluate(scope) as unknown;
    return typeof value === 'number' ? value : Number(value);
  };
}
