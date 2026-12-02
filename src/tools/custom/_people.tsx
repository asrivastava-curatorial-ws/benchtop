/** A list of people as removable chips, with a box to add more ("Asha, Ravi" adds two). */
import { useState } from 'preact/hooks';
import { newId } from '../../lib/ledger';
import type { Person } from '../../lib/split';

export function People({ people, onChange, testId }: { people: readonly Person[]; onChange: (people: Person[]) => void; testId: string }) {
  const [name, setName] = useState('');
  const add = () => {
    const clean = name.trim();
    if (!clean) return;
    const names = clean
      .split(/\s*,\s*/)
      .filter(Boolean)
      .filter((n) => !people.some((p) => p.name.toLowerCase() === n.toLowerCase()));
    onChange([...people, ...names.map((n) => ({ id: newId(), name: n }))]);
    setName('');
  };
  return (
    <div class="spl-people">
      <ul class="spl-chips" aria-label="People">
        {people.map((p) => (
          <li key={p.id} class="spl-chip">
            {p.name}
            <button type="button" class="spl-chip-x" aria-label={`Remove ${p.name}`} onClick={() => onChange(people.filter((x) => x.id !== p.id))}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <form
        class="spl-add-person"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          class="input input-small"
          aria-label="Add people (names, separated by commas)"
          placeholder="Add people: Asha, Ravi"
          value={name}
          onInput={(e) => setName(e.currentTarget.value)}
          data-testid={testId}
        />
        <button type="submit" class="button button-small">
          Add
        </button>
      </form>
    </div>
  );
}
