import { createClient } from '@supabase/supabase-js';

const supabaseUrl = __SUPABASE_URL__;
const supabaseAnonKey = __SUPABASE_ANON_KEY__;

if (!supabaseUrl || !supabaseAnonKey || supabaseUrl === 'your_supabase_url') {
    console.warn('Supabase credentials are not set in .env.example. Please check your configuration.');
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
