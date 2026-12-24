import { Hono } from "hono";
import { discordApp } from "./discord";
import { completeXOAuth, OAuthError } from "./x-oauth";
import { syncVerifiedRoles } from "./discord-roles";

const app = new Hono<{ Bindings: Env }>();

app.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

app.get("/", (c) => c.json({ service: "discord-auth-bot", status: "ok" }));
app.get("/health", (c) => c.text("ok"));

app.get("/oauth/x/callback", async (c) => {
  const error = c.req.query("error");
  if (error) return c.text(`X 授权已取消：${error}`, 400);
  const state = c.req.query("state");
  const code = c.req.query("code");
  if (!state || !code) return c.text("缺少 OAuth 回调参数。", 400);

  const verification = finishVerification(c.env, state, code);
  c.executionCtx.waitUntil(verification.then(
    () => undefined,
    (error: unknown) => {
      if (!(error instanceof OAuthError)) {
        console.error(JSON.stringify({ event: "oauth_background_failed" }));
      }
    },
  ));

  try {
    const result = await verification;
    return c.html(`<main><h1>验证成功</h1><p>X 账号 @${escapeHtml(result.username)} 已绑定，可以关闭页面。</p></main>`);
  } catch (error) {
    if (error instanceof OAuthError) return c.text(error.message, error.status);
    console.error(JSON.stringify({ event: "oauth_callback_failed" }));
    return c.text("验证失败，请重新发起或联系管理员。", 500);
  }
});

async function finishVerification(env: Env, state: string, code: string): Promise<{ username: string }> {
  const result = await completeXOAuth(env, state, code);
  await syncVerifiedRoles(env, result.guildId, result.discordUserId);
  return { username: result.username };
}

app.mount("/interactions", discordApp.fetch);

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  })[character] ?? character);
}

export default app;
