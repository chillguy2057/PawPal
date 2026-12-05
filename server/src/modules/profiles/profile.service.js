import { AppError, notFound, unwrap } from '../../lib/errors.js';

const PROFILE_COLUMNS = 'id, first_name, last_name, role, created_at';
// Includes the exact position: only ever returned to the provider themselves.
const OWN_PROVIDER_COLUMNS =
  'user_id, bio, latitude, longitude, location_label, service_radius_km, reliability_score, created_at, updated_at';
const OPEN_STATUSES = ['pending', 'confirmed', 'in_progress'];

// db    — the caller's RLS-scoped client
// admin — service role; used only to read the caller's OWN exact position,
//         which clients are not allowed to select
// anon  — public data
export function createProfileService({ admin, anon }) {
  async function ownProviderProfile(userId) {
    return unwrap(
      await admin.from('provider_profiles').select(OWN_PROVIDER_COLUMNS).eq('user_id', userId).maybeSingle(),
    );
  }

  async function getMe(db, user) {
    const profile = unwrap(await db.from('profiles').select(PROFILE_COLUMNS).eq('id', user.id).maybeSingle());
    if (!profile) throw notFound('Profile not found');
    return { ...profile, email: user.email, provider_profile: await ownProviderProfile(user.id) };
  }

  async function updateMe(db, user, patch) {
    // A provider profile only makes sense for caretakers; make the user
    // remove it deliberately instead of silently orphaning it.
    if (patch.role === 'owner') {
      const existing = unwrap(
        await db.from('provider_profiles').select('user_id').eq('user_id', user.id).maybeSingle(),
      );
      if (existing) {
        throw new AppError(
          409,
          'provider_profile_exists',
          'Delete your provider profile before switching to the owner role',
        );
      }
    }

    const updated = unwrap(await db.from('profiles').update(patch).eq('id', user.id).select('id').maybeSingle());
    if (!updated) throw notFound('Profile not found');
    return getMe(db, user);
  }

  // Create or replace the caller's provider profile.
  async function saveProviderProfile(db, user, input) {
    const profile = unwrap(await db.from('profiles').select('role').eq('id', user.id).maybeSingle());
    if (!profile) throw notFound('Profile not found');
    if (profile.role === 'owner') {
      throw new AppError(
        403,
        'caretaker_role_required',
        'Switch your role to caretaker or both before creating a provider profile',
      );
    }

    const existing = unwrap(
      await db.from('provider_profiles').select('user_id').eq('user_id', user.id).maybeSingle(),
    );
    if (existing) {
      unwrap(await db.from('provider_profiles').update(input).eq('user_id', user.id));
    } else {
      unwrap(await db.from('provider_profiles').insert({ user_id: user.id, ...input }));
    }
    return { created: !existing, provider_profile: await ownProviderProfile(user.id) };
  }

  // Removing the profile hides the provider from search and booking. Their
  // services are deactivated first so a failure half-way leaves them hidden,
  // never visible without a profile.
  async function deleteProviderProfile(db, user) {
    const open = unwrap(
      await db.from('bookings').select('id').eq('provider_id', user.id).in('status', OPEN_STATUSES).limit(1),
    );
    if (open.length > 0) {
      throw new AppError(409, 'open_bookings', 'Finish or cancel your open bookings first');
    }
    unwrap(await db.from('services').update({ is_active: false }).eq('provider_id', user.id));
    unwrap(await db.from('provider_profiles').delete().eq('user_id', user.id));
  }

  async function getPublicProvider(providerId) {
    const card = unwrap(await anon.rpc('public_provider', { p_id: providerId }));
    if (!card) throw notFound('Provider not found');
    return card;
  }

  return { getMe, updateMe, saveProviderProfile, deleteProviderProfile, getPublicProvider };
}
