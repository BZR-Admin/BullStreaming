import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://tsjooishylasseijkard.supabase.co";
const SUPABASE_KEY = "sb_publishable_i4drihcN_x3GTKpm3Ayptg_Pp3LzWPf";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,    // guarda la sesión en localStorage
    autoRefreshToken: true   // la renueva automáticamente
  }
});
