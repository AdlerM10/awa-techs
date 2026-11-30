import { createFileRoute, useNavigate, useSearch, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import {
  Sparkles,
  Phone,
  ShieldCheck,
  ArrowLeft,
  Loader2,
  CheckCircle2,
  Mail,
  Lock,
  User,
  Eye,
  EyeOff,
  KeyRound,
} from "lucide-react";

type AuthSearch = {
  redirect?: string;
  mode?: "login" | "signup";
};

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>): AuthSearch => ({
    redirect: typeof s.redirect === "string" && s.redirect.startsWith("/") ? s.redirect : undefined,
    mode: s.mode === "signup" ? "signup" : s.mode === "login" ? "login" : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Entrar ou Cadastrar — AWÃ TECH" },
      { name: "description", content: "Acesse o AWÃ TECH com Google, e-mail ou celular. Cadastro rápido e seguro." },
      { property: "og:title", content: "Entrar ou Cadastrar — AWÃ TECH" },
      { property: "og:description", content: "Acesse o AWÃ TECH com Google, e-mail ou celular." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

type Method = "email" | "phone";
type EmailMode = "login" | "signup" | "forgot";

function AuthPage() {
  const navigate = useNavigate();
  const search = useSearch({ from: "/auth" });
  const { user, loading: authLoading } = useAuth();
  const redirectTarget = search.redirect || "/";

  const [method, setMethod] = useState<Method>("email");
  const [emailMode, setEmailMode] = useState<EmailMode>(search.mode === "signup" ? "signup" : "login");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  // Email / password state
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [signupPendingEmail, setSignupPendingEmail] = useState<string | null>(null);
  const [resetSentEmail, setResetSentEmail] = useState<string | null>(null);

  // Phone flow state
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (search.mode === "signup") setEmailMode("signup");
    else if (search.mode === "login") setEmailMode("login");
  }, [search.mode]);

  useEffect(() => {
    if (!authLoading && user) {
      navigate({ to: redirectTarget as any, replace: true });
    }
  }, [authLoading, user, navigate, redirectTarget]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setInterval(() => setResendIn((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [resendIn]);

  const e164 = useMemo(() => normalizePhone(phone), [phone]);

  async function handleGoogle() {
    setGoogleBusy(true);
    try {
      const redirectTo =
        typeof window !== "undefined" ? `${window.location.origin}${redirectTarget}` : undefined;
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          queryParams: { prompt: "select_account" },
        },
      });
      if (error) {
        const result = await lovable.auth.signInWithOAuth("google", {
          redirect_uri: redirectTo || window.location.origin,
          extraParams: { prompt: "select_account" },
        });
        if (result.error) {
          toast.error("Não foi possível entrar com o Google. Tente novamente ou use seu e-mail.");
          setGoogleBusy(false);
          return;
        }
        if (result.redirected) return;
      }
      if (data?.url) {
        window.location.href = data.url;
        return;
      }
    } catch (err: any) {
      toast.error(err?.message || "Não foi possível iniciar o login com o Google.");
    } finally {
      setGoogleBusy(false);
    }
  }

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      toast.error("Informe um e-mail válido.");
      return;
    }

    if (emailMode === "forgot") {
      setBusy(true);
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/minha-conta`,
      });
      setBusy(false);
      if (error) {
        toast.error(translateAuthError(error.message));
        return;
      }
      setResetSentEmail(cleanEmail);
      toast.success("Enviamos um link de recuperação para o seu e-mail.");
      return;
    }

    if (password.length < 6) {
      toast.error("A senha deve ter pelo menos 6 caracteres.");
      return;
    }

    if (emailMode === "signup") {
      if (!fullName.trim()) {
        toast.error("Informe seu nome completo.");
        return;
      }
      if (password !== confirmPassword) {
        toast.error("As senhas não coincidem.");
        return;
      }
      setBusy(true);
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            name: fullName.trim(),
            full_name: fullName.trim(),
          },
          emailRedirectTo: `${window.location.origin}${redirectTarget}`,
        },
      });
      setBusy(false);
      if (error) {
        toast.error(translateAuthError(error.message));
        return;
      }
      if (data.session) {
        toast.success("Conta criada com sucesso! Bem-vindo ao AWÃ TECH.");
        navigate({ to: redirectTarget as any, replace: true });
      } else {
        setSignupPendingEmail(cleanEmail);
        toast.success("Cadastro realizado! Verifique sua caixa de entrada para confirmar o e-mail.");
      }
      return;
    }

    // Login
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });
    setBusy(false);
    if (error) {
      toast.error(translateAuthError(error.message));
      return;
    }
    toast.success("Bem-vindo de volta!");
    navigate({ to: redirectTarget as any, replace: true });
  }

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (!e164) {
      toast.error("Informe um celular válido com DDD.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({ phone: e164 });
    setBusy(false);
    if (error) {
      toast.error(translateAuthError(error.message) || "Não foi possível enviar o código.");
      return;
    }
    setStep("code");
    setResendIn(45);
    toast.success("Enviamos um código por SMS.");
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (code.trim().length < 4) {
      toast.error("Digite o código recebido.");
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({
      phone: e164,
      token: code.trim(),
      type: "sms",
    });
    setBusy(false);
    if (error) {
      toast.error("Código inválido ou expirado.");
      return;
    }
    toast.success("Bem-vindo!");
    navigate({ to: redirectTarget as any, replace: true });
  }

  return (
    <div className="relative min-h-screen grid place-items-center px-4 py-10 overflow-hidden bg-[#0c1811] bg-gradient-to-b from-[#11241a] via-[#0c1811] to-[#070e0a]">
      <div className="relative w-full max-w-md">
        {/* Top bar */}
        <div className="flex items-center justify-between mb-4">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-xs font-bold tracking-[0.25em] text-gold/90 hover:text-gold transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> VOLTAR
          </Link>
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold tracking-[0.25em] text-foreground/60">
            <ShieldCheck className="h-3 w-3 text-gold" /> CONEXÃO SEGURA
          </span>
        </div>

        <div className="card-elev rounded-3xl p-7 sm:p-8 backdrop-blur-xl bg-card/85 border border-gold/25 shadow-2xl">
          <div className="flex items-center gap-3">
            <img
              src="/adulto-logo.png"
              alt="AWÃ TECH"
              onError={(e) => {
                e.currentTarget.src = "/awa-tech-logo.png";
              }}
              className="h-11 w-11 rounded-2xl object-cover ring-1 ring-gold/40 shadow"
            />
            <div>
              <div className="text-[10px] font-bold tracking-[0.28em] text-gold/80 inline-flex items-center gap-1">
                <Sparkles className="h-3 w-3" /> AWÃ TECH
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-black text-cream leading-tight">
                {emailMode === "signup"
                  ? "Criar sua conta"
                  : emailMode === "forgot"
                    ? "Recuperar senha"
                    : "Entrar na conta"}
              </h1>
            </div>
          </div>

          <p className="mt-2 text-sm text-foreground/70">
            Acesse rapidamente com o Google, seu e-mail e senha ou código por SMS.
          </p>

          {/* Primary Google OAuth button */}
          <div className="mt-6">
            <button
              type="button"
              onClick={handleGoogle}
              disabled={googleBusy || busy}
              className="group relative w-full overflow-hidden rounded-xl bg-white px-4 py-3.5 text-sm font-semibold text-neutral-800 shadow-lg ring-1 ring-black/5 hover:shadow-xl hover:-translate-y-[1px] transition disabled:opacity-70 disabled:pointer-events-none"
            >
              {googleBusy ? (
                <span className="flex items-center justify-center gap-3">
                  <Loader2 className="h-4 w-4 animate-spin text-neutral-600" />
                  <span className="text-neutral-700">Conectando com o Google…</span>
                </span>
              ) : (
                <span className="flex items-center justify-center gap-3">
                  <GoogleG className="h-5 w-5" />
                  <span>Continuar com Google</span>
                </span>
              )}
            </button>
          </div>

          {/* Divider */}
          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-gold/20" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-foreground/50">
              ou use
            </span>
            <div className="h-px flex-1 bg-gold/20" />
          </div>

          {/* Method tabs */}
          <div className="grid grid-cols-2 gap-2 rounded-2xl border border-gold/20 bg-background/40 p-1">
            <TabButton
              active={method === "email"}
              onClick={() => {
                setMethod("email");
                setSignupPendingEmail(null);
                setResetSentEmail(null);
              }}
            >
              <Mail className="h-4 w-4" /> E-mail e Senha
            </TabButton>
            <TabButton
              active={method === "phone"}
              onClick={() => {
                setMethod("phone");
                setStep("phone");
              }}
            >
              <Phone className="h-4 w-4" /> Celular (SMS)
            </TabButton>
          </div>

          {/* Email & Password */}
          {method === "email" && (
            <div className="mt-5">
              {/* Sub-mode switch: Entrar vs Cadastrar */}
              {emailMode !== "forgot" && (
                <div className="mb-4 flex items-center justify-center gap-4 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setEmailMode("login");
                      setSignupPendingEmail(null);
                    }}
                    className={`pb-1 font-semibold transition border-b-2 ${
                      emailMode === "login"
                        ? "border-gold text-cream"
                        : "border-transparent text-foreground/55 hover:text-cream"
                    }`}
                  >
                    Já tenho conta
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmailMode("signup");
                      setSignupPendingEmail(null);
                    }}
                    className={`pb-1 font-semibold transition border-b-2 ${
                      emailMode === "signup"
                        ? "border-gold text-cream"
                        : "border-transparent text-foreground/55 hover:text-cream"
                    }`}
                  >
                    Criar conta nova
                  </button>
                </div>
              )}

              {signupPendingEmail ? (
                <div className="rounded-2xl border border-gold/30 bg-gold/10 p-4 text-center">
                  <CheckCircle2 className="mx-auto h-8 w-8 text-gold" />
                  <h2 className="mt-2 font-display text-base font-bold text-cream">
                    Confirme seu e-mail
                  </h2>
                  <p className="mt-1 text-xs text-foreground/75">
                    Enviamos um link de confirmação para <strong>{signupPendingEmail}</strong>. Clique no link para ativar sua conta.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSignupPendingEmail(null);
                      setEmailMode("login");
                    }}
                    className="mt-4 w-full rounded-xl bg-gold/20 px-4 py-2.5 text-xs font-bold text-cream hover:bg-gold/30 transition"
                  >
                    Voltar para o login
                  </button>
                </div>
              ) : resetSentEmail ? (
                <div className="rounded-2xl border border-gold/30 bg-gold/10 p-4 text-center">
                  <KeyRound className="mx-auto h-8 w-8 text-gold" />
                  <h2 className="mt-2 font-display text-base font-bold text-cream">
                    E-mail enviado
                  </h2>
                  <p className="mt-1 text-xs text-foreground/75">
                    Se existir uma conta com <strong>{resetSentEmail}</strong>, você receberá instruções para redefinir sua senha.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setResetSentEmail(null);
                      setEmailMode("login");
                    }}
                    className="mt-4 w-full rounded-xl bg-gold/20 px-4 py-2.5 text-xs font-bold text-cream hover:bg-gold/30 transition"
                  >
                    Voltar para o login
                  </button>
                </div>
              ) : (
                <form onSubmit={handleEmailSubmit} className="flex flex-col gap-3">
                  {emailMode === "signup" && (
                    <div>
                      <label className="text-xs font-semibold text-foreground/75">Nome completo</label>
                      <div className="mt-1 flex items-center rounded-xl border border-gold/25 bg-background/50 px-3 focus-within:border-gold/60 transition">
                        <User className="h-4 w-4 text-gold/70 shrink-0" />
                        <input
                          type="text"
                          autoComplete="name"
                          placeholder="Seu nome"
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          className="w-full bg-transparent px-2.5 py-2.5 text-sm text-cream placeholder:text-foreground/40 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="text-xs font-semibold text-foreground/75">E-mail</label>
                    <div className="mt-1 flex items-center rounded-xl border border-gold/25 bg-background/50 px-3 focus-within:border-gold/60 transition">
                      <Mail className="h-4 w-4 text-gold/70 shrink-0" />
                      <input
                        type="email"
                        autoComplete="email"
                        placeholder="voce@exemplo.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full bg-transparent px-2.5 py-2.5 text-sm text-cream placeholder:text-foreground/40 focus:outline-none"
                      />
                    </div>
                  </div>

                  {emailMode !== "forgot" && (
                    <div>
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-foreground/75">Senha</label>
                        {emailMode === "login" && (
                          <button
                            type="button"
                            onClick={() => setEmailMode("forgot")}
                            className="text-[11px] font-medium text-gold/85 hover:text-gold hover:underline"
                          >
                            Esqueci minha senha
                          </button>
                        )}
                      </div>
                      <div className="mt-1 flex items-center rounded-xl border border-gold/25 bg-background/50 px-3 focus-within:border-gold/60 transition">
                        <Lock className="h-4 w-4 text-gold/70 shrink-0" />
                        <input
                          type={showPassword ? "text" : "password"}
                          autoComplete={emailMode === "signup" ? "new-password" : "current-password"}
                          placeholder="Mínimo 6 caracteres"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full bg-transparent px-2.5 py-2.5 text-sm text-cream placeholder:text-foreground/40 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? "Ocultar senha" : "Ver senha"}
                          className="text-foreground/50 hover:text-cream p-1"
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                  )}

                  {emailMode === "signup" && (
                    <div>
                      <label className="text-xs font-semibold text-foreground/75">Confirmar senha</label>
                      <div className="mt-1 flex items-center rounded-xl border border-gold/25 bg-background/50 px-3 focus-within:border-gold/60 transition">
                        <Lock className="h-4 w-4 text-gold/70 shrink-0" />
                        <input
                          type={showPassword ? "text" : "password"}
                          autoComplete="new-password"
                          placeholder="Repita a senha"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          className="w-full bg-transparent px-2.5 py-2.5 text-sm text-cream placeholder:text-foreground/40 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy || googleBusy}
                    className="mt-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--gradient-leaf)] px-4 py-3.5 text-sm font-bold text-cream shadow-[var(--shadow-glow)] hover:brightness-110 disabled:opacity-50 disabled:pointer-events-none transition"
                  >
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                    {emailMode === "signup"
                      ? busy
                        ? "Criando conta..."
                        : "Criar minha conta"
                      : emailMode === "forgot"
                        ? busy
                          ? "Enviando..."
                          : "Enviar link de recuperação"
                        : busy
                          ? "Entrando..."
                          : "Entrar"}
                  </button>

                  {emailMode === "forgot" && (
                    <button
                      type="button"
                      onClick={() => setEmailMode("login")}
                      className="text-xs text-foreground/70 hover:text-cream transition"
                    >
                      Voltar para o login
                    </button>
                  )}

                  <p className="text-[11px] text-foreground/55 leading-relaxed">
                    Ao continuar, você concorda com nossos{" "}
                    <Link to="/termos" className="text-gold/80 underline underline-offset-2">
                      Termos
                    </Link>{" "}
                    e a{" "}
                    <Link to="/privacidade" className="text-gold/80 underline underline-offset-2">
                      Política de Privacidade
                    </Link>
                    .
                  </p>
                </form>
              )}
            </div>
          )}

          {/* Phone */}
          {method === "phone" && (
            <div className="mt-5">
              {step === "phone" ? (
                <form onSubmit={sendCode} className="flex flex-col gap-3">
                  <label className="text-xs font-semibold text-foreground/75">Seu celular com DDD</label>
                  <div className="flex items-stretch rounded-xl border border-gold/25 bg-background/50 focus-within:border-gold/60 transition">
                    <span className="grid place-items-center px-3 text-sm font-semibold text-gold/80 border-r border-gold/20">
                      +55
                    </span>
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="(11) 91234-5678"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="flex-1 bg-transparent px-3 py-3 text-sm text-cream placeholder:text-foreground/40 focus:outline-none"
                    />
                  </div>
                  <button
                    disabled={busy || !e164}
                    className="mt-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--gradient-leaf)] px-4 py-3.5 text-sm font-bold text-cream shadow-[var(--shadow-glow)] hover:brightness-110 disabled:opacity-50 disabled:pointer-events-none transition"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
                    {busy ? "Enviando..." : "Enviar código por SMS"}
                  </button>
                  <p className="text-[11px] text-foreground/55 leading-relaxed">
                    Ao continuar, você concorda com nossos{" "}
                    <Link to="/termos" className="text-gold/80 underline underline-offset-2">
                      Termos
                    </Link>{" "}
                    e a{" "}
                    <Link to="/privacidade" className="text-gold/80 underline underline-offset-2">
                      Política de Privacidade
                    </Link>
                    . Podem ser aplicadas tarifas de mensagem.
                  </p>
                </form>
              ) : (
                <form onSubmit={verifyCode} className="flex flex-col gap-3">
                  <div className="text-xs text-foreground/70">
                    Enviamos um código para <span className="font-semibold text-cream">{e164}</span>{" "}
                    <button
                      type="button"
                      onClick={() => setStep("phone")}
                      className="text-gold/80 underline underline-offset-2"
                    >
                      alterar
                    </button>
                  </div>
                  <input
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    className="text-center tracking-[0.5em] font-mono text-lg rounded-xl border border-gold/25 bg-background/50 px-4 py-3 text-cream placeholder:text-foreground/30 focus:outline-none focus:border-gold/60"
                  />
                  <button
                    disabled={busy || code.length < 4}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--gradient-leaf)] px-4 py-3.5 text-sm font-bold text-cream shadow-[var(--shadow-glow)] hover:brightness-110 disabled:opacity-50 disabled:pointer-events-none transition"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                    {busy ? "Verificando..." : "Confirmar código"}
                  </button>
                  <button
                    type="button"
                    disabled={resendIn > 0 || busy}
                    onClick={() => sendCode()}
                    className="text-xs text-foreground/70 hover:text-cream disabled:opacity-50 transition"
                  >
                    {resendIn > 0 ? `Reenviar em ${resendIn}s` : "Reenviar código"}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        <p className="mt-5 text-center text-[11px] text-foreground/50">
          © {new Date().getFullYear()} AWÃ TECH • Protegido por criptografia
        </p>
      </div>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs sm:text-sm font-semibold transition ${
        active
          ? "bg-gold/15 text-cream ring-1 ring-gold/40 shadow-inner"
          : "text-foreground/60 hover:text-cream hover:bg-gold/5"
      }`}
    >
      {children}
    </button>
  );
}

