import { describe, it, expect } from 'vitest';
import { validateBooking, isValid } from '../js/validate.js';

const NOW = new Date('2026-12-03T09:00:00Z');

/** Availability window the booking must sit inside. */
const availability = {
  id: 'slot-1',
  start_time: '2026-12-04T08:00:00Z',
  end_time: '2026-12-04T18:00:00Z',
};

const validBooking = {
  service_id: 'svc-1',
  pet_ids: ['pet-1'],
  start_time: '2026-12-04T10:00:00Z',
  end_time: '2026-12-04T12:00:00Z',
};

const check = (input, opts = {}) => validateBooking(input, { now: NOW, availability, ...opts });

describe('booking form — required fields', () => {
  it('accepts a fully valid booking', () => {
    expect(check(validBooking)).toEqual({});
    expect(isValid(check(validBooking))).toBe(true);
  });

  it('requires a service', () => {
    expect(check({ ...validBooking, service_id: '' })).toHaveProperty('service_id');
  });

  it('requires start and end times', () => {
    expect(check({ ...validBooking, start_time: '' })).toHaveProperty('start_time');
    expect(check({ ...validBooking, end_time: '' })).toHaveProperty('end_time');
  });

  it('rejects an unparseable date', () => {
    expect(check({ ...validBooking, start_time: 'not-a-date' })).toHaveProperty('start_time');
  });
});

describe('booking form — at least one pet selected', () => {
  it('rejects no pets', () => {
    expect(check({ ...validBooking, pet_ids: [] })).toHaveProperty('pet_ids');
  });

  it('rejects a missing pet_ids field', () => {
    const { pet_ids, ...withoutPets } = validBooking;
    expect(check(withoutPets)).toHaveProperty('pet_ids');
  });

  it('ignores blank entries in the list', () => {
    expect(check({ ...validBooking, pet_ids: ['', '  ', null] })).toHaveProperty('pet_ids');
  });

  it('accepts one pet', () => {
    expect(check({ ...validBooking, pet_ids: ['pet-1'] })).toEqual({});
  });

  it('accepts several pets', () => {
    expect(check({ ...validBooking, pet_ids: ['pet-1', 'pet-2', 'pet-3'] })).toEqual({});
  });
});

describe('booking form — date and time ranges', () => {
  it('rejects an end time equal to the start time', () => {
    const errors = check({ ...validBooking, end_time: validBooking.start_time });
    expect(errors).toHaveProperty('end_time');
  });

  it('rejects an end time before the start time', () => {
    const errors = check({ ...validBooking, end_time: '2026-12-04T09:00:00Z' });
    expect(errors).toHaveProperty('end_time');
  });

  it('rejects a start time in the past', () => {
    const errors = check({
      ...validBooking,
      start_time: '2026-12-02T10:00:00Z',
      end_time: '2026-12-02T12:00:00Z',
    });
    expect(errors).toHaveProperty('start_time');
  });

  it('rejects a start time equal to now', () => {
    expect(check({ ...validBooking, start_time: NOW.toISOString(), end_time: '2026-12-04T12:00:00Z' }))
      .toHaveProperty('start_time');
  });

  it('accepts a spanning-midnight range inside the window', () => {
    const overnight = { start_time: '2026-12-04T16:00:00Z', end_time: '2026-12-04T17:59:00Z' };
    expect(check({ ...validBooking, ...overnight })).toEqual({});
  });

  it('rejects a range starting before the availability window', () => {
    const errors = check({ ...validBooking, start_time: '2026-12-04T07:00:00Z' });
    expect(errors).toHaveProperty('start_time');
  });

  it('rejects a range ending after the availability window', () => {
    const errors = check({ ...validBooking, end_time: '2026-12-04T19:00:00Z' });
    expect(errors).toHaveProperty('start_time');
  });

  it('accepts a range exactly matching the window boundaries', () => {
    expect(
      check({ ...validBooking, start_time: availability.start_time, end_time: availability.end_time })
    ).toEqual({});
  });

  it('skips the availability check when no window is supplied', () => {
    expect(check({ ...validBooking, start_time: '2026-12-04T03:00:00Z' }, { availability: null })).toEqual({});
  });

  it('reports pets and times together when both fail', () => {
    const errors = check({ ...validBooking, pet_ids: [], start_time: '2026-12-04T20:00:00Z' });
    expect(errors).toHaveProperty('pet_ids');
    expect(errors).toHaveProperty('start_time');
  });
});
