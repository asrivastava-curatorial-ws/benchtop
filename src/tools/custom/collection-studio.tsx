/** Collection Studio: the catalogue of a library or a museum, with lending, places, stock-taking, labels, and a page for visitors. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { lateLoans } from '../../lib/collection/lending';
import { type Item, itemById, type Loan, type Person, type Place, removeItems, titleOf } from '../../lib/collection/model';
import { agreement, letters, memberCards, type Printed } from '../../lib/collection/print';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { pickFiles, readBinaryFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import {
  BringDialog,
  type Brought,
  bringPeople,
  CollectionsDialog,
  IMPORTS,
  KindsDialog,
  LabelsDialog,
  LookUpDialog,
  ManyDialog,
  NamesDialog,
  NewDialog,
  OutDialog,
  PrintDialog,
  RecordsPrintDialog,
  readIn,
  SettingsDialog,
  saveCollection,
} from './_cl-dialogs';
import { LendView } from './_cl-lend';
import { RecordsView } from './_cl-list';
import { PeopleView } from './_cl-people';
import { PlacesView } from './_cl-places';
import { addPhotos } from './_cl-record';
import { ReportView, ShareView, useFollow } from './_cl-share';
import { Desk, loadPhoto } from './_cl-state';
import { Dialog, isTyping, keyOf, type Menu, MenuBar, OwnWindow, Tabs } from './_studio';

type Tab = 'records' | 'lend' | 'people' | 'places' | 'reports' | 'share';
type Window = 'collections' | 'new' | 'lookup' | 'out' | 'labels' | 'print' | 'many' | 'names' | 'kinds' | 'settings' | 'delete' | 'keys' | null;

/** The pictures of records for a page that is printed: small enough for hundreds. */
async function pictures(items: readonly Item[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const i of items)
    for (const p of i.photos.slice(0, 6)) {
      const f = await loadPhoto(p.id);
      if (!f) continue;
      const image = await createImageBitmap(new Blob([f.bytes as BlobPart], { type: f.type }));
      const k = Math.min(1, 1100 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.width * k);
      canvas.height = Math.round(image.height * k);
      (canvas.getContext('2d') as CanvasRenderingContext2D).drawImage(image, 0, 0, canvas.width, canvas.height);
      out.set(p.id, canvas.toDataURL('image/jpeg', 0.82));
      image.close();
    }
  return out;
}