function GoogleG({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.4 29.3 35.5 24 35.5c-6.4 0-11.5-5.1-11.5-11.5S17.6 12.5 24 12.5c2.9 0 5.6 1.1 7.6 2.9l5.7-5.7C33.6 6.3 29 4.5 24 4.5 13.2 4.5 4.5 13.2 4.5 24S13.2 43.5 24 43.5c10.8 0 19.5-8.7 19.5-19.5 0-1.2-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="M6.3 14.1l6.6 4.8C14.7 15.1 19 12.5 24 12.5c2.9 0 5.6 1.1 7.6 2.9l5.7-5.7C33.6 6.3 29 4.5 24 4.5 16.3 4.5 9.7 8.9 6.3 14.1z"
      />
      <path
        fill="#4CAF50"
        d="M24 43.5c5 0 9.5-1.7 12.9-4.6l-6-4.9C29 35.4 26.6 36 24 36c-5.3 0-9.7-3.1-11.3-7.5l-6.5 5C9.6 39.1 16.3 43.5 24 43.5z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4-4 5.3l6 4.9C41 34.7 43.5 29.7 43.5 24c0-1.2-.1-2.4-.4-3.5z"
      />
    </svg>
  );
}

function normalizePhone(input: string): string {
  const digits = input.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && digits.length >= 12) return `+${digits}`;
  if (digits.length >= 10) return `+55${digits}`;
  return "";
}

function translateAuthError(msg?: string): string {
  if (!msg) return "Ocorreu um erro ao autenticar.";
  const m = msg.toLowerCase();
  if (m.includes("invalid login credentials")) return "E-mail ou senha incorretos.";
  if (m.includes("email not confirmed")) return "Confirme seu e-mail antes de entrar.";
  if (m.includes("user already registered")) return "Este e-mail já está cadastrado. Tente entrar.";
  if (m.includes("password should be at least")) return "A senha deve ter pelo menos 6 caracteres.";
  if (m.includes("rate limit") || m.includes("too many requests")) {
    return "Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.";
  }
  return msg;
}
