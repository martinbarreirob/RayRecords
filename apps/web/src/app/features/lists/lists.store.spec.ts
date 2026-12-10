import { TestBed } from '@angular/core/testing';
import type { List, ListsLayout, UpdateList } from '@rayrecords/shared';
import { of } from 'rxjs';
import { ApiClient } from '../../core/api/api-client';
import { ListsStore } from './lists.store';
import { signIn } from '../../core/auth/sign-in.testing';

const id = (n: number) => n.toString(16).padStart(24, '0');

function list(n: number, name: string, updatedAt: string, archived = false): List {
  return {
    id: id(n),
    name,
    slug: name.toLowerCase(),
    kind: 'free',
    fieldDefs: [],
    order: n * 1000,
    archived,
    createdAt: '2026-11-01T09:00:00.000Z',
    updatedAt,
  };
}

const films = list(1, 'Películas', '2026-11-01T10:00:00.000Z');
const shows = list(2, 'Series', '2026-11-03T10:00:00.000Z');
const shop = list(3, 'Compras', '2026-11-02T10:00:00.000Z');
const old = list(4, 'Antigua', '2026-10-01T10:00:00.000Z', true);

describe('ListsStore', () => {
  let patches: { id: string; input: UpdateList }[];
  let deleted: string[];
  let layouts: ListsLayout[];
  let clock: string;

  function setup(active: List[], archived: List[] = []): ListsStore {
    patches = [];
    deleted = [];
    layouts = [];
    clock = '2026-11-10T10:00:00.000Z';
    const api = {
      lists: () => of(active),
      archivedLists: () => of(archived),
      items: (listId: string) => of(listId === shows.id ? [{}, {}] : []),
      updateList: (listId: string, input: UpdateList) => {
        patches.push({ id: listId, input });
        const base = [...active, ...archived].find((l) => l.id === listId)!;
        return of({ ...base, ...input, updatedAt: clock } as List);
      },
      createList: () => of(list(9, 'Nueva', '2026-11-09T10:00:00.000Z')),
      deleteList: (listId: string) => {
        deleted.push(listId);
        return of(undefined);
      },
      listsLayout: () => of({ tiles: [{ id: shows.id, w: 2, h: 1 }] }),
      saveListsLayout: (layout: ListsLayout) => {
        layouts.push(layout);
        return of(layout);
      },
    };
    TestBed.configureTestingModule({
      providers: [ListsStore, { provide: ApiClient, useValue: api }],
    });
    signIn();
    const store = TestBed.inject(ListsStore);
    store.load();
    return store;
  }

  const names = (lists: List[] | null) => lists!.map((l) => l.name);

  it('only fetches the arrangement of the lists screen when asked, and keeps what is saved', () => {
    const store = setup([films, shows, shop]);
    expect(store.layout()).toBeNull();
    store.loadLayout();
    expect(store.layout()).toEqual([{ id: shows.id, w: 2, h: 1 }]);

    const next = [{ id: films.id, w: 1 as const, h: 2 as const }];
    store.saveLayout(next);
    expect(store.layout()).toEqual(next);
    expect(layouts).toEqual([{ tiles: next }]);
  });

  it('loads the lists with the most recently edited first', () => {
    const store = setup([films, shows, shop]);
    expect(names(store.lists())).toEqual(['Series', 'Compras', 'Películas']);
  });

  it('a list that is saved becomes the most recently edited', () => {
    const store = setup([films, shows, shop]);
    store.update(films, { name: 'Cine' }).subscribe();
    expect(names(store.lists())).toEqual(['Cine', 'Series', 'Compras']);
    expect(patches).toEqual([{ id: films.id, input: { name: 'Cine' } }]);
  });

  it('a new list goes first', () => {
    const store = setup([films, shows]);
    store.create({ name: 'Nueva', kind: 'free', fieldDefs: [] }).subscribe();
    expect(names(store.lists())).toEqual(['Nueva', 'Series', 'Películas']);
  });

  it('archive takes the list out of the active ones and into the archived view when loaded', () => {
    const store = setup([films, shows], [old]);
    store.loadArchived();
    store.archive(shows).subscribe();
    expect(names(store.lists())).toEqual(['Películas']);
    expect(names(store.archived())).toEqual(['Series', 'Antigua']);
    expect(patches).toEqual([{ id: shows.id, input: { archived: true } }]);
  });

  it('archive before the archived view was loaded leaves it unloaded', () => {
    const store = setup([films, shows]);
    store.archive(shows).subscribe();
    expect(store.archived()).toBeNull();
  });

  it('unarchive brings the list back as the most recently edited', () => {
    const store = setup([films, shows], [old]);
    store.loadArchived();
    store.unarchive(old).subscribe();
    expect(names(store.lists())).toEqual(['Antigua', 'Series', 'Películas']);
    expect(store.archived()).toEqual([]);
    expect(patches).toEqual([{ id: old.id, input: { archived: false } }]);
  });

  it('remove deletes an active or an archived list and forgets its count', () => {
    const store = setup([films, shows], [old]);
    store.loadArchived();
    store.loadCounts();
    expect(store.counts()[shows.id]).toBe(2);

    store.remove(shows).subscribe();
    store.remove(old).subscribe();
    expect(deleted).toEqual([shows.id, old.id]);
    expect(names(store.lists())).toEqual(['Películas']);
    expect(store.archived()).toEqual([]);
    expect(store.counts()[shows.id]).toBeUndefined();
    expect(store.items()[shows.id]).toBeUndefined();
  });

  it('keeps the items of each list for the previews, next to the counts', () => {
    const store = setup([films, shows]);
    store.loadCounts();
    expect(store.items()[shows.id]).toHaveLength(2);
    expect(store.items()[shows.id]).toHaveLength(store.counts()[shows.id]!);
  });

  it('counts include the archived lists once they are loaded', () => {
    const store = setup([films], [old]);
    store.loadArchived();
    store.loadCounts();
    expect(Object.keys(store.counts()).sort()).toEqual([films.id, old.id].sort());
  });
});
