import type { AuditAction, AuditDetails } from '@rayrecords/shared';
import type { FastifyRequest } from 'fastify';
import { ObjectId } from 'mongodb';
import type { Collections } from '../../db/client';
import type { AuditEventDoc } from '../../db/documents';

export interface AuditParty {
  id: ObjectId | string;
  username?: string;
}

/** The actor or target of an event for an account document. */
export function auditParty(doc: { _id: ObjectId; username: string }): AuditParty {
  return { id: doc._id, username: doc.username };
}

export interface AuditEntry {
  action: AuditAction;
  /**
   * Who did it; defaults to the signed-in user of the request, or to the admin when they are
   * viewing the app as that user.
   */
  actor?: AuditParty;
  /** Whom it was done to, when it is about an account. */
  target?: AuditParty;
  /** Names of changed fields, reasons: never passwords, tokens or hashes. */
  details?: AuditDetails;
}

const toId = (id: ObjectId | string) => (typeof id === 'string' ? new ObjectId(id) : id);

/**
 * The document for `entry`, with the IP and browser of `request` when there is one. Its `_id` carries
 * the time of `now`, so the log can be paged and sorted by `_id` alone (ids of one process also
 * grow within a second).
 */
export function auditEvent(
  entry: AuditEntry,
  request?: FastifyRequest,
  now = new Date(),
): AuditEventDoc {
  const viewer = request?.impersonation?.admin;
  const actor = entry.actor ?? (viewer ? auditParty(viewer) : (request?.user ?? undefined));
  const userAgent = request?.headers['user-agent'];
  return {
    _id: new ObjectId(ObjectId.generate(Math.floor(now.getTime() / 1000))),
    at: now,
    action: entry.action,
    ...(actor && { actorId: toId(actor.id) }),
    ...(actor?.username !== undefined && { actorUsername: actor.username }),
    ...(entry.target && { targetId: toId(entry.target.id) }),
    ...(entry.target?.username !== undefined && { targetUsername: entry.target.username }),
    ...(request && { ip: request.ip }),
    ...(userAgent && { userAgent: userAgent.slice(0, 200) }),
    ...(entry.details && Object.keys(entry.details).length > 0 && { details: entry.details }),
  };
}

/**
 * Writes an audit event. A failure to write it is logged rather than thrown: losing one entry is
 * better than refusing a login or a change that already happened.
 */
export async function recordAudit(
  c: Collections,
  entry: AuditEntry,
  request?: FastifyRequest,
): Promise<void> {
  await recordAudits(c, [entry], request);
}

/** Several events of one request in a single write, in order; like `recordAudit`, never throws. */
export async function recordAudits(
  c: Collections,
  entries: readonly AuditEntry[],
  request?: FastifyRequest,
): Promise<void> {
  if (entries.length === 0) return;
  try {
    const now = new Date();
    await c.auditEvents.insertMany(entries.map((entry) => auditEvent(entry, request, now)));
  } catch (error) {
    request?.log.error(
      { err: error, actions: entries.map((entry) => entry.action) },
      'Could not write the audit events',
    );
  }
}
