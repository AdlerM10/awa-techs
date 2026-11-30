import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertAdmin(ctx: { supabase: any; userId: string }) {
  const { data } = await ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "admin" });
  if (!data) throw new Error("Acesso negado");
}

export const grantPremium = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { email: string; permanent?: boolean; months?: number }) => d)
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: userList, error: listErr } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
    if (listErr) throw listErr;
    const target = userList.users.find((u) => u.email?.toLowerCase() === data.email.toLowerCase());
    if (!target) throw new Error("Usuário não encontrado. Peça para essa pessoa criar conta primeiro.");

    const months = data.months ?? 1;
    const expiresAt = data.permanent
      ? null
      : new Date(Date.now() + months * 30 * 24 * 60 * 60 * 1000).toISOString();

    const { error } = await supabaseAdmin
      .from("user_roles")
      .upsert(
        { user_id: target.id, role: "premium", expires_at: expiresAt },
        { onConflict: "user_id,role" },
      );
    if (error) throw error;

    return {
      message: data.permanent
        ? `Premium permanente liberado para ${data.email}`
        : `Premium liberado para ${data.email} por ${months} mês(es)`,
    };
  });

export const revokePremium = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { userId: string }) => d)
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("user_roles")
      .delete()
      .eq("user_id", data.userId)
      .eq("role", "premium");
    if (error) throw error;
    return { ok: true };
  });

export const listPremiumUsers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: roles } = await supabaseAdmin.from("user_roles").select("user_id").eq("role", "premium");
    if (!roles?.length) return [];
    const ids = roles.map((r: any) => r.user_id);
    const { data: profiles } = await supabaseAdmin.from("profiles").select("id,name").in("id", ids);
    const { data: userList } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
    return ids.map((id: string) => {
      const u = userList?.users.find((x) => x.id === id);
      const p = profiles?.find((x: any) => x.id === id);
      return { user_id: id, email: u?.email ?? "", name: p?.name ?? "" };
    });
  });

export const listAllUsers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: userList } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
    const users = userList?.users ?? [];
    const ids = users.map((u) => u.id);
    const [{ data: roles }, { data: profiles }, { data: subs }] = await Promise.all([
      supabaseAdmin.from("user_roles").select("user_id,role,expires_at").in("user_id", ids),
      supabaseAdmin.from("profiles").select("id,name,photo_url").in("id", ids),
      supabaseAdmin
        .from("subscriptions")
        .select("user_id,status,environment,current_period_end")
        .in("user_id", ids),
    ]);
    return users
      .map((u) => {
        const userRoles = (roles ?? []).filter((r: any) => r.user_id === u.id);
        const roleNames = userRoles.map((r: any) => r.role);
        const premiumRole = userRoles.find((r: any) => r.role === "premium");
        const premiumExpires = premiumRole?.expires_at ?? null;
        const premiumActive =
          !!premiumRole && (!premiumExpires || new Date(premiumExpires) > new Date());
        const p = (profiles ?? []).find((x: any) => x.id === u.id);
        const sub = (subs ?? [])
          .filter((s: any) => s.user_id === u.id)
          .sort((a: any, b: any) => (b.current_period_end ?? "").localeCompare(a.current_period_end ?? ""))[0];
        return {
          user_id: u.id,
          email: u.email ?? "",
          name: p?.name ?? "",
          photo_url: p?.photo_url ?? null,
          created_at: u.created_at,
          last_sign_in_at: u.last_sign_in_at,
          is_admin: roleNames.includes("admin"),
          is_premium_manual: premiumActive,
          premium_expires_at: premiumExpires,
          premium_permanent: !!premiumRole && !premiumExpires,
          subscription: sub
            ? { status: sub.status, environment: sub.environment, current_period_end: sub.current_period_end }
            : null,
        };
      })
      .sort((a, b) => (b.last_sign_in_at ?? b.created_at).localeCompare(a.last_sign_in_at ?? a.created_at));
  });

// ============ ALLOWLIST (liberação de login) ============

export const listAllowlist = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("login_allowlist")
      .select("id,email,phone,note,plan,created_at")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return data ?? [];
  });

export const addAllowlist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { email?: string; phone?: string; note?: string; plan?: string }) => d)
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    // Remove espaços acidentais ("W Camila 6@gmail.com" -> "wcamila6@gmail.com")
    const email = data.email?.replace(/\s+/g, "").toLowerCase() || null;
    const phone = data.phone?.trim() || null;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw new Error("Email inválido");
    }
    const plan = ["adulto", "infantil", "ambos"].includes(data.plan ?? "") ? data.plan! : "ambos";
    if (!email && !phone) throw new Error("Informe email ou celular");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("login_allowlist")
      .insert({ email, phone, plan, note: data.note?.trim() || null, created_by: context.userId });
    if (error) throw new Error(error.message);

    // Liberação automática: se a pessoa já tem conta, o acesso é concedido na hora.
    // Se ainda não tem, o gatilho do banco concede assim que ela criar a conta.
    const { data: userList } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
    const digits = (v?: string | null) => (v ?? "").replace(/\D/g, "");
    const target = userList?.users.find(
      (u) =>
        (!!email && u.email?.replace(/\s+/g, "").toLowerCase() === email) ||
        (!!phone && digits(u.phone) !== "" && digits(u.phone) === digits(phone)),
    );
    if (target) {
      await supabaseAdmin
        .from("user_roles")
        .upsert({ user_id: target.id, role: "premium", expires_at: null }, { onConflict: "user_id,role" });
      return { ok: true, activated: true };
    }
    return { ok: true, activated: false };
  });

export const removeAllowlist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { id: string }) => d)
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: entry } = await supabaseAdmin
      .from("login_allowlist")
      .select("email,phone")
      .eq("id", data.id)
      .maybeSingle();
    const { error } = await supabaseAdmin.from("login_allowlist").delete().eq("id", data.id);
    if (error) throw error;

    // Remoção automática do acesso concedido por essa liberação.
    if (entry) {
      const email = entry.email?.replace(/\s+/g, "").toLowerCase() ?? null;
      const phone = entry.phone ?? null;
      const digits = (v?: string | null) => (v ?? "").replace(/\D/g, "");
      const { data: userList } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
      const target = userList?.users.find(
        (u) =>
          (!!email && u.email?.replace(/\s+/g, "").toLowerCase() === email) ||
          (!!phone && digits(u.phone) !== "" && digits(u.phone) === digits(phone)),
      );
      if (target) {
        const { data: isTargetAdmin } = await supabaseAdmin.rpc("has_role", {
          _user_id: target.id,
          _role: "admin",
        });
        if (!isTargetAdmin) {
          await supabaseAdmin
            .from("user_roles")
            .delete()
            .eq("user_id", target.id)
            .eq("role", "premium");
        }
      }
    }
    return { ok: true };
  });


export const checkMyLoginAllowed = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    // Uma única verificação no banco cobre: admin, liberação feita pelo admin,
    // acesso gratuito (premium manual) e assinatura ativa.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.rpc("is_access_allowed", {
      _user_id: context.userId,
    });
    // Em caso de falha técnica, nunca bloqueia a pessoa.
    if (error) return { allowed: true };
    return { allowed: !!data };
  });
