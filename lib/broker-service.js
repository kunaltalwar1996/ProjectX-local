import { supabase } from './supabase.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function readWithRetry(read, label) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await read();
      if (!result.error) return result.data;
      lastError = result.error;
    } catch (error) {
      lastError = error;
    }
    if (attempt === 0) await pause(350);
  }
  console.warn(`${label} request failed after retry:`, lastError);
  throw lastError || new Error(`${label} request failed.`);
}

export const CANONICAL_AREAS = [
  'Gurugram',
  'Faridabad',
  'Mumbai',
  'Noida',
  'Ghaziabad',
  'Delhi'
];

export const PROPERTY_TYPE_OPTIONS = [
  'Apartment/ High Rise',
  'Builder Floor/ Low Rise',
  'Bungalow/ Villa',
  'Office/Commercial'
];

export function normalizePropertyType(type) {
  if (!type) return '';
  const cleaned = String(type).trim().toLowerCase().replace(/\s*\/\s*/g, '/');
  const mapping = {
    'apartment/high rise': 'Apartment/ High Rise',
    'apartment': 'Apartment/ High Rise',
    'builder floor/low rise': 'Builder Floor/ Low Rise',
    'builder floor': 'Builder Floor/ Low Rise',
    'bungalow/villa': 'Bungalow/ Villa',
    'villa': 'Bungalow/ Villa',
    'bungalow': 'Bungalow/ Villa',
    'office/commercial': 'Office/Commercial',
    'commercial': 'Office/Commercial'
  };
  return mapping[cleaned] || type;
}

/**
 * Checks public verification status of a broker using the safe public RPC contract.
 * Fails closed to false if the RPC is not deployed or returns an error.
 */
export async function getPublicBrokerVerificationStatus(brokerId) {
  if (!brokerId) return false;
  try {
    const { data, error } = await supabase.rpc('get_public_broker_verification_status', {
      p_broker_id: brokerId
    });
    if (error) {
      return false;
    }
    const row = Array.isArray(data) ? data[0] : data;
    return Boolean(row === true || (row && row.is_verified === true));
  } catch (err) {
    return false;
  }
}

/** Fetch brokers and metrics through the public RPC, which can see all counted statuses safely. */
export async function fetchTopBrokers({ area = 'all', propertyType = 'all', minRating = 'all' } = {}) {
  let data;
  try {
    data = await readWithRetry(() => supabase.rpc('get_public_top_brokers', {
      p_areas: area && area !== 'all' ? [area] : null,
      p_property_type: propertyType && propertyType !== 'all' ? propertyType : null,
      p_min_rating: minRating && minRating !== 'all' ? Number(minRating) : null
    }), 'Top Brokers');
  } catch (error) {
    throw new Error('Broker directory data is unavailable. Apply the Top Brokers database migration and try again.');
  }

  return (Array.isArray(data) ? data : []).map(item => ({
    id: item.broker_id,
    full_name: item.full_name || 'ProjectX Broker',
    avatar_url: item.avatar_url || '',
    agency_name: item.agency_name || '',
    years_experience: item.years_experience ?? null,
    areas_of_operation: Array.isArray(item.areas_of_operation) ? item.areas_of_operation : [],
    active_listing_count: Number(item.active_listing_count || 0),
    total_listing_count: Number(item.total_listing_count || 0),
    rating: item.average_rating == null ? null : Number(item.average_rating),
    rating_count: Number(item.rating_count || 0),
    is_verified: Boolean(item.is_verified)
  }));
}

export async function fetchTopBrokerPropertyTypes() {
  let data;
  try {
    data = await readWithRetry(() => supabase.rpc('get_public_broker_property_types'), 'Broker property types');
  } catch {
    throw new Error('Property type options are unavailable. Apply the Top Brokers database migration and try again.');
  }
  return [...new Set((data || []).map(row => String(row.property_type || '').trim()).filter(Boolean))];
}

export function sortBrokers(brokers) {
  return [...brokers].sort((a, b) => {
    // 1. Active listing count DESC
    if (b.active_listing_count !== a.active_listing_count) {
      return b.active_listing_count - a.active_listing_count;
    }

    // 2. Broker rating DESC, NULL ratings last
    const aHasRating = a.rating !== null && a.rating !== undefined;
    const bHasRating = b.rating !== null && b.rating !== undefined;
    if (aHasRating && !bHasRating) return -1;
    if (!aHasRating && bHasRating) return 1;
    if (aHasRating && bHasRating && b.rating !== a.rating) {
      return b.rating - a.rating;
    }

    // 3. Rating count DESC
    if ((b.rating_count || 0) !== (a.rating_count || 0)) {
      return (b.rating_count || 0) - (a.rating_count || 0);
    }

    // 4. Total listing count DESC
    if (b.total_listing_count !== a.total_listing_count) {
      return b.total_listing_count - a.total_listing_count;
    }

    // 5. Broker name ASC
    return (a.full_name || '').localeCompare(b.full_name || '', undefined, { sensitivity: 'base' });
  });
}

/**
 * Filter brokers based on Area, Property Type, and Rating
 */
export function filterBrokers(brokers, { area = '', propertyType = '', minRating = '' } = {}) {
  return brokers.filter(broker => {
    // Area / City filter
    if (area && area !== 'all') {
      const hasArea = Array.isArray(broker.areas_of_operation) &&
        broker.areas_of_operation.some(a => a.toLowerCase() === area.toLowerCase());
      if (!hasArea) return false;
    }

    // Property type filter
    if (propertyType && propertyType !== 'all') {
      const normSelected = normalizePropertyType(propertyType);
      const hasType = broker.active_property_types &&
        broker.active_property_types.has(normSelected);
      if (!hasType) return false;
    }

    // Rating filter
    if (minRating && minRating !== 'all') {
      const threshold = parseFloat(minRating);
      if (!isNaN(threshold)) {
        if (broker.rating === null || broker.rating === undefined || broker.rating < threshold) {
          return false;
        }
      }
    }

    return true;
  });
}

