export interface AuthEnv {
  GITHUB_APP_SLUG: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
}

const STATE_COOKIE = "cn_state";
const ACCESS_COOKIE = "cn_at";
const REFRESH_COOKIE = "cn_rt";
const COOKIE_PATH = "/api/auth";
// GitHub Appのrefresh tokenの有効期間は6か月
const REFRESH_MAX_AGE = 60 * 60 * 24 * 180;

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  error?: string;
  error_description?: string;
}

export async function handleAuth(
  request: Request,
  env: AuthEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;

  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    if (request.method === "GET") {
      return new Response(
        "GitHub App の設定がありません。README の手順で GITHUB_CLIENT_ID と GITHUB_CLIENT_SECRET を設定してください。",
        {
          status: 500,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        },
      );
    }
    return json({ error: "not_configured" }, 500);
  }

  switch (route) {
    case "GET /api/auth/login":
      return startFlow(url, "https://github.com/login/oauth/authorize", {
        client_id: env.GITHUB_CLIENT_ID,
        redirect_uri: `${url.origin}/api/auth/callback`,
      });
    case "GET /api/auth/install":
      return startFlow(
        url,
        `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`,
        {},
      );
    case "GET /api/auth/callback":
      return callback(request, url, env, fetchImpl);
    case "POST /api/auth/token":
      return token(request, url, env, fetchImpl);
    case "POST /api/auth/logout":
      return logout(request, url, env, fetchImpl);
    default:
      return json({ error: "not_found" }, 404);
  }
}

function startFlow(
  url: URL,
  target: string,
  params: Record<string, string>,
): Response {
  const state = crypto.randomUUID();
  const location = new URL(target);
  for (const [key, value] of Object.entries(params)) {
    location.searchParams.set(key, value);
  }
  location.searchParams.set("state", state);
  const headers = new Headers({ Location: location.toString() });
  headers.append(
    "Set-Cookie",
    cookie(url, STATE_COOKIE, state, { maxAge: 600 }),
  );
  return new Response(null, { status: 302, headers });
}

async function callback(
  request: Request,
  url: URL,
  env: AuthEnv,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expected = readCookie(request, STATE_COOKIE);

  // GitHubの画面から直接インストールされた時はstateが付かない。codeを使わず、こちらから認可をやり直す
  if (code && !state) {
    return redirect("/api/auth/login");
  }
  if (!code || !expected || state !== expected) {
    return redirect("/?auth_error=1");
  }

  const result = await exchange(env, fetchImpl, { code });
  const headers = new Headers({ Location: "/" });
  headers.append("Set-Cookie", cookie(url, STATE_COOKIE, "", { maxAge: 0 }));
  if (!result.access_token) {
    headers.set("Location", "/?auth_error=1");
    return new Response(null, { status: 302, headers });
  }
  setTokenCookies(url, headers, result);
  return new Response(null, { status: 302, headers });
}

async function token(
  request: Request,
  url: URL,
  env: AuthEnv,
  fetchImpl: typeof fetch,
): Promise<Response> {
  if (!isSameOrigin(request, url)) {
    return json({ error: "forbidden" }, 403);
  }

  const access = parseAccessCookie(readCookie(request, ACCESS_COOKIE));
  if (access && access.expiresAt - Date.now() > 120_000) {
    return json({ token: access.token, expiresAt: access.expiresAt });
  }

  const refreshToken = readCookie(request, REFRESH_COOKIE);
  if (!refreshToken) {
    return json({ error: "unauthenticated" }, 401);
  }

  const result = await exchange(env, fetchImpl, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  if (!result.access_token) {
    const headers = new Headers();
    clearTokenCookies(url, headers);
    return json({ error: "unauthenticated" }, 401, headers);
  }
  const headers = new Headers();
  const expiresAt = setTokenCookies(url, headers, result);
  return json({ token: result.access_token, expiresAt }, 200, headers);
}

async function logout(
  request: Request,
  url: URL,
  env: AuthEnv,
  fetchImpl: typeof fetch,
): Promise<Response> {
  if (!isSameOrigin(request, url)) {
    return json({ error: "forbidden" }, 403);
  }
  const access = parseAccessCookie(readCookie(request, ACCESS_COOKIE));
  if (access) {
    //失効に失敗しても、ブラウザ側のcookieは消してログアウトを完了させる
    await fetchImpl(
      `https://api.github.com/applications/${env.GITHUB_CLIENT_ID}/token`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Basic ${btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`)}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "chobitnote",
        },
        body: JSON.stringify({ access_token: access.token }),
      },
    ).catch(() => undefined);
  }
  const headers = new Headers();
  clearTokenCookies(url, headers);
  return json({ ok: true }, 200, headers);
}

async function exchange(
  env: AuthEnv,
  fetchImpl: typeof fetch,
  params: Record<string, string>,
): Promise<TokenResponse> {
  const response = await fetchImpl(
    "https://github.com/login/oauth/access_token",
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "chobitnote",
      },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        ...params,
      }),
    },
  );
  if (!response.ok) {
    return { error: `http_${response.status}` };
  }
  return (await response.json()) as TokenResponse;
}

function setTokenCookies(
  url: URL,
  headers: Headers,
  result: TokenResponse,
): number {
  // GitHub Appで「ユーザートークンの有効期限」を無効にしているとexpires_inが返らない
  const expiresIn = result.expires_in ?? 60 * 60 * 8;
  const expiresAt = Date.now() + expiresIn * 1000;
  headers.append(
    "Set-Cookie",
    cookie(url, ACCESS_COOKIE, `${expiresAt}.${result.access_token}`, {
      maxAge: expiresIn,
    }),
  );
  if (result.refresh_token) {
    headers.append(
      "Set-Cookie",
      cookie(url, REFRESH_COOKIE, result.refresh_token, {
        maxAge: result.refresh_token_expires_in ?? REFRESH_MAX_AGE,
      }),
    );
  }
  return expiresAt;
}

function clearTokenCookies(url: URL, headers: Headers): void {
  headers.append("Set-Cookie", cookie(url, ACCESS_COOKIE, "", { maxAge: 0 }));
  headers.append("Set-Cookie", cookie(url, REFRESH_COOKIE, "", { maxAge: 0 }));
}

function parseAccessCookie(
  value: string | null,
): { token: string; expiresAt: number } | null {
  if (!value) return null;
  const separator = value.indexOf(".");
  const expiresAt = Number(value.slice(0, separator));
  const token = value.slice(separator + 1);
  if (separator < 0 || !Number.isFinite(expiresAt) || !token) return null;
  return { token, expiresAt };
}

function isSameOrigin(request: Request, url: URL): boolean {
  return request.headers.get("Origin") === url.origin;
}

function cookie(
  url: URL,
  name: string,
  value: string,
  options: { maxAge: number },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${COOKIE_PATH}`,
    `Max-Age=${options.maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  // Safariはhttp://localhostでSecure付きcookieを保存しない
  if (url.protocol === "https:") parts.push("Secure");
  return parts.join("; ");
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { Location: location } });
}

function json(body: unknown, status = 200, headers = new Headers()): Response {
  headers.set("Content-Type", "application/json");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers });
}
