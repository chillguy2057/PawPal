import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';

// The booking lifecycle. Pure: decides whether an action is allowed and what
// to write, given the current booking, who is acting and the current time.
//
//   pending ──confirm──▶ confirmed ──start──▶ in_progress ──complete──▶ completed
//      │                    │  └───────────────complete──────────────────▲
//      ├──reject──▶ rejected│
//      ├──cancel──▶ cancelled ◀──cancel──┘
//      └──(start time passes, job)──▶ expired
//
// "start" is optional: a quick walk can go straight from confirmed to
// completed once its start time has passed.
export const ACTIONS = {
  confirm: { from: ['pending'], to: 'confirmed', by: 'provider' },
  reject: { from: ['pending'], to: 'rejected', by: 'provider' },
  start: { from: ['confirmed'], to: 'in_progress', by: 'provider' },
  complete: { from: ['confirmed', 'in_progress'], to: 'completed', by: 'provider' },
  cancel: { from: ['pending', 'confirmed'], to: 'cancelled', by: 'either' },
};

export const START_EARLY_MINUTES = 30;

export function roleOf(booking, userId) {
  if (userId === booking.provider_id) return 'provider';
  if (userId === booking.owner_id) return 'owner';
  return null;
}

export function planTransition({ booking, action, actorId, now = new Date(), reason = null }) {
  const rule = ACTIONS[action];
  if (!rule) throw badRequest(`Unknown action "${action}"`);

  const role = roleOf(booking, actorId);
  if (!role) throw notFound('Booking not found');
  if (rule.by !== 'either' && rule.by !== role) {
    throw forbidden(`Only the ${rule.by} can ${action} this booking`);
  }
  if (!rule.from.includes(booking.status)) {
    throw conflict(`Cannot ${action} a booking that is ${booking.status}`);
  }

  const start = new Date(booking.start_time);
  const ts = now.toISOString();
  const patch = { status: rule.to };

  switch (action) {
    case 'confirm':
      if (now >= start) throw conflict('The booking start time has already passed');
      patch.responded_at = ts;
      patch.confirmed_at = ts;
      break;
    case 'reject':
      patch.responded_at = ts;
      patch.cancel_reason = reason;
      break;
    case 'start':
      if (now.getTime() < start.getTime() - START_EARLY_MINUTES * 60e3) {
        throw conflict(`A booking can be started at most ${START_EARLY_MINUTES} minutes early`);
      }
      patch.started_at = ts;
      break;
    case 'complete':
      if (now < start) throw conflict('A booking cannot be completed before it starts');
      patch.completed_at = ts;
      break;
    case 'cancel':
      patch.cancelled_at = ts;
      patch.cancelled_by = actorId;
      patch.cancel_reason = reason;
      // A provider cancelling a pending request is answering it.
      if (role === 'provider' && booking.status === 'pending') patch.responded_at = ts;
      break;
  }

  return { from: booking.status, patch, role };
}
