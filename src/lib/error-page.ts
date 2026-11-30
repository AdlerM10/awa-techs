export function renderErrorPage(error?: unknown): string {
  let errorMessage = "";
  let errorStack = "";
  if (error instanceof Error) {
    errorMessage = error.message;
    errorStack = error.stack || "";
    const cause = (error as Error & { cause?: unknown }).cause;
    if (cause instanceof Error) {
      errorMessage += `\nCausa: ${cause.message}`;
      if (cause.stack) errorStack += `\n\nCausa stack:\n${cause.stack}`;
    } else if (cause !== undefined) {
      errorMessage += `\nCausa: ${String(cause)}`;
    }
  } else if (typeof error === "string") {
    errorMessage = error;
  } else if (error && typeof error === "object") {
    try {
      errorMessage = JSON.stringify(error, null, 2);
    } catch {
      errorMessage = String(error);
    }
  }

  const errorBox = errorMessage
    ? `<div style="margin-top: 1.5rem; text-align: left; background: #fff; border: 1px solid #fee2e2; border-radius: 0.5rem; padding: 1rem; max-width: 32rem; margin-left: auto; margin-right: auto; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
        <p style="margin: 0 0 0.5rem; font-size: 0.75rem; font-weight: 700; color: #b91c1c; text-transform: uppercase; letter-spacing: 0.05em;">Detalhes do Erro Técnico:</p>
        <code style="display: block; font-family: monospace; font-size: 0.8rem; color: #991b1b; word-break: break-all; white-space: pre-wrap;">${errorMessage.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</code>
        ${errorStack ? `<details style="margin-top: 0.5rem;"><summary style="font-size: 0.75rem; color: #6b7280; cursor: pointer;">Ver rastreamento de pilha (stack trace)</summary><pre style="margin-top: 0.5rem; font-size: 0.7rem; color: #4b5563; overflow-x: auto; white-space: pre-wrap;">${errorStack.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre></details>` : ""}
      </div>`
    : "";

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <title>Esta página não carregou | AWÃ TECH</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body { font: 15px/1.5 system-ui, -apple-system, sans-serif; background: #fafafa; color: #111; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
      .card { max-width: 36rem; width: 100%; text-align: center; padding: 2rem; }
      h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
      p { color: #4b5563; margin: 0 0 1.5rem; }
      .actions { display: flex; gap: 0.5rem; justify-content: center; flex-wrap: wrap; }
      a, button { padding: 0.5rem 1rem; border-radius: 0.375rem; font: inherit; cursor: pointer; text-decoration: none; border: 1px solid transparent; }
      .primary { background: #111; color: #fff; }
      .secondary { background: #fff; color: #111; border-color: #d1d5db; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Esta página não carregou</h1>
      <p>Ocorreu um problema no servidor ao renderizar esta página. Você pode tentar atualizar ou voltar para a página inicial.</p>
      <div class="actions">
        <button class="primary" onclick="location.reload()">Tente novamente</button>
        <a class="secondary" href="/">Ir para casa</a>
      </div>
      ${errorBox}
    </div>
  </body>
</html>`;
}
