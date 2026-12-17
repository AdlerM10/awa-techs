import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { checkClientPlanAccess } from "@/lib/plan-access";

/**
 * Route guard for premium areas. Each plan only unlocks its own area:
 * an Infantil subscription never opens /adulto pages and vice versa.
 * Admins e usuários liberados manualmente (role 'premium') têm acesso.
 */
export async function requireArea(plan: "adulto" | "infantil") {
  if (import.meta.env.DEV) return;
  const { data } = await supabase.auth.getUser();
  // `reloadDocument` avoids a hydration mismatch: these routes are client-only,
  // so the server sent a placeholder for them — a client-side swap to another
  // page would not match that HTML.
  if (!data.user) throw redirect({ to: "/auth", reloadDocument: true });
  const hasAccess = await checkClientPlanAccess(data.user.id, plan);
  if (!hasAccess)
    throw redirect({
      to: "/planos",
      search: { need: plan } as any,
      reloadDocument: true,
    });
}

