
// Versão fixa: atualizar manualmente e testar antes de trocar
import { createClient } from
    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm";

const SUPABASE_URL = "https://zajirlfgrmrkvlquyhxt.supabase.co";
const SUPABASE_KEY = "sb_publishable_IFcnFNWn-HEdGF5Cu9lmTA_pY8ZZpV5";

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_KEY,
    {
        auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
            storageKey: "smartcondo-auth"
        }
    }
);