/**
 * Load public broker profile details and active public listings
 */
export async function fetchPublicBrokerProfile(brokerId) {
  if (!brokerId) throw new Error('Broker ID is required.');

  const activeListingsRequest = readWithRetry(() => supabase
    .from('listings')
    .select('*')
    .eq('broker_id', brokerId)
    .eq('status', 'Active')
    .order('created_at', { ascending: false }), 'Broker active listings')
    .catch(error => {
      console.warn('Error loading active broker listings:', error);
      return [];
    });

  // Try get_public_broker_profile RPC first if available
  let profile = null;
  try {
    const rpcProfile = await readWithRetry(() => supabase.rpc('get_public_broker_profile', {
      p_broker_id: brokerId
    }), 'Broker profile');
    if (rpcProfile) {
      const row = Array.isArray(rpcProfile) ? rpcProfile[0] : rpcProfile;
      if (row) {
        profile = {
          id: row.broker_id,
          full_name: row.full_name || 'ProjectX Broker',
          avatar_url: row.avatar_url || '',
          agency_name: row.agency_name || '',
          years_experience: row.years_experience ?? null,
          areas_of_operation: Array.isArray(row.areas_of_operation) ? row.areas_of_operation : [],
          rating: row.average_rating == null ? null : Number(row.average_rating),
          rating_count: Number(row.rating_count || 0),
          is_verified: Boolean(row.is_verified),
          active_listing_count: Number(row.active_listing_count || 0),
          total_listing_count: Number(row.total_listing_count || 0)
        };
      }
    }
  } catch (err) {
    // Fall back to individual lookups
  }

  if (!profile) {
    let broker = null;
    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('get_public_broker_identity', {
        p_broker_id: brokerId
      });
      if (!rpcErr && rpcData) {
        broker = Array.isArray(rpcData) ? rpcData[0] : rpcData;
      } else {
        const { data: profileData, error: profileErr } = await supabase
          .from('profiles')
          .select('id, full_name, avatar_url, role')
          .eq('id', brokerId)
          .maybeSingle();
        if (!profileErr && profileData) {
          broker = profileData;
        }
      }
    } catch (err) {
      console.warn('Error loading public broker identity:', err);
    }

    if (!broker) {
      throw new Error('Broker profile not found.');
    }

    let details = {};
    try {
      const { data: profData } = await supabase
        .from('broker_public_details')
        .select('agency_name, years_experience, areas_of_operation')
        .eq('broker_id', brokerId)
        .maybeSingle();
      if (profData) details = profData;
    } catch (err) {
      console.warn('Error loading broker_public_details:', err);
    }

    const isVerified = await getPublicBrokerVerificationStatus(brokerId);

    profile = {
      id: broker.id,
      full_name: broker.full_name || 'ProjectX Broker',
      avatar_url: broker.avatar_url || '',
      agency_name: details.agency_name || '',
      years_experience: details.years_experience ?? null,
      areas_of_operation: Array.isArray(details.areas_of_operation) ? details.areas_of_operation : [],
      rating: null,
      rating_count: 0,
      is_verified: isVerified,
      active_listing_count: null,
      total_listing_count: null
    };
  }

  if (profile.active_listing_count == null || profile.total_listing_count == null) {
    try {
      const publicDirectory = await fetchTopBrokers();
      const directoryRecord = publicDirectory.find(item => item.id === brokerId);
      profile.active_listing_count = directoryRecord?.active_listing_count ?? 0;
      profile.total_listing_count = directoryRecord?.total_listing_count ?? 0;
    } catch (err) {
      console.warn('Could not load broker listing totals:', err);
      profile.active_listing_count = 0;
      profile.total_listing_count = 0;
    }
  }

  const activeListings = await activeListingsRequest;
  profile.active_listings = activeListings;
  return profile;
}

/**
 * Handle direct messaging click without bubbling to card navigation
 */
export async function startBrokerChat(brokerId, triggerBtn = null) {
  if (!brokerId) return;

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    if (window.navigateTo) {
      window.navigateTo('/login.html');
    } else {
      window.location.href = '/login.html';
    }
    return;
  }

  if (user.id === brokerId) {
    alert('You cannot start a chat with yourself.');
    return;
  }

  let originalText = '';
  if (triggerBtn) {
    originalText = triggerBtn.innerHTML;
    triggerBtn.disabled = true;
    triggerBtn.innerHTML = '<span class="material-symbols-outlined text-sm animate-spin">sync</span> Opening…';
  }

  try {
    const { data: conversationId, error } = await supabase.rpc('start_direct_broker_chat', {
      p_broker_id: brokerId
    });

    if (error || !conversationId) {
      const isMissing = /could not find the function|schema cache/i.test(error?.message || '');
      const msg = isMissing
        ? 'Direct messaging is not enabled on the server yet. Please check back soon.'
        : (error?.message || 'Unable to start chat.');
      alert(msg);
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.innerHTML = originalText;
      }
      return;
    }

    const destination = `/chats.html?conversation=${encodeURIComponent(conversationId)}`;
    if (window.navigateTo) {
      window.navigateTo(destination);
    } else {
      window.location.href = destination;
    }
  } catch (err) {
    console.error('Chat error:', err);
    alert('Unable to start chat. Please try again.');
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.innerHTML = originalText;
    }
  }
}