function CollectionStudio() {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [, again] = useState(0);
  const [tab, setTab] = useState<Tab>('records');
  const [win, setWin] = useState<Window>(null);
  const [brought, setBrought] = useState<Exclude<Brought, { kind: 'desk' }> | null>(null);
  const [printed, setPrinted] = useState<Printed | null>(null);
  const [places, setPlaces] = useState<readonly Place[] | null>(null);
  const [person, setPerson] = useState('');
  const [busy, setBusy] = useState('');
  const root = useRef<HTMLDivElement>(null);
  useFollow(desk);

  const use = (d: Desk) => {
    void d.keep(true).then(() => saveDocument('collection-studio:last', d.c.id));
    if ('__benchtopCollection' in globalThis) (globalThis as { __benchtopCollection?: Desk }).__benchtopCollection = d;
    setDesk(d);
    setWin(null);
    setTab('records');
    setPerson('');
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      const last = await loadDocument<string>('collection-studio:last');
      const d = (last && (await Desk.open(last))) || Desk.fresh();
      if (live) use(d);
      else void d.close();
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!desk) return;
    const off = desk.listen(() => again((n) => n + 1));
    return () => {
      off();
      void desk.close();
    };
  }, [desk]);

  const bring = async (files: readonly File[]) => {
    if (!desk || !files.length) return;
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (images.length && desk.item) {
      await addPhotos(desk, desk.at, images);
      return;
    }
    const file = files.find((f) => !f.type.startsWith('image/'));
    if (!file) return notify('Open a record first: pictures belong to one.');
    setBusy(`Reading ${file.name}…`);
    try {
      const { bytes } = await readBinaryFile(file);
      const b = await readIn(desk, file.name, bytes);
      setWin(null);
      if (b.kind === 'desk') {
        use(b.desk);
        notify(`${b.desk.c.settings.name}: ${b.desk.c.items.length} records.`);
      } else setBrought(b);
    } finally {
      setBusy('');
    }
  };
  useIncomingFiles((files) => void attempt(() => bring(files)));
  const openFiles = () => attempt(async () => bring(await pickFiles(IMPORTS)));
  const openItem = (id: string) => {
    if (!desk) return;
    desk.look({ query: '', kinds: new Set(), place: '' });
    desk.show(id);
    setTab('records');
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (!desk || win || brought || printed || places || e.defaultPrevented) return;
    if (root.current && !root.current.isConnected) return;
    const k = keyOf(e);
    const mine: Record<string, () => unknown> = {
      'Ctrl+O': openFiles,
      'Ctrl+P': () => setWin('print'),
      'Ctrl+F': () => {
        setTab('records');
        setTimeout(() => root.current?.querySelector<HTMLElement>('[data-testid="cl-search"]')?.focus());
      },
      ...(isTyping(e)
        ? {}
        : {
            'Ctrl+Z': desk.undo,
            'Ctrl+Shift+Z': desk.redo,
            'Ctrl+Y': desk.redo,
            Insert: () => setWin('new'),
            F1: () => setWin('keys'),
            Delete: () => tab === 'records' && desk.chosen.length && setWin('delete'),
          }),
    };
    const f = mine[k];
    if (!f) return;
    e.preventDefault();
    f();
  };
  useEffect(() => {
    const d = (e: KeyboardEvent) => keys.current(e);
    addEventListener('keydown', d);
    return () => removeEventListener('keydown', d);
  }, []);

  if (!desk) return <div class="tool tool-frame cl-studio" />;
  const c = desk.c;
  const n = desk.chosen.length;
  const MENUS: Menu[] = [
    {
      label: 'File',
      items: [
        { label: 'New or open a collection…', run: () => setWin('collections') },
        { label: 'Bring in a list or a file…', keys: 'Ctrl+O', run: openFiles },
        { label: 'Bring in members…', run: () => attempt(() => bringPeople(desk)) },
        null,
        { label: 'Save a list…', off: !c.items.length, run: () => setWin('out') },
        { label: 'Save everything as one file…', run: () => attempt(() => saveCollection(c)) },
        null,
        { label: 'Labels…', off: !c.items.length, run: () => setWin('labels') },
        { label: 'Print records…', keys: 'Ctrl+P', off: !c.items.length, run: () => setWin('print') },
        null,
        { label: 'Settings…', run: () => setWin('settings') },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: `Undo${desk.undoName ? ` ${desk.undoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Z', off: !desk.undoName, run: desk.undo },
        { label: `Redo${desk.redoName ? ` ${desk.redoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Shift+Z', off: !desk.redoName, run: desk.redo },
        null,
        { label: 'Choose all in the list', keys: 'Ctrl+A', off: !desk.list.length, run: () => desk.pick(desk.list.map((i) => i.id)) },
        { label: 'Choose none', off: !desk.picked.size, run: () => desk.pick([]) },
        { label: n > 1 ? `Change ${n} records…` : 'Change the record…', off: !n, run: () => setWin('many') },
        { label: n > 1 ? `Delete ${n} records…` : 'Delete the record…', keys: 'Delete', off: !n, run: () => setWin('delete') },
        null,
        { label: 'Names and words…', off: !c.items.length, run: () => setWin('names') },
        { label: 'Kinds and fields…', run: () => setWin('kinds') },
      ],
    },
    {
      label: 'Records',
      items: [
        { label: 'New record…', keys: 'Insert', run: () => setWin('new') },
        { label: 'Books by ISBN or title…', run: () => setWin('lookup') },
        null,
        { label: 'Search', keys: 'Ctrl+F', run: () => setTab('records') },
        { label: 'Keys…', keys: 'F1', run: () => setWin('keys') },
      ],
    },
  ];
  const agree = (loans: readonly Loan[]) => setPrinted(agreement(desk.c, loans));
  const cards = (people: readonly Person[]) => setPrinted(memberCards(c, people, 'code128'));
  return (
    <div
      class="tool tool-frame cl-studio"
      ref={root}
      onDragOver={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void attempt(() => bring(files));
      }}
    >
      <header class="is-top">
        <MenuBar label="Collection Studio" menus={MENUS} />
        <span class="as-title ft-name" title={c.settings.name}>
          {c.settings.name}
        </span>
        <Tabs
          label="The collection"
          value={tab}
          onChange={setTab}
          items={[
            ['records', 'Records'],
            ['lend', 'Lending'],
            ['people', 'Members'],
            ['places', 'Places and care'],
            ['reports', 'Reports'],
            ['share', 'For visitors'],
          ]}
        />
        <OwnWindow id="collection-studio" title="Collection Studio" />
      </header>
      {tab === 'records' ? (
        <RecordsView desk={desk} onNew={() => setWin('new')} onLookUp={() => setWin('lookup')} onImport={openFiles} />
      ) : tab === 'lend' ? (
        <LendView desk={desk} onPrint={agree} onLetters={() => setPrinted(letters(c, lateLoans(c)))} onOpen={openItem} />
      ) : tab === 'people' ? (
        <PeopleView desk={desk} at={person} onAt={setPerson} onPrint={agree} onCards={cards} />
      ) : tab === 'places' ? (
        <PlacesView
          desk={desk}
          onOpen={openItem}
          onPrint={setPrinted}
          onLabels={setPlaces}
          onShow={(place) => {
            desk.look({ query: '', kinds: new Set(), place });
            setTab('records');
          }}
        />
      ) : tab === 'reports' ? (
        <ReportView desk={desk} onPrint={setPrinted} pictures={pictures} />
      ) : (
        <ShareView key={c.id} desk={desk} />
      )}
      {busy && (
        <p class="ft-busy" role="status">
          {busy}
        </p>
      )}
      {win === 'collections' && <CollectionsDialog desk={desk} onClose={() => setWin(null)} onDesk={use} onFile={openFiles} />}
      {win === 'new' && (
        <NewDialog
          desk={desk}
          onClose={() => {
            setWin(null);
            setTab('records');
          }}
        />
      )}
      {win === 'lookup' && <LookUpDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'out' && <OutDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'print' && (
        <RecordsPrintDialog
          desk={desk}
          pictures={pictures}
          onClose={() => setWin(null)}
          onPrint={(p) => {
            setWin(null);
            setPrinted(p);
          }}
        />
      )}
      {(win === 'labels' || places) && (
        <LabelsDialog
          desk={desk}
          places={places}
          onClose={() => {
            setWin(null);
            setPlaces(null);
          }}
          onPrint={(p) => {
            setWin(null);
            setPlaces(null);
            setPrinted(p);
          }}
        />
      )}
      {win === 'many' && <ManyDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'names' && <NamesDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'kinds' && <KindsDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'settings' && <SettingsDialog desk={desk} onClose={() => setWin(null)} />}
      {brought && <BringDialog desk={desk} brought={brought} onClose={() => setBrought(null)} />}
      {printed && <PrintDialog printed={printed} onClose={() => setPrinted(null)} />}
      {win === 'delete' && (
        <Dialog
          title={n > 1 ? `Delete ${n} records?` : 'Delete this record?'}
          onClose={() => setWin(null)}
          actions={
            <>
              <button type="button" class="button" onClick={() => setWin(null)}>
                Keep {n > 1 ? 'them' : 'it'}
              </button>
              <button
                type="button"
                class="button button-primary"
                onClick={() => {
                  const ids = new Set(desk.chosen.map((i) => i.id));
                  desk.edit(n > 1 ? `Delete ${n} records` : 'Delete a record', (x) => removeItems(x, ids));
                  setWin(null);
                }}
              >
                Delete
              </button>
            </>
          }
        >
          <ul>
            {desk.chosen.slice(0, 8).map((i) => (
              <li key={i.id}>{titleOf(itemById(c).get(i.id) ?? i)}</li>
            ))}
            {n > 8 && <li>and {n - 8} more</li>}
          </ul>
          <p>Their copies, loans and history go with them. To write something off but keep it in the register, set its state to “Withdrawn” instead. Undo brings them back.</p>
        </Dialog>
      )}
      {win === 'keys' && (
        <Dialog title="Keys" onClose={() => setWin(null)}>
          <dl class="ft-keys">
            {(
              [
                ['Insert', 'New record'],
                ['Ctrl+F', 'Search'],
                ['↑ ↓, Page Up, Page Down', 'In the list: the record before and after'],
                ['Space bar', 'Choose the record; with Shift and the arrows, several'],
                ['Ctrl+A, Esc', 'Choose all, choose none'],
                ['Enter', 'From the list into the record'],
                ['Delete', 'Delete the chosen records'],
                ['Ctrl+O', 'Bring in a list or a file'],
                ['Ctrl+P', 'Print records'],
                ['Ctrl+Z, Ctrl+Shift+Z', 'Undo, redo'],
              ] as const
            ).map(([k, what]) => (
              <div key={k}>
                <dt>
                  <kbd>{k}</kbd>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
    </div>
  );
}
export default defineWorkspaceTool(CollectionStudio);
