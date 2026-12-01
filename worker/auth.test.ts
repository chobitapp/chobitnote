import { expect, test, vi } from "vitest";
import { type AuthEnv, handleAuth } from "./auth";

const env: AuthEnv = {
  GITHUB_APP_SLUG: "chobitnote-test",
  GITHUB_CLIENT_ID: "client-id",
  GITHUB_CLIENT_SECRET: "client-secret",
};

function githubReturningToken() {
  return vi.fn<typeof fetch>(
    async () =>
      new Response(
        JSON.stringify({
          access_token: "access",
          expires_in: 28800,
          refresh_token: "refresh",
          refresh_token_expires_in: 15897600,
        }),
      ),
  );
}

test("callback は、cookie の state と一致しない code をトークンに交換しない", async () => {
  const github = githubReturningToken();
  const response = await handleAuth(
    new Request(
      "https://app.example/api/auth/callback?code=abc&state=attacker",
      { headers: { Cookie: "cn_state=victim" } },
    ),
    env,
    github,
  );

  expect(github).not.toHaveBeenCalled();
  expect(response.headers.get("Set-Cookie") ?? "").not.toContain("cn_at=");
});

test("callback は、state cookie が無いブラウザからの code をトークンに交換しない", async () => {
  const github = githubReturningToken();
  await handleAuth(
    new Request("https://app.example/api/auth/callback?code=abc&state=xyz"),
    env,
    github,
  );

  expect(github).not.toHaveBeenCalled();
});

test("token は、他のオリジンからのリクエストに 403 を返す", async () => {
  const response = await handleAuth(
    new Request("https://app.example/api/auth/token", {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        Cookie: `cn_at=${Date.now() + 3_600_000}.access`,
      },
    }),
    env,
    githubReturningToken(),
  );

  expect(response.status).toBe(403);
  expect(await response.text()).not.toContain("access");
});

test("token は、cookie が無ければ 401 を返す", async () => {
  const response = await handleAuth(
    new Request("https://app.example/api/auth/token", {
      method: "POST",
      headers: { Origin: "https://app.example" },
    }),
    env,
    githubReturningToken(),
  );

  expect(response.status).toBe(401);
});
