import { SERVICE_IDS, isServiceId, normalizeServices, type ServiceId } from '@rayrecords/shared';

/** `--services personal,management` as service ids; throws on an unknown one or an empty list. */
export function parseServices(raw: string): ServiceId[] {
  const values = raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const unknown = values.filter((value) => !isServiceId(value));
  if (unknown.length > 0 || values.length === 0) {
    throw new Error(`Unknown services "${unknown.join(',')}": use ${SERVICE_IDS.join(', ')}`);
  }
  return normalizeServices(values);
}
