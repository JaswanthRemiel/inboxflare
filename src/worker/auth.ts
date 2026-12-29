import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { fromBase64Url, toBase64Url } from "./lib.ts";
import type { User } from "./store.ts";

export type App = { Bindings: Env; Variables: { user: User & { username: string }; session: string } };

const COOKIE = "inboxflare";
const MONTH = 30 * 86_400;
const ROUNDS = 100_000; // the most PBKDF2 rounds Workers allow
const bytes = (s: string) => new TextEncoder().encode(s);

export const fail = (status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 502 | 503, message: string) =>
  new HTTPException(status, { message });

async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey("raw", bytes(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS }, key, 256));
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${toBase64Url(salt)}.${toBase64Url(await derive(password, salt))}`;
}

async function checkPassword(password: string, stored: string) {
  const [salt = "", hash = ""] = stored.split(".");
  return same(hash, toBase64Url(await derive(password, fromBase64Url(salt))));
}

/** The owner's setup key works as their password too: nobody else could send them a new link. */
export async function fits(env: Env, password: string, user: { password: string | null; owner: number } | null) {
  // Unknown names take as long as wrong passwords, so the answer does not reveal who has an account.
  const right = await checkPassword(password, user?.password ?? "AAAAAAAAAAAAAAAAAAAAAA.none");
  return !!user?.password && (right || (!!user.owner && (env.SETUP_KEY ?? "").length >= 12 && (await same(password, env.SETUP_KEY))));
}

/** Compares hashes of both sides, so timing reveals neither content nor length. */
export async function same(a: string, b: string) {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(s)))));
  return x!.reduce((diff, v, i) => diff | (v ^ y![i]!), 0) === 0;
}

export const newToken = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
export const hashToken = async (token: string) => toBase64Url(await crypto.subtle.digest("SHA-256", bytes(token)));

export async function limitLogins(c: Context<App>, key = c.req.header("CF-Connecting-IP") ?? "local") {
  const { success } = await c.env.LOGIN_LIMIT.limit({ key });
  if (!success) throw fail(429, "Too many attempts. Wait a minute and try again");
}

export async function startSession(c: Context<App>, userId: string) {
  const token = newToken();
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    c.env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").bind(await hashToken(token), userId, now + MONTH * 1000),
  ]);
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Strict", secure: new URL(c.req.url).protocol === "https:", path: "/", maxAge: MONTH });
}

export async function login(c: Context<App>, username: string, password: string) {
  await limitLogins(c);
  const user = await c.env.DB.prepare("SELECT id, password, owner FROM users WHERE username = ?").bind(username.trim().toLowerCase()).first<{ id: string; password: string | null; owner: number }>();
  if (!(await fits(c.env, password, user)) || !user) throw fail(401, "That username or password is not right");
  await startSession(c, user.id);
}

export async function logout(c: Context<App>) {
  await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(c.get("session")).run();
  deleteCookie(c, COOKIE, { path: "/" });
}

export const requireUser: MiddlewareHandler<App> = async (c, next) => {
  const token = getCookie(c, COOKIE);
  const id = token && (await hashToken(token));
  const row = id
    ? await c.env.DB.prepare(
        "SELECT u.id, u.name, u.username, u.owner, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?",
      )
        .bind(id, Date.now())
        .first<{ id: string; name: string; username: string; owner: number; expires_at: number }>()
    : null;
  if (!id || !row) throw fail(401, "Sign in first");
  // A phone app opened once a week should never be signed out, so sessions renew while in use.
  if (row.expires_at < Date.now() + (MONTH * 1000) / 2) {
    await c.env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE id = ?").bind(Date.now() + MONTH * 1000, id).run();
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Strict", secure: new URL(c.req.url).protocol === "https:", path: "/", maxAge: MONTH });
  }
  c.set("user", { id: row.id, name: row.name, username: row.username, owner: !!row.owner });
  c.set("session", id);
  await next();
};

export const requireOwner: MiddlewareHandler<App> = async (c, next) => {
  if (!c.get("user").owner) throw fail(403, "Only the owner of this Inboxflare can change that");
  await next();
};

export function checkNewPassword(password: unknown) {
  if (typeof password !== "string" || password.length < 12) throw fail(400, "Use a password of at least 12 characters");
  return password;
}
export function checkUsername(username: unknown) {
  const name = String(username ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._@+-]{1,63}$/.test(name)) throw fail(400, "Choose a username of 2 or more letters and numbers. An email address works too");
  return name;
}
