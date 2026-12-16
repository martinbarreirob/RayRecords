import type { Plan, PlanData, PlannerReservation, Reservation } from '@rayrecords/shared';
import type { ReservationDoc, RestaurantPlanDoc } from '../../db/documents';

export function toPlan(doc: RestaurantPlanDoc): Plan {
  return {
    id: doc._id.toHexString(),
    name: doc.name,
    isDefault: doc.isDefault,
    widthM: doc.widthM,
    depthM: doc.depthM,
    chairsInventory: doc.chairsInventory,
    zones: doc.zones,
    obstacles: doc.obstacles,
    tables: doc.tables,
    combos: doc.combos,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** The content of a plan, what the pure logic works on. */
export function planData(doc: RestaurantPlanDoc | Plan): PlanData {
  return {
    name: doc.name,
    widthM: doc.widthM,
    depthM: doc.depthM,
    chairsInventory: doc.chairsInventory,
    zones: doc.zones,
    obstacles: doc.obstacles,
    tables: doc.tables,
    combos: doc.combos,
  };
}

export function toReservation(doc: ReservationDoc): Reservation {
  return {
    id: doc._id.toHexString(),
    date: doc.date,
    time: doc.time,
    serviceId: doc.serviceId,
    partySize: doc.partySize,
    durationMinutes: doc.durationMinutes,
    name: doc.name,
    ...(doc.phone && { phone: doc.phone }),
    ...(doc.email && { email: doc.email }),
    ...(doc.notes && { notes: doc.notes }),
    needs: doc.needs,
    ...(doc.zoneId && { zoneId: doc.zoneId }),
    status: doc.status,
    source: doc.source,
    tableIds: doc.tableIds,
    locked: doc.locked,
    ...(doc.previousStatus && { previousStatus: doc.previousStatus }),
    ...(doc.statusChangedAt && { statusChangedAt: doc.statusChangedAt.toISOString() }),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    ...(doc.seatedAt && { seatedAt: doc.seatedAt.toISOString() }),
    ...(doc.finishedAt && { finishedAt: doc.finishedAt.toISOString() }),
  };
}

/** What the planner needs of a reservation. */
export function toPlanner(doc: ReservationDoc): PlannerReservation {
  return {
    id: doc._id.toHexString(),
    time: doc.time,
    partySize: doc.partySize,
    durationMinutes: doc.durationMinutes,
    status: doc.status,
    tableIds: doc.tableIds,
    locked: doc.locked,
    needs: { accessible: doc.needs.accessible, vip: doc.needs.vip },
    zoneId: doc.zoneId ?? null,
  };
}
