import { supabase } from "@/integrations/supabase/client";
import { getPaddleEnvironment } from "@/lib/paddle";

/**
 * Verifica se o usuário tem acesso à área (`adulto` ou `infantil`) via:
 * 1) RPC `has_plan_access` (admin + assinaturas Paddle)
 * 2) Role manual `premium` (ou `admin`) em `user_roles` liberada pelo Admin.
 */
export async function checkClientPlanAccess(
  userId: string,
  plan: "adulto" | "infantil",
): Promise<boolean> {
  const { data: hasAccess } = await supabase.rpc("has_plan_access", {
    _user_id: userId,
    _plan: plan,
    _check_env: getPaddleEnvironment(),
  });
  if (hasAccess === true) return true;

  const { data: roles, error } = await supabase
    .from("user_roles")
    .select("role, expires_at")
    .eq("user_id", userId)
    .in("role", ["admin", "premium"]);

  if (error || !roles?.length) return false;

  const now = Date.now();
  return roles.some((r) => {
    if (r.role === "admin") return true;
    if (r.role !== "premium") return false;
    return !r.expires_at || new Date(r.expires_at).getTime() > now;
  });
}

