import { type TokenSource, UnauthenticatedError } from "./client";

const REFRESH_MARGIN_MS = 120_000;

/** Workerのcookieに保存されたトークンを、必要な時に受け取る */
export class WorkerTokenSource implements TokenSource {
  private cached: { token: string; expiresAt: number } | null = null;

  async getToken(): Promise<string> {
    if (this.cached && this.cached.expiresAt - Date.now() > REFRESH_MARGIN_MS) {
      return this.cached.token;
    }
    // refresh tokenは1回使うと無効になるので、複数タブが同時に更新しないように直列にする
    return navigator.locks.request("chobitnote-auth", async () => {
      const response = await fetch("/api/auth/token", { method: "POST" });
      if (response.status === 401) {
        this.cached = null;
        throw new UnauthenticatedError();
      }
      if (!response.ok) {
        throw new Error(
          `認証サーバーがエラーを返しました (${response.status})`,
        );
      }
      this.cached = (await response.json()) as {
        token: string;
        expiresAt: number;
      };
      return this.cached.token;
    });
  }

  invalidate(): void {
    this.cached = null;
  }
}

export async function logout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" });
}
