function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildSplashHtml(opts: {
  status: string;
  hostUrl: string;
  error?: string;
  isWindows: boolean;
  portable?: boolean;
}): string {
  const errBlock = opts.error
    ? `<div class="err">${escapeHtml(opts.error)}</div>`
    : `<div class="spin-row"><span class="dot"></span><span>${escapeHtml(opts.status)}</span></div>`;

  const hostEsc = escapeHtml(opts.hostUrl);
  const presetLocal = "http://127.0.0.1:4097";
  const subtitle = opts.portable
    ? "Standalone Desktop"
    : opts.isWindows
      ? "Windows Desktop Host"
      : "macOS Remote Desktop";
  const presetsHtml = `<button class="chip" type="button" onclick="document.getElementById('url').value='${presetLocal}'">Localhost (:4097)</button>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Studio for OpenCode</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; height: 100%;
    background: #0b0c0f; color: #edf0f5;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
    display: flex; align-items: center; justify-content: center;
    -webkit-app-region: drag;
    user-select: none;
  }
  .card {
    -webkit-app-region: no-drag;
    width: 440px; max-width: 92vw;
    background: #11141c; border: 1px solid #222836;
    border-radius: 16px; padding: 28px;
    box-shadow: 0 24px 64px rgba(0,0,0,0.65);
  }
  .brand { display: flex; align-items: center; gap: 12px; margin-bottom: 18px; }
  .logo {
    width: 42px; height: 42px; border-radius: 12px;
    background: #171d2c; border: 1px solid #2c3854;
    display: flex; align-items: center; justify-content: center;
    font-family: ui-monospace, "SF Mono", "JetBrains Mono", monospace;
    font-weight: 700; font-size: 16px; color: #6f9bff;
  }
  h1 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -0.02em; }
  .sub { font-size: 12px; color: #7e8a9f; margin-top: 2px; font-family: ui-monospace, monospace; }
  .spin-row {
    display: flex; align-items: center; gap: 10px;
    padding: 12px 14px; border-radius: 10px;
    background: #151a26; border: 1px solid #252f45;
    font-size: 13px; color: #cbd5e1;
  }
  .dot {
    width: 8px; height: 8px; border-radius: 50%; background: #5b8cff;
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse { 0%,100%{opacity:.35;transform:scale(.9)} 50%{opacity:1;transform:scale(1.15)} }
  .err {
    padding: 12px 14px; border-radius: 10px;
    background: rgba(239,68,68,.1); border: 1px solid rgba(239,68,68,.35);
    color: #fecaca; font-size: 12.5px; line-height: 1.5;
  }
  .form { margin-top: 18px; display: flex; flex-direction: column; gap: 10px; }
  label { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #7e8a9f; font-weight: 600; }
  input {
    width: 100%; padding: 9px 12px; border-radius: 9px;
    background: #0b0d13; border: 1px solid #262e40; color: #f1f5f9;
    font-family: ui-monospace, monospace; font-size: 12.5px; outline: none;
  }
  input:focus { border-color: #5b8cff; }
  .row { display: flex; gap: 8px; }
  button {
    flex: 1; padding: 9px 12px; border-radius: 9px; border: 1px solid #283146;
    background: #171d2b; color: #dbe4f5; font-size: 12.5px; font-weight: 500;
    cursor: pointer; transition: background .15s;
  }
  button:hover { background: #1f273a; }
  button.primary { background: #5b8cff; border-color: #5b8cff; color: #fff; }
  button.primary:hover { background: #4a7bf0; }
  .presets { display: flex; gap: 6px; margin-top: 2px; }
  .chip {
    flex: 0 1 auto; padding: 4px 9px; font-size: 11px;
    border-radius: 6px; background: #0e121a; border: 1px solid #202737; color: #94a3b8;
  }
  .chip:hover { color: #fff; border-color: #394664; }
</style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <div class="logo">&gt;_</div>
      <div>
        <h1>Studio for OpenCode</h1>
        <div class="sub">${subtitle}</div>
      </div>
    </div>
    ${errBlock}
    <div class="form">
      <label>Studio Server URL</label>
      <input id="url" type="text" value="${hostEsc}" />
      <div class="presets">
        ${presetsHtml}
      </div>
      <div class="row" style="margin-top:4px">
        <button class="primary" type="button" onclick="connect()">Connect</button>
        <button type="button" onclick="window.studioDesktop.retryConnect()">Retry</button>
      </div>
    </div>
  </div>
  <script>
    function connect() {
      const val = document.getElementById('url').value.trim();
      if (val && window.studioDesktop) window.studioDesktop.setHostUrl(val);
    }
    document.getElementById('url').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') connect();
    });
  </script>
</body>
</html>`;
}
