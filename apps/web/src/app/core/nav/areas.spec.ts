import { SERVICE_IDS, type ServiceId } from '@rayrecords/shared';
import {
  AREAS,
  areaById,
  areaOf,
  canVisit,
  firstAllowedUrl,
  navDirection,
  sectionOf,
  visibleAreas,
} from './areas';

const admin = { role: 'admin' as const, services: [...SERVICE_IDS] };
const user = (...services: ServiceId[]) => ({ role: 'user' as const, services });

describe('sectionOf', () => {
  it('finds the section, including its sub-pages and ignoring the query', () => {
    expect(sectionOf('/listas')?.label).toBe('Listas');
    expect(sectionOf('/listas/compras?vista=tabla')?.url).toBe('/listas');
    expect(sectionOf('/gestion/stock')?.label).toBe('Stock');
  });

  it('returns nothing for an address that is not a section', () => {
    expect(sectionOf('/')).toBeUndefined();
    expect(sectionOf('/listas-viejas')).toBeUndefined();
    expect(sectionOf('/gestion')).toBeUndefined();
  });
});

describe('areaOf', () => {
  it('everything under /gestion is management', () => {
    expect(areaOf('/gestion')).toBe('gestion');
    expect(areaOf('/gestion/stock')).toBe('gestion');
    expect(areaOf('/gestion/stock?q=cable#top')).toBe('gestion');
  });

  it('the other sections, the root and the unknown are personal', () => {
    expect(areaOf('/notas')).toBe('personal');
    expect(areaOf('/listas/compras')).toBe('personal');
    expect(areaOf('/')).toBe('personal');
    expect(areaOf('/login')).toBe('personal');
  });

  it('a section that only starts with the word is not management', () => {
    expect(areaOf('/gestions')).toBe('personal');
  });
});

describe('AREAS', () => {
  it('each area home is one of its own sections', () => {
    for (const area of AREAS) {
      expect(area.sections.map((s) => s.url)).toContain(area.home);
    }
  });

  it('every section address belongs to the area that lists it', () => {
    for (const area of AREAS) {
      for (const section of area.sections) expect(areaOf(section.url)).toBe(area.id);
    }
  });

  it('areaById finds the area', () => {
    expect(areaById('gestion').label).toBe('Gestión');
  });
});

describe('navDirection', () => {
  it('goes forward or back along the tabs of the same area', () => {
    expect(navDirection('/notas', '/listas')).toBe('forward');
    expect(navDirection('/gastos', '/calendario')).toBe('back');
    expect(navDirection('/gestion/dashboard', '/gestion/tickets')).toBe('forward');
    expect(navDirection('/gestion/ventas', '/gestion/stock')).toBe('back');
  });

  it('just fades between areas, within one section and for unknown addresses', () => {
    expect(navDirection('/notas', '/gestion/dashboard')).toBe('fade');
    expect(navDirection('/gestion/stock', '/gastos')).toBe('fade');
    expect(navDirection('/listas', '/listas/compras')).toBe('fade');
    expect(navDirection('/', '/notas')).toBe('fade');
    expect(navDirection('/login', '/notas')).toBe('fade');
  });
});

describe('areaOf (administration)', () => {
  it('everything under /admin is the administration; the own account is personal', () => {
    expect(areaOf('/admin/usuarios')).toBe('admin');
    expect(areaOf('/admin/usuarios/abc?x=1')).toBe('admin');
    expect(areaOf('/administrar')).toBe('personal');
    expect(areaOf('/cuenta')).toBe('personal');
  });
});

describe('visibleAreas', () => {
  const ids = (areas: ReturnType<typeof visibleAreas>) => areas.map((area) => area.id);
  const urls = (areas: ReturnType<typeof visibleAreas>, id: string) =>
    areas.find((area) => area.id === id)?.sections.map((section) => section.url);

  it('an admin sees the three areas with every section', () => {
    const areas = visibleAreas(admin);
    expect(ids(areas)).toEqual(['personal', 'gestion', 'admin']);
    expect(urls(areas, 'personal')).toEqual(['/notas', '/listas', '/calendario', '/gastos']);
    expect(urls(areas, 'admin')).toEqual(['/admin/usuarios', '/admin/actividad']);
  });

  it('a user with every service never sees the administration', () => {
    expect(ids(visibleAreas(user(...SERVICE_IDS)))).toEqual(['personal', 'gestion']);
  });

  it('the personal service opens the whole personal area, and only it', () => {
    const areas = visibleAreas(user('personal'));
    expect(ids(areas)).toEqual(['personal']);
    expect(urls(areas, 'personal')).toEqual(['/notas', '/listas', '/calendario', '/gastos']);
    expect(areas[0]?.home).toBe('/notas');
  });

  it('an area whose access the user lacks is hidden', () => {
    const areas = visibleAreas(user('management'));
    expect(ids(areas)).toEqual(['gestion']);
    expect(areas[0]?.home).toBe('/gestion/dashboard');
  });

  it('no user or no service: nothing', () => {
    expect(visibleAreas(null)).toEqual([]);
    expect(visibleAreas(user())).toEqual([]);
  });

  it('does not change the full list of areas', () => {
    visibleAreas(user('management'));
    expect(areaById('personal').sections).toHaveLength(4);
  });
});

describe('firstAllowedUrl', () => {
  it('is the first section in bar order', () => {
    expect(firstAllowedUrl(admin)).toBe('/notas');
    expect(firstAllowedUrl(user('management', 'personal'))).toBe('/notas');
    expect(firstAllowedUrl(user('management'))).toBe('/gestion/dashboard');
  });

  it('without any section, the own account', () => {
    expect(firstAllowedUrl(user())).toBe('/cuenta');
    expect(firstAllowedUrl(null)).toBe('/cuenta');
  });
});

describe('canVisit', () => {
  it('each section needs its service, sub-pages included', () => {
    const ana = user('personal');
    for (const url of ['/notas', '/listas/compras', '/calendario', '/gastos/cuentas']) {
      expect(canVisit(ana, url), url).toBe(true);
    }
    expect(canVisit(ana, '/gestion/stock')).toBe(false);
    const luis = user('management');
    expect(canVisit(luis, '/notas')).toBe(false);
    expect(canVisit(luis, '/gastos/cuentas')).toBe(false);
  });

  it('management screens outside the bar need management too', () => {
    expect(canVisit(user('personal'), '/gestion/tickets/formato')).toBe(false);
    expect(canVisit(user('management'), '/gestion/caja/exportar')).toBe(true);
  });

  it('the administration is for admins only', () => {
    expect(canVisit(user(...SERVICE_IDS), '/admin/usuarios/abc')).toBe(false);
    expect(canVisit(admin, '/admin/actividad')).toBe(true);
  });

  it('the root, the own account and public pages are open to everyone', () => {
    for (const url of ['/', '/cuenta', '/cuenta/contrasena', '/restablecer?token=x', '/login']) {
      expect(canVisit(user(), url)).toBe(true);
    }
  });
});
