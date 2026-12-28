/** CSS selectors on pages read by htmlparser2. */
import { selectAll, selectOne } from 'css-select';
import { type AnyNode, type Element, isTag } from 'domhandler';

type From = AnyNode | readonly AnyNode[];
export const pick = (selector: string, from: From): Element[] => (selectAll(selector, from as AnyNode[]) as unknown as AnyNode[]).filter(isTag);
export const pickOne = (selector: string, from: From): Element | null => selectOne(selector, from as AnyNode[]) as unknown as Element | null;
